const fs = require('fs');
const path = require('path');

const SEED_FILE = path.join(__dirname, 'data', 'seed.json');
const STORE_FILE = path.join(__dirname, 'data', 'store.json');
const LOGS_FILE = path.join(__dirname, 'data', 'activity_log.json');

const MONGODB_URI = process.env.MONGODB_URI;
let mongoDb = null; // set in init() when MONGODB_URI is configured

// ─────────────────────────────────────────────────────────
// Timing constants
// ─────────────────────────────────────────────────────────
const RECONNECT_INTERVAL_MS = 20 * 60 * 1000; // 20 minutes: flush local → MongoDB
const PULL_SYNC_INTERVAL_MS  =  5 * 60 * 1000; // 5 minutes:  pull MongoDB → local JSON

class DataStore {
  constructor() {
    this.items = [];
    this.activityLogs = [];
    this.tableConfig = null;
    this.isPersisting = true;
    this.useDb = !!MONGODB_URI;
    this.writeChain = Promise.resolve();
    this._reconnectTimer = null;
    this._pullSyncTimer  = null;
  }

  // ─────────────────────────────────────────────────────────
  // Must be awaited once before the server starts listening.
  // ─────────────────────────────────────────────────────────
  async init() {
    if (!this.useDb) {
      console.warn('MONGODB_URI not set: using local JSON files (data is lost on ephemeral hosts).');
      return this.initFromFiles();
    }

    const connected = await this._connectMongo();
    if (connected) {
      await this._loadFromMongo();
      this._startPullSyncTimer();   // ← 5-min pull loop starts once connected
    } else {
      // MongoDB unreachable at startup — work from local files and retry in 20 min
      this.useDb = false;
      this.initFromFiles();
      this._startReconnectTimer();  // ← will flush & switch over when MongoDB is back
    }
  }

  // ─────────────────────────────────────────────────────────
  // Internal: open (or re-open) a MongoDB connection.
  // Returns true on success, false on failure.
  // ─────────────────────────────────────────────────────────
  async _connectMongo() {
    try {
      const { MongoClient } = require('mongodb');
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
      await client.connect();
      mongoDb = client.db();
      console.log('[DB] Connected to MongoDB successfully.');
      return true;
    } catch (err) {
      console.warn('[DB] MongoDB connection failed:', err.message);
      mongoDb = null;
      return false;
    }
  }

  // ─────────────────────────────────────────────────────────
  // Internal: read items + logs + tableConfig from MongoDB
  // into memory and persist a fresh local backup.
  // ─────────────────────────────────────────────────────────
  async _loadFromMongo() {
    const items = await mongoDb.collection('items').find({}).sort({ order: 1 }).toArray();
    if (items.length > 0) {
      this.items = items.map(({ _id, order, ...rest }) => rest);
      const logs = await mongoDb.collection('activity_logs').find({}).sort({ order: 1 }).toArray();
      this.activityLogs = logs.map(({ _id, order, ...rest }) => rest);
    } else {
      // First run: seed MongoDB from local files
      this.initFromFiles();
      this.useDb = true;
      await this.save();
      await this.saveLogs();
      console.log(`[DB] Migrated ${this.items.length} items + ${this.activityLogs.length} logs → MongoDB`);
    }
    console.log(`[DB] Loaded ${this.items.length} items from MongoDB`);

    // Mirror to local JSON so offline fallback is always fresh
    this._writeLocalFiles();

    // Table config
    try {
      const tableDoc = await mongoDb.collection('tables').findOne({ _id: 'deliverables' });
      if (tableDoc) {
        this.tableConfig = {
          name: tableDoc.name || 'Deliverables Table',
          customColumns: tableDoc.customColumns || [],
          columnOrder: tableDoc.columnOrder || []
        };
        console.log(`[DB] Table config loaded (${this.tableConfig.customColumns.length} custom columns)`);
      } else {
        this.tableConfig = {
          name: 'Deliverables Table',
          customColumns: [],
          columnOrder: ['ref', 'role', 'activity', 'owner', 'actual', 'hdfc_owner', 'timeline', 'status', 'remarks', 'actions']
        };
      }
    } catch (err) {
      console.warn('[DB] Could not load table config from MongoDB:', err.message);
    }
  }

  // ─────────────────────────────────────────────────────────
  // Write in-memory state to local JSON files (backup copy).
  // ─────────────────────────────────────────────────────────
  _writeLocalFiles() {
    try {
      const dir = path.dirname(STORE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(STORE_FILE, JSON.stringify(this.items, null, 2), 'utf8');
      fs.writeFileSync(LOGS_FILE,  JSON.stringify(this.activityLogs.slice(0, 500), null, 2), 'utf8');
      if (this.tableConfig) {
        const tablesFile = path.join(__dirname, 'data', 'tables.json');
        fs.writeFileSync(tablesFile, JSON.stringify(this.tableConfig, null, 2), 'utf8');
      }
    } catch (e) {
      console.warn('[DB] Failed to write local backup files:', e.message);
    }
  }

  // ─────────────────────────────────────────────────────────
  // Reconnect timer: fired every 20 min while MongoDB is down.
  // On success: flush all local changes to MongoDB then switch over.
  // ─────────────────────────────────────────────────────────
  _startReconnectTimer() {
    if (this._reconnectTimer) return; // already running
    console.log(`[DB] MongoDB offline — will retry connection every ${RECONNECT_INTERVAL_MS / 60000} minutes.`);
    this._reconnectTimer = setInterval(async () => {
      console.log('[DB] Attempting MongoDB reconnect...');
      const ok = await this._connectMongo();
      if (!ok) return;

      // Flush local data accumulated while offline → MongoDB
      this.useDb = true;
      await this.save();
      await this.saveLogs();
      console.log('[DB] Flushed local data to MongoDB after reconnect.');

      // Now pull authoritative state back (another instance may have written)
      await this._loadFromMongo();

      clearInterval(this._reconnectTimer);
      this._reconnectTimer = null;
      this._startPullSyncTimer();
    }, RECONNECT_INTERVAL_MS);
  }

  // ─────────────────────────────────────────────────────────
  // Pull-sync timer: every 5 min pull MongoDB → memory + local JSON.
  // This keeps concurrency: if another backend instance or the Atlas
  // UI changed data in MongoDB, those changes land here too.
  // ─────────────────────────────────────────────────────────
  _startPullSyncTimer() {
    if (this._pullSyncTimer) return; // already running
    console.log(`[DB] Starting 5-minute MongoDB pull-sync timer.`);
    this._pullSyncTimer = setInterval(async () => {
      if (!this.useDb || !mongoDb) return;
      try {
        const items = await mongoDb.collection('items').find({}).sort({ order: 1 }).toArray();
        if (items.length > 0) {
          this.items = items.map(({ _id, order, ...rest }) => rest);
        }
        const logs = await mongoDb.collection('activity_logs').find({}).sort({ order: 1 }).toArray();
        if (logs.length > 0) {
          this.activityLogs = logs.map(({ _id, order, ...rest }) => rest);
        }
        this._writeLocalFiles(); // keep backup fresh
        console.log(`[DB] Pull-sync complete: ${this.items.length} items refreshed from MongoDB`);
      } catch (err) {
        console.warn('[DB] Pull-sync failed (MongoDB unreachable?):', err.message);
        // If MongoDB dropped, switch to offline mode and start reconnect loop
        if (err.message.includes('ECONNREFUSED') || err.message.includes('topology') || err.message.includes('timed out')) {
          this.useDb = false;
          mongoDb = null;
          clearInterval(this._pullSyncTimer);
          this._pullSyncTimer = null;
          this._startReconnectTimer();
        }
      }
    }, PULL_SYNC_INTERVAL_MS);
  }

  // Serialised write-through: upsert current docs (with order), delete the rest.
  persistCollection(name, docs, idOf) {
    this.writeChain = this.writeChain
      .then(async () => {
        const col = mongoDb.collection(name);
        const ids = docs.map(idOf);
        const ops = docs.map((d, i) => ({
          replaceOne: { filter: { _id: idOf(d) }, replacement: { ...d, order: i }, upsert: true }
        }));
        ops.push({ deleteMany: { filter: { _id: { $nin: ids } } } });
        await col.bulkWrite(ops, { ordered: true });
      })
      .catch(err => console.error(`Failed to persist "${name}" to MongoDB:`, err.message));
    return this.writeChain;
  }

  initFromFiles() {
    try {
      if (fs.existsSync(STORE_FILE)) {
        const raw = fs.readFileSync(STORE_FILE, 'utf8');
        this.items = JSON.parse(raw);
      } else if (fs.existsSync(SEED_FILE)) {
        const raw = fs.readFileSync(SEED_FILE, 'utf8');
        this.items = JSON.parse(raw);
        this.save();
      } else {
        this.items = [];
      }

      if (fs.existsSync(LOGS_FILE)) {
        this.activityLogs = JSON.parse(fs.readFileSync(LOGS_FILE, 'utf8'));
      } else {
        // Generate baseline audit logs from existing items
        this.activityLogs = [];
        this.items
          .filter(i => (i.status && i.status !== 'Not Started') || i.remarks)
          .slice(0, 15)
          .forEach((item, idx) => {
            this.activityLogs.push({
              id: `log-seed-${idx}`,
              ref: item.ref,
              milestone: item.milestone,
              activity: item.activity,
              author: item.partner_owner || 'System',
              field: 'status',
              oldValue: 'Not Started',
              newValue: item.status,
              remarks: item.remarks || '',
              timestamp: item.updatedAt || new Date(Date.now() - (idx + 1) * 3600000 * 5).toISOString(),
              action: item.status === 'Completed' ? 'completed' : 'status_change'
            });
          });
        this.saveLogs();
      }

      const tablesFile = path.join(__dirname, 'data', 'tables.json');
      if (fs.existsSync(tablesFile)) {
        try {
          this.tableConfig = JSON.parse(fs.readFileSync(tablesFile, 'utf8'));
        } catch (e) {}
      }
    } catch (err) {
      console.warn('Warning: Persistent store not accessible, using memory store:', err.message);
      this.isPersisting = false;
      if (fs.existsSync(SEED_FILE)) {
        this.items = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
      }
    }
  }

  getTableConfig(tableId = 'deliverables') {
    return this.tableConfig || {
      name: 'Deliverables Table',
      customColumns: [],
      columnOrder: ['ref', 'role', 'activity', 'owner', 'timeline', 'status', 'remarks', 'actions']
    };
  }

  async saveTableConfig(config, tableId = 'deliverables') {
    this.tableConfig = {
      name: config.name || 'Deliverables Table',
      customColumns: config.customColumns || [],
      columnOrder: config.columnOrder || []
    };

    if (this.useDb && mongoDb) {
      try {
        await mongoDb.collection('tables').replaceOne(
          { _id: tableId },
          {
            _id: tableId,
            name: this.tableConfig.name,
            customColumns: this.tableConfig.customColumns,
            columnOrder: this.tableConfig.columnOrder,
            updatedAt: new Date().toISOString()
          },
          { upsert: true }
        );
        console.log(`Saved table config for "${tableId}" to MongoDB`);
      } catch (err) {
        console.error('Failed to persist table config to MongoDB:', err.message);
      }
    }

    try {
      const dir = path.dirname(STORE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tablesFile = path.join(__dirname, 'data', 'tables.json');
      fs.writeFileSync(tablesFile, JSON.stringify(this.tableConfig, null, 2), 'utf8');
    } catch (e) {}

    return this.tableConfig;
  }

  async getAllTables() {
    if (this.useDb && mongoDb) {
      try {
        const docs = await mongoDb.collection('tables').find({}).toArray();
        if (docs.length > 0) return docs;
      } catch (e) {}
    }
    return [
      {
        _id: 'deliverables',
        name: 'Deliverables Table',
        customColumns: this.tableConfig?.customColumns || [],
        columnOrder: this.tableConfig?.columnOrder || [],
        updatedAt: new Date().toISOString()
      }
    ];
  }

  save() {
    if (this.useDb) return this.persistCollection('items', this.items, d => d.ref);
    if (!this.isPersisting) return;
    try {
      const dir = path.dirname(STORE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(STORE_FILE, JSON.stringify(this.items, null, 2), 'utf8');
    } catch (err) {
      console.warn('Failed to persist store to disk:', err.message);
      this.isPersisting = false;
    }
  }

  saveLogs() {
    if (this.useDb) return this.persistCollection('activity_logs', this.activityLogs.slice(0, 500), d => d.id);
    if (!this.isPersisting) return;
    try {
      const dir = path.dirname(LOGS_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(LOGS_FILE, JSON.stringify(this.activityLogs.slice(0, 500), null, 2), 'utf8');
    } catch (err) {
      console.warn('Failed to persist activity logs:', err.message);
    }
  }

  recordActivity(log) {
    const entry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...log
    };
    this.activityLogs.unshift(entry);
    if (this.activityLogs.length > 500) {
      this.activityLogs = this.activityLogs.slice(0, 500);
    }
    this.saveLogs();
    console.log(`[ACTIVITY LOG] [${entry.ref}] ${entry.action ? entry.action.toUpperCase() : 'UPDATE'}: ${entry.field || ''} -> ${entry.newValue || ''} (by ${entry.author || 'User'})`);
    return entry;
  }

  getActivityLogs(limit = 60, ref = null) {
    let logs = this.activityLogs;
    if (ref) {
      logs = logs.filter(l => l.ref === ref);
    }
    return logs.slice(0, limit);
  }

  getAll({ search, milestone, status, owner, filterPreset } = {}) {
    let result = [...this.items];

    const today = new Date().toISOString().split('T')[0];
    if (filterPreset === 'overdue') {
      result = result.filter(item => item.end && item.end < today && item.status !== 'Completed');
    } else if (filterPreset === 'upcoming') {
      const next14Days = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];
      result = result.filter(item => item.end && item.end >= today && item.end <= next14Days && item.status !== 'Completed');
    } else if (filterPreset === 'completed') {
      result = result.filter(item => item.status === 'Completed');
    } else if (filterPreset === 'attention') {
      result = result.filter(item => item.status === 'On Hold' || (item.end && item.end < today && item.status !== 'Completed'));
    }

    if (status) {
      result = result.filter(item => (item.status || 'Not Started').toLowerCase() === status.toLowerCase());
    }

    if (milestone) {
      result = result.filter(item => item.milestone === milestone);
    }

    if (owner) {
      result = result.filter(item => item.partner_owner && item.partner_owner.toLowerCase().includes(owner.toLowerCase()));
    }

    if (search) {
      const q = search.toLowerCase();
      result = result.filter(item => 
        (item.activity && item.activity.toLowerCase().includes(q)) ||
        (item.partner_owner && item.partner_owner.toLowerCase().includes(q)) ||
        (item.actual && item.actual.toLowerCase().includes(q)) ||
        (item.hdfc_owner && item.hdfc_owner.toLowerCase().includes(q)) ||
        (item.ref && item.ref.toLowerCase().includes(q)) ||
        (item.remarks && item.remarks.toLowerCase().includes(q)) ||
        (item.milestone && item.milestone.toLowerCase().includes(q))
      );
    }

    return result;
  }

  getByRef(ref) {
    return this.items.find(item => item.ref === ref);
  }

  update(ref, updates, author = 'Team Member') {
    const index = this.items.findIndex(item => item.ref === ref);
    if (index === -1) return null;

    const current = this.items[index];
    const nextRef = updates.ref === undefined ? current.ref : String(updates.ref).trim();
    if (!nextRef) {
      const error = new Error('Deliverable reference is required');
      error.code = 'INVALID_REF';
      throw error;
    }
    if (this.items.some((item, itemIndex) => itemIndex !== index && item.ref === nextRef)) {
      const error = new Error(`Item with ref "${nextRef}" already exists`);
      error.code = 'DUPLICATE_REF';
      throw error;
    }

    const updated = {
      ...current,
      ...updates,
      ref: nextRef,
      updatedAt: new Date().toISOString()
    };

    if (nextRef !== current.ref) {
      this.activityLogs = this.activityLogs.map(log =>
        log.ref === current.ref ? { ...log, ref: nextRef } : log
      );
    }

    if (updates.status === 'Completed' && !updated.actual_completion) {
      updated.actual_completion = new Date().toISOString().split('T')[0];
    } else if (updates.status && updates.status !== 'Completed') {
      updated.actual_completion = '';
    }

    const logAuthor = updates.partner_owner || current.partner_owner || author;
    let recordedChange = false;

    // 0. Reference and title changes
    if (nextRef !== current.ref) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'ref',
        oldValue: current.ref,
        newValue: updated.ref,
        action: 'ref_changed'
      });
      recordedChange = true;
    }
    if (updates.activity !== undefined && updates.activity !== current.activity) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'title',
        oldValue: current.activity || '',
        newValue: updated.activity,
        action: 'title_changed'
      });
      recordedChange = true;
    }

    // 1. Status Change
    if (updates.status && updates.status !== current.status) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'status',
        oldValue: current.status || 'Not Started',
        newValue: updates.status,
        remarks: updates.remarks || current.remarks || '',
        action: updates.status === 'Completed' ? 'completed' : 'status_change'
      });
      recordedChange = true;
    }

    // 2. Remarks Update
    if (updates.remarks !== undefined && updates.remarks !== (current.remarks || '')) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'remarks',
        oldValue: (current.remarks || '').substring(0, 50),
        newValue: updates.remarks.substring(0, 50),
        remarks: updates.remarks,
        action: 'remark_added'
      });
      recordedChange = true;
    }

    // 3. Partner / Owner Reassignment
    if (updates.partner_owner !== undefined && updates.partner_owner !== (current.partner_owner || '')) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'owner',
        oldValue: current.partner_owner || 'Unassigned',
        newValue: updates.partner_owner,
        remarks: updates.remarks || '',
        action: 'owner_changed'
      });
      recordedChange = true;
    }

    // 4. Timeline / Dates Change
    if ((updates.start !== undefined && updates.start !== current.start) || (updates.end !== undefined && updates.end !== current.end)) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'timeline',
        oldValue: `${current.start || ''} to ${current.end || ''}`,
        newValue: `${updated.start || ''} to ${updated.end || ''}`,
        remarks: updates.remarks || '',
        action: 'timeline_changed'
      });
      recordedChange = true;
    }

    // 5. Fallback if other fields changed
    if (!recordedChange) {
      this.recordActivity({
        ref: updated.ref,
        milestone: updated.milestone,
        activity: updated.activity,
        author: logAuthor,
        field: 'details',
        oldValue: '',
        newValue: 'Updated deliverable details',
        remarks: updates.remarks || '',
        action: 'updated'
      });
    }

    this.items[index] = updated;
    this.save();
    return updated;
  }

  create(newItem, author = 'Team Member') {
    if (!newItem.ref) {
      const maxId = this.items.length + 1;
      newItem.ref = `GEN.${String(maxId).padStart(2, '0')}`;
    }

    const existing = this.getByRef(newItem.ref);
    if (existing) {
      throw new Error(`Item with ref "${newItem.ref}" already exists`);
    }

    const item = {
      ...newItem,
      ref: newItem.ref,
      milestone: newItem.milestone || 'General',
      activity: newItem.activity || '',
      niit_role: newItem.niit_role || 'Support',
      partner_owner: newItem.partner_owner || '',
      start: newItem.start || new Date().toISOString().split('T')[0],
      end: newItem.end || new Date().toISOString().split('T')[0],
      status: newItem.status || 'Not Started',
      actual_completion: newItem.actual_completion || '',
      remarks: newItem.remarks || '',
      updatedAt: new Date().toISOString()
    };

    this.items.unshift(item);
    this.save();

    this.recordActivity({
      ref: item.ref,
      milestone: item.milestone,
      activity: item.activity,
      author: item.partner_owner || author,
      field: 'item',
      oldValue: '',
      newValue: 'Created',
      remarks: item.remarks,
      action: 'created'
    });

    return item;
  }

  delete(ref, author = 'Team Member') {
    const index = this.items.findIndex(item => item.ref === ref);
    if (index === -1) return false;

    const removed = this.items.splice(index, 1)[0];
    this.save();

    this.recordActivity({
      ref: removed.ref,
      milestone: removed.milestone,
      activity: removed.activity,
      author,
      field: 'item',
      oldValue: 'Existing',
      newValue: 'Deleted',
      remarks: '',
      action: 'deleted'
    });

    return true;
  }

  getMilestones() {
    const set = new Set();
    this.items.forEach(item => {
      if (item.milestone) set.add(item.milestone);
    });
    return Array.from(set);
  }

  getStats() {
    const today = new Date().toISOString().split('T')[0];
    const next14Days = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];

    const counts = {
      total: this.items.length,
      'In Progress': 0,
      'Ongoing': 0,
      'Completed': 0,
      'Not Started': 0,
      'On Hold': 0,
      overdue: 0,
      upcomingDeadline: 0,
      leadRoles: 0,
      supportRoles: 0
    };

    const milestoneBreakdown = {};

    this.items.forEach(item => {
      const s = item.status || 'Not Started';
      if (counts[s] !== undefined) counts[s]++;
      else counts[s] = 1;

      if (item.niit_role === 'Lead') counts.leadRoles++;
      else counts.supportRoles++;

      // Overdue check
      if (item.end && item.end < today && item.status !== 'Completed') {
        counts.overdue++;
      }

      // Upcoming in next 14 days
      if (item.end && item.end >= today && item.end <= next14Days && item.status !== 'Completed') {
        counts.upcomingDeadline++;
      }

      const m = item.milestone || 'Other';
      if (!milestoneBreakdown[m]) {
        milestoneBreakdown[m] = { total: 0, completed: 0, inProgress: 0 };
      }
      milestoneBreakdown[m].total++;
      if (item.status === 'Completed') milestoneBreakdown[m].completed++;
      if (item.status === 'In Progress' || item.status === 'Ongoing') milestoneBreakdown[m].inProgress++;
    });

    const completionRate = counts.total > 0 
      ? Math.round((counts['Completed'] / counts.total) * 100) 
      : 0;

    return {
      counts,
      completionRate,
      milestoneBreakdown
    };
  }

  // Replace the whole tracker with items imported from an uploaded Excel sheet
  replaceAll(items) {
    const now = new Date().toISOString();
    this.items = items.map(i => ({ ...i, updatedAt: i.updatedAt || now }));
    this.save();
    this.recordActivity({
      ref: '-',
      milestone: '-',
      activity: `Tracker data replaced from Excel import (${this.items.length} rows)`,
      author: 'Team Member',
      field: 'item',
      oldValue: '',
      newValue: 'Imported',
      remarks: '',
      action: 'created'
    });
    return this.items.length;
  }

  resetToSeed() {
    if (fs.existsSync(SEED_FILE)) {
      this.items = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
      this.activityLogs = [];
      this.save();
      this.saveLogs();
      return true;
    }
    return false;
  }
}

module.exports = new DataStore();
