import React, { useState, useEffect } from 'react';
import { X, CheckCircle, Clock, User, Calendar, Tag, History, Send, AlertTriangle, ArrowRight } from 'lucide-react';

const STATUS_OPTIONS = ['Not Started', 'In Progress', 'Ongoing', 'Completed', 'On Hold'];

export default function ActivityDrawer({
  item,
  isOpen,
  onClose,
  onSave,
  historyLogs = [],
  initialTab = 'update'
}) {
  const [status, setStatus] = useState('');
  const [remarks, setRemarks] = useState('');
  const [activityTitle, setActivityTitle] = useState('');
  const [activityRef, setActivityRef] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [actualCompletion, setActualCompletion] = useState('');
  const [owner, setOwner] = useState('');
  const [actual, setActual] = useState('');
  const [hdfcOwner, setHdfcOwner] = useState('');
  const [newComment, setNewComment] = useState('');
  const [activeTab, setActiveTab] = useState(initialTab); // 'update' | 'history'
  const [isSaving, setIsSaving] = useState(false);
  const [customValues, setCustomValues] = useState({});

  const customColumns = (() => {
    try {
      const raw = localStorage.getItem('hdfc_table_custom_columns');
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  })();

  useEffect(() => {
    if (item) {
      setStatus(item.status || 'Not Started');
      setRemarks(item.remarks || '');
      setActivityTitle(item.activity || '');
      setActivityRef(item.ref || '');
      setStartDate(item.start || '');
      setEndDate(item.end || '');
      setActualCompletion(item.actual_completion || '');
      setOwner(item.partner_owner || '');
      setActual(item.actual || '');
      setHdfcOwner(item.hdfc_owner || '');
      setNewComment('');
      setActiveTab(initialTab);

      const vals = {};
      customColumns.forEach(c => {
        vals[c.id] = item[c.id] || '';
      });
      setCustomValues(vals);
    }
  }, [item, initialTab, isOpen]);

  if (!isOpen || !item) return null;

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (invalidTimeline) return;
    setIsSaving(true);

    let finalRemarks = remarks;
    if (newComment.trim()) {
      const ts = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
      finalRemarks = remarks 
        ? `${remarks}\n[${ts}] ${newComment.trim()}`
        : `[${ts}] ${newComment.trim()}`;
    }

    const saved = await onSave(item.ref, {
      ref: activityRef.trim(),
      activity: activityTitle.trim(),
      start: startDate,
      end: endDate,
      status,
      remarks: finalRemarks,
      actual_completion: status === 'Completed' ? actualCompletion : '',
      partner_owner: owner,
      actual,
      hdfc_owner: hdfcOwner,
      ...customValues
    });

    setIsSaving(false);
    if (saved === false) return;
    onClose();
  };

  const handleQuickStatus = async (newSts) => {
    setStatus(newSts);
    let finalActual = newSts === 'Completed' ? actualCompletion : '';
    if (newSts === 'Completed' && !finalActual) {
      finalActual = new Date().toISOString().split('T')[0];
    }
    setActualCompletion(finalActual);
    await onSave(item.ref, {
      status: newSts,
      actual_completion: finalActual
    });
  };

  const isOverdue = item.end && item.end < new Date().toISOString().split('T')[0] && item.status !== 'Completed';
  const invalidTimeline = startDate && endDate && startDate > endDate;

  return (
    <div className="drawer-overlay" onClick={onClose}>
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        {/* Drawer Header */}
        <div className="drawer-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span className="ref-pill">{item.ref}</span>
            <span className={`role-badge ${item.niit_role === 'Lead' ? 'role-lead' : 'role-support'}`}>
              {item.niit_role || 'Support'}
            </span>
            {isOverdue && (
              <span className="badge-overdue">
                <AlertTriangle size={12} /> Overdue
              </span>
            )}
          </div>
          <button className="btn-close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Milestone & Activity Title */}
        <div className="drawer-title-section">
          <div className="drawer-milestone">{item.milestone}</div>
          <h2 className="drawer-activity-title">{item.activity}</h2>
        </div>

        {/* Quick Status Bar */}
        <div className="drawer-quick-status">
          <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>Quick Status:</span>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' }}>
            {STATUS_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                className={`quick-status-btn ${status === opt ? 'active ' + opt.toLowerCase().replace(/\s+/g, '') : ''}`}
                onClick={() => handleQuickStatus(opt)}
              >
                {opt}
              </button>
            ))}
          </div>
        </div>

        {/* Tabs */}
        <div className="drawer-tabs">
          <button 
            className={`drawer-tab ${activeTab === 'update' ? 'active' : ''}`}
            onClick={() => setActiveTab('update')}
          >
            Update & Details
          </button>
          <button 
            className={`drawer-tab ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={14} />
            <span>Activity Logs ({historyLogs.length})</span>
          </button>
        </div>

        <div className="drawer-body">
          {activeTab === 'update' ? (
            <form onSubmit={handleSave}>
              <div className="drawer-meta-grid">
                <div>
                  <label className="form-label">Deliverable Number / Ref</label>
                  <input
                    type="text"
                    className="form-control"
                    value={activityRef}
                    onChange={(e) => setActivityRef(e.target.value)}
                    placeholder="e.g. 1.01"
                    required
                  />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label className="form-label">Activity Title</label>
                  <input
                    type="text"
                    className="form-control"
                    value={activityTitle}
                    onChange={(e) => setActivityTitle(e.target.value)}
                    placeholder="Enter deliverable title"
                    required
                  />
                </div>
              </div>

              {/* Meta Grid */}
              <div className="drawer-meta-grid" style={{ marginTop: '0.85rem' }}>
                <div>
                  <label className="form-label">
                    <User size={13} style={{ display: 'inline', marginRight: '4px' }} />
                    Partner Owner
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="e.g. Saira / Sanjeev"
                  />
                </div>
                <div>
                  <label className="form-label">
                    <Calendar size={13} style={{ display: 'inline', marginRight: '4px' }} />
                    Planned Timeline
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                    <div>
                      <span style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '3px' }}>Start</span>
                      <input
                        type="date"
                        className="form-control"
                        aria-label="Planned start date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                      />
                    </div>
                    <div>
                      <span style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: '3px' }}>End</span>
                      <input
                        type="date"
                        className="form-control"
                        aria-label="Planned end date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              </div>
              {invalidTimeline && (
                <div role="alert" style={{ color: 'var(--status-overdue-text)', fontSize: '0.75rem', marginTop: '6px' }}>
                  Planned end date must be on or after the start date.
                </div>
              )}

              {/* Sub-Owner (Actual) and HDFC Owner Grid */}
              <div className="drawer-meta-grid" style={{ marginTop: '0.85rem' }}>
                <div>
                  <label className="form-label">
                    <User size={13} style={{ display: 'inline', marginRight: '4px' }} />
                    Sub-Owner (Actual)
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={actual}
                    onChange={(e) => setActual(e.target.value)}
                    placeholder="e.g. Rashmi / Avinash"
                  />
                </div>
                <div>
                  <label className="form-label">
                    <Tag size={13} style={{ display: 'inline', marginRight: '4px' }} />
                    HDFC Owner
                  </label>
                  <input
                    type="text"
                    className="form-control"
                    value={hdfcOwner}
                    onChange={(e) => setHdfcOwner(e.target.value)}
                    placeholder="e.g. Myra / Sabnam / Nikita"
                  />
                </div>
              </div>

              {/* Status & Actual Completion */}
              <div className="drawer-meta-grid" style={{ marginTop: '1rem' }}>
                <div>
                  <label className="form-label">Status</label>
                  <select
                    className="form-control"
                    value={status}
                    onChange={(e) => {
                      const nextStatus = e.target.value;
                      setStatus(nextStatus);
                      if (nextStatus === 'Completed') {
                        if (!actualCompletion) setActualCompletion(new Date().toISOString().split('T')[0]);
                      } else {
                        setActualCompletion('');
                      }
                    }}
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>{opt}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="form-label">Actual Completion Date</label>
                  <input
                    type="date"
                    className="form-control"
                    value={actualCompletion}
                    disabled={status !== 'Completed'}
                    onChange={(e) => setActualCompletion(e.target.value)}
                  />
                </div>
              </div>

              {/* Custom Fields (if configured) */}
              {customColumns.length > 0 && (
                <div style={{ marginTop: '1rem', padding: '10px 12px', background: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border-subtle)' }}>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', marginBottom: '8px', textTransform: 'uppercase' }}>
                    Custom Columns
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                    {customColumns.map((col) => (
                      <div key={col.id}>
                        <label className="form-label" style={{ fontSize: '0.75rem', marginBottom: '3px' }}>
                          {col.label}
                        </label>
                        <input
                          type={col.type === 'date' ? 'date' : col.type === 'number' ? 'number' : 'text'}
                          className="form-control"
                          style={{ fontSize: '0.8rem', padding: '4px 8px' }}
                          placeholder={`Enter ${col.label}...`}
                          value={customValues[col.id] || ''}
                          onChange={(e) => setCustomValues({ ...customValues, [col.id]: e.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Current Remarks */}
              <div className="form-group" style={{ marginTop: '1.25rem' }}>
                <label className="form-label">Remarks & Progress History</label>
                <textarea
                  className="form-control"
                  rows="4"
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Record current blockers, milestone progress, or meeting notes..."
                />
              </div>

              {/* Add Progress Note / Comment */}
              <div className="form-group" style={{ marginTop: '1rem' }}>
                <label className="form-label">+ Add New Note / Update</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="e.g. Agreement draft sent to legal team for review..."
                    value={newComment}
                    onChange={(e) => setNewComment(e.target.value)}
                  />
                  <button type="submit" className="btn btn-primary" disabled={isSaving || Boolean(invalidTimeline)}>
                    <Send size={14} />
                    <span>Post</span>
                  </button>
                </div>
              </div>

              <div style={{ marginTop: '2rem', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" className="btn btn-secondary" onClick={onClose} style={{ color: 'var(--text-main)' }}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={isSaving || Boolean(invalidTimeline)}>
                  {isSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          ) : (
            /* History / What's Happened Feed */
            <div className="drawer-history-feed">
              {historyLogs.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>
                  No updates recorded yet on this deliverable.
                </div>
              ) : (
                historyLogs.map((log) => (
                  <div key={log.id} className="history-event-card">
                    <div className="history-event-dot" />
                    <div className="history-event-header">
                      <span className="history-author">{log.author || 'Stakeholder'}</span>
                      <span className="history-time">
                        {new Date(log.timestamp).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}{' '}
                        {new Date(log.timestamp).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className="history-event-desc">
                      {log.field === 'status' ? (
                        <span>
                          Changed status from <strong>{log.oldValue}</strong> to{' '}
                          <span className={`status-badge status-${(log.newValue || '').toLowerCase().replace(/\s+/g, '')}`}>
                            {log.newValue}
                          </span>
                        </span>
                      ) : log.field === 'remarks' ? (
                        <span>Updated progress notes & remarks</span>
                      ) : log.field === 'owner' ? (
                        <span>
                          Reassigned owner from <strong>{log.oldValue || 'Unassigned'}</strong> to <strong>{log.newValue}</strong>
                        </span>
                      ) : log.field === 'timeline' ? (
                        <span>
                          Adjusted timeline: <span style={{ textDecoration: 'line-through', opacity: 0.7 }}>{log.oldValue}</span> &rarr; <strong>{log.newValue}</strong>
                        </span>
                      ) : log.field === 'title' ? (
                        <span>Changed title from <strong>{log.oldValue || 'Untitled'}</strong> to <strong>{log.newValue}</strong></span>
                      ) : log.field === 'ref' ? (
                        <span>Changed deliverable number from <strong>{log.oldValue}</strong> to <strong>{log.newValue}</strong></span>
                      ) : (
                        <span>{log.newValue || log.action || 'Updated deliverable'}</span>
                      )}
                    </div>
                    {log.remarks && log.field !== 'status' && (
                      <div className="history-event-quote">
                        "{log.remarks}"
                      </div>
                    )}
                    {log.remarks && log.field === 'status' && (
                      <div className="history-event-quote" style={{ marginTop: '4px' }}>
                        Note: "{log.remarks}"
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
