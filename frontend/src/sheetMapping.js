// Maps Excel columns <-> tracker item fields so the uploaded sheet drives the
// Dashboard, Table and Kanban views.
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const STATUSES = ['Not Started', 'In Progress', 'Ongoing', 'Completed', 'On Hold'];

// Step-by-step progress weight contributed by each status
export const STATUS_WEIGHTS = {
  'Completed': 1.0,      // 100% complete
  'Ongoing': 0.7,        // 70% recurring / active delivery
  'In Progress': 0.5,    // 50% actively underway
  'On Hold': 0.2,        // 20% initiated but on hold
  'Not Started': 0.0     // 0%
};

export function getMilestoneDisplayNameMap(milestones = []) {
  const orderedMilestones = [...new Set(milestones.filter(Boolean))].sort((a, b) => {
    const numberA = Number(a.match(/^\s*(\d+)\s*[·.)-]/)?.[1] || Number.MAX_SAFE_INTEGER);
    const numberB = Number(b.match(/^\s*(\d+)\s*[·.)-]/)?.[1] || Number.MAX_SAFE_INTEGER);
    return numberA - numberB || a.localeCompare(b);
  });

  return new Map(orderedMilestones.map((milestone, index) => {
    const match = milestone.match(/^(\s*)\d+(\s*[·.)-]\s*)(.*)$/);
    const displayName = match
      ? `${match[1]}${String(index + 1).padStart(2, '0')}${match[2]}${match[3]}`
      : milestone;
    return [milestone, displayName];
  }));
}

export function calculateProgress(items = []) {
  if (!items || items.length === 0) return 0;
  const totalScore = items.reduce((acc, item) => {
    const s = item.status || 'Not Started';
    const w = STATUS_WEIGHTS[s] !== undefined ? STATUS_WEIGHTS[s] : 0;
    return acc + w;
  }, 0);
  return Math.min(100, Math.round((totalScore / items.length) * 100));
}

export function calculateProgressFromCounts(counts = {}) {
  const total = counts.total || 0;
  if (total === 0) return 0;
  const score = 
    ((counts['Completed'] || 0) * (STATUS_WEIGHTS['Completed'] || 1.0)) +
    ((counts['Ongoing'] || 0) * (STATUS_WEIGHTS['Ongoing'] || 0.7)) +
    ((counts['In Progress'] || 0) * (STATUS_WEIGHTS['In Progress'] || 0.5)) +
    ((counts['On Hold'] || 0) * (STATUS_WEIGHTS['On Hold'] || 0.2));
  return Math.min(100, Math.round((score / total) * 100));
}

// header text (lower-case, trimmed) -> item field
const HEADER_FIELDS = {
  'ref': 'ref',
  'milestone': 'milestone',
  'activity / deliverable': 'activity',
  'activity': 'activity',
  'deliverable': 'activity',
  'deliverable / sla (where specified)': 'sla',
  'niit role': 'niit_role',
  'role': 'niit_role',
  'partner owner (name)': 'partner_owner',
  'partner owner': 'partner_owner',
  'owner': 'partner_owner',
  'actual': 'actual',
  'actuals': 'actual',
  'sub-owner': 'actual',
  'sub owner': 'actual',
  'subowner': 'actual',
  'hdfc owner': 'hdfc_owner',
  'hdfc_owner': 'hdfc_owner',
  'hdfc': 'hdfc_owner',
  'committed start date': 'start',
  'start date': 'start',
  'start': 'start',
  'committed completion date': 'end',
  'completion date': 'end',
  'end date': 'end',
  'end': 'end',
  'status': 'status',
  'actual completion date': 'actual_completion',
  'actual completion': 'actual_completion',
  'remarks / dependency / blocker': 'remarks',
  'remarks': 'remarks'
};

export const FIELD_LABELS = {
  ref: 'REF',
  milestone: 'MILESTONE',
  activity: 'ACTIVITY / DELIVERABLE',
  niit_role: 'ROLE',
  partner_owner: 'OWNER',
  actual: 'SUB-OWNER',
  hdfc_owner: 'HDFC OWNER',
  start: 'START DATE',
  end: 'END DATE',
  status: 'STATUS',
  actual_completion: 'ACTUAL COMPLETION',
  remarks: 'REMARKS / BLOCKERS'
};

export const fieldForHeader = (label) => HEADER_FIELDS[String(label).trim().toLowerCase()] || null;

const DATE_FIELDS = new Set(['start', 'end', 'actual_completion']);

export function toIsoDate(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*[-\s/,]*(\d{2,4})$/.exec(t);
  if (m) {
    const mi = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase());
    if (mi >= 0) {
      const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
      return `${yr}-${String(mi + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
    }
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
}

export function toSheetDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1].slice(2)}` : (iso || '');
}

function normaliseStatus(v) {
  const t = String(v || '').trim().toLowerCase();
  const hit = STATUSES.find(s => s.toLowerCase() === t);
  if (hit) return hit;
  if (t === 'delayed') return 'In Progress';
  return 'Not Started';
}

// sheet rows -> tracker items (unique refs guaranteed)
export function sheetToItems(sheet) {
  const colField = {};
  sheet.columns.forEach(c => { if (c.field) colField[c.id] = c.field; });
  const seen = new Set();
  return sheet.rows.map((r, n) => {
    const item = {};
    Object.entries(colField).forEach(([colId, field]) => {
      const v = r.cells[colId] ?? '';
      item[field] = DATE_FIELDS.has(field) ? toIsoDate(v) : String(v).trim();
    });
    item.status = normaliseStatus(item.status);
    item.niit_role = item.niit_role || 'Support';
    item.milestone = item.milestone || 'General';
    item.activity = item.activity || '';
    item.partner_owner = item.partner_owner || '';
    item.actual = item.actual || '';
    item.hdfc_owner = item.hdfc_owner || '';
    item.remarks = item.remarks || '';
    item.actual_completion = item.actual_completion || '';
    let ref = item.ref || `ROW.${n + 1}`;
    while (seen.has(ref)) ref = `${ref}-${n + 1}`;
    seen.add(ref);
    item.ref = ref;
    return item;
  });
}

// Pull tracker item values back into the sheet (after edits made in Table / Kanban).
// Returns the same sheet object if nothing changed.
export function applyItemsToSheet(sheet, items) {
  const first = sheet.columns[0];
  if (!first) return sheet;
  const byRef = new Map(items.map(i => [i.ref, i]));
  let changed = false;
  const rows = sheet.rows.map(r => {
    const item = byRef.get(String(r.cells[first.id] ?? '').trim());
    if (!item) return r;
    let cells = r.cells;
    sheet.columns.forEach(c => {
      if (!c.field || c.field === 'ref') return;
      const itemVal = item[c.field] ?? '';
      const cur = r.cells[c.id] ?? '';
      const next = DATE_FIELDS.has(c.field) ? toSheetDate(itemVal) : String(itemVal);
      const same = DATE_FIELDS.has(c.field) ? toIsoDate(cur) === itemVal : cur.trim() === next.trim();
      // a blank status in Excel becomes "Not Started" in the tracker: don't write that back
      if (same || (c.field === 'status' && cur.trim() === '' && next === 'Not Started')) return;
      if (cells === r.cells) cells = { ...r.cells };
      cells[c.id] = next;
      changed = true;
    });
    return cells === r.cells ? r : { ...r, cells };
  });
  return changed ? { ...sheet, rows } : sheet;
}
