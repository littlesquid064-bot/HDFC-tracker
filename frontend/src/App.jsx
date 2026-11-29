import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import DashboardView from './components/DashboardView';
import FilterBar from './components/FilterBar';
import TrackerTable from './components/TrackerTable';
import KanbanBoard from './components/KanbanBoard';
import ActivityLogFeed from './components/ActivityLogFeed';
import MilestoneMatrix from './components/MilestoneMatrix';
import SheetView from './components/SheetView';
import ActivityDrawer from './components/ActivityDrawer';
import AddActivityModal from './components/AddActivityModal';
import ExcelUploadModal from './components/ExcelUploadModal';
import Toast from './components/Toast';
import { api } from './api';
import { calculateProgress } from './sheetMapping';

export default function App() {
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('hdfc_theme') ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  });

  // Core Data State
  const [items, setItems] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isOnline, setIsOnline] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Active View: 'dashboard' | 'table' | 'kanban' | 'feed' | 'matrix' (persisted across refreshes).
  const [activeView, setActiveView] = useState(() => {
    const hash = window.location.hash.replace(/^#/, '');
    if (['dashboard', 'table', 'kanban', 'feed', 'matrix', 'sheet'].includes(hash)) {
      return hash;
    }
    return localStorage.getItem('hdfc_active_view') || 'dashboard';
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  // Filters State (persisted across refreshes)
  const [search, setSearch] = useState('');
  const [selectedMilestone, setSelectedMilestone] = useState(() => localStorage.getItem('hdfc_filter_milestone') || '');
  const [selectedRole, setSelectedRole] = useState(() => localStorage.getItem('hdfc_filter_role') || '');
  const [statusFilter, setStatusFilter] = useState(() => localStorage.getItem('hdfc_filter_status') || '');
  const [filterPreset, setFilterPreset] = useState(() => localStorage.getItem('hdfc_filter_preset') || '');

  // Drawer & Modal State
  const [selectedItem, setSelectedItem] = useState(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [drawerInitialTab, setDrawerInitialTab] = useState('update');
  const [itemHistory, setItemHistory] = useState([]);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isExcelUploadOpen, setIsExcelUploadOpen] = useState(false);
  const [pendingUploadFile, setPendingUploadFile] = useState(null);
  const [toasts, setToasts] = useState([]);

  // Table Customization & Quick Add Row State
  const [isAddColumnOpen, setIsAddColumnOpen] = useState(false);
  const [isColumnManagerOpen, setIsColumnManagerOpen] = useState(false);
  const [isInlineRowOpen, setIsInlineRowOpen] = useState(false);
  const [columnsCount, setColumnsCount] = useState(() => {
    try {
      const raw = localStorage.getItem('hdfc_table_custom_columns');
      const custom = raw ? JSON.parse(raw) : [];
      return 8 + (Array.isArray(custom) ? custom.length : 0);
    } catch (e) {
      return 8;
    }
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('hdfc_theme', theme);
  }, [theme]);

  // Persist active view to localStorage and keep URL hash in sync
  useEffect(() => {
    localStorage.setItem('hdfc_active_view', activeView);
    if (window.location.hash !== `#${activeView}`) {
      window.history.replaceState(null, '', `#${activeView}`);
    }
  }, [activeView]);

  // Support browser Back / Forward buttons via hash navigation
  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (['dashboard', 'table', 'kanban', 'feed', 'matrix', 'sheet'].includes(hash)) {
        setActiveView(hash);
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Persist filter selections
  useEffect(() => {
    localStorage.setItem('hdfc_filter_milestone', selectedMilestone);
    localStorage.setItem('hdfc_filter_role', selectedRole);
    localStorage.setItem('hdfc_filter_status', statusFilter);
    localStorage.setItem('hdfc_filter_preset', filterPreset);
  }, [selectedMilestone, selectedRole, statusFilter, filterPreset]);

  const toggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };

  const addToast = (message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 3200);
  };

  const dismissToast = (id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  };

  // Fetch data & audit logs
  const fetchData = useCallback(async (showToastIndicator = false, silent = false) => {
    try {
      const health = await api.checkHealth();
      setIsOnline(health.isBackendOnline);

      const [itemsRes, logsRes, tableConfigRes] = await Promise.all([
        api.getAll(),
        api.getActivityLogs(100),
        api.getTableConfig()
      ]);

      setItems(itemsRes.data);
      setActivityLogs(logsRes);
      if (tableConfigRes?.customColumns) {
        setColumnsCount(8 + (tableConfigRes.customColumns.length || 0));
      }

      if (showToastIndicator) {
        addToast(itemsRes.source === 'backend' ? 'Synced with live database' : 'Loaded latest local data');
      }
    } catch (err) {
      console.error('Failed to load tracker items:', err);
      if (!silent) addToast('Failed to sync data with server', 'error');
    } finally {
      setLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Live updates: silently re-sync every 30s
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState === 'visible') fetchData(false, true);
    };
    const timer = setInterval(sync, 30000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [fetchData]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    fetchData(true);
  };

  // Open Drawer for an item and load its specific history
  const handleOpenDrawer = async (item, tab = 'update') => {
    setSelectedItem(item);
    setDrawerInitialTab(tab);
    setIsDrawerOpen(true);
    try {
      const logs = await api.getActivityLogs(40, item.ref);
      setItemHistory(logs);
    } catch (e) {
      setItemHistory([]);
    }
  };

  // Save row updates (Status, Remarks, Dates, Owner)
  const handleSaveRow = async (ref, updates) => {
    try {
      setItems(prev => prev.map(item => {
        if (item.ref === ref) {
          const updated = { ...item, ...updates, updatedAt: new Date().toISOString() };
          if (updates.status === 'Completed' && !updated.actual_completion) {
            updated.actual_completion = new Date().toISOString().split('T')[0];
          } else if (updates.status && updates.status !== 'Completed') {
            updated.actual_completion = '';
          }
          return updated;
        }
        return item;
      }));

      const updated = await api.updateItem(ref, updates);
      setItems(prev => prev.map(item =>
        item.ref === ref || item.ref === updated.ref ? updated : item
      ));

      // Update selected drawer item if currently open
      if (selectedItem && selectedItem.ref === ref) {
        setSelectedItem(updated);
        const freshLogs = await api.getActivityLogs(40, updated.ref);
        setItemHistory(freshLogs);
      }

      // Refresh global activity logs
      const freshAllLogs = await api.getActivityLogs(100);
      setActivityLogs(freshAllLogs);

      let changeSummary = 'Saved';
      if (updates.ref && updates.ref !== ref) changeSummary = `Reference: ${ref} → ${updated.ref}`;
      else if (updates.activity) changeSummary = 'Title updated';
      else if (updates.status) changeSummary = `Status: ${updates.status}`;
      else if (updates.start !== undefined || updates.end !== undefined) changeSummary = 'Timeline updated';
      else if (updates.remarks) changeSummary = 'Remarks updated';
      else if (updates.partner_owner) changeSummary = `Owner: ${updates.partner_owner}`;
      addToast(`Logged & Saved [${updated.ref}]: ${changeSummary}`);
      return true;
    } catch (err) {
      console.error('Failed to save activity:', err);
      addToast(`Error saving activity [${ref}]: ${err.message}`, 'error');
      await fetchData();
      return false;
    }
  };

  // Quick 1-click status change from table or kanban
  const handleQuickStatusChange = async (ref, newStatus) => {
    await handleSaveRow(ref, { status: newStatus });
  };

  // Add new activity
  const handleAddActivity = async (newItem) => {
    try {
      const created = await api.createItem(newItem);
      setItems(prev => [created, ...prev]);
      const freshLogs = await api.getActivityLogs(100);
      setActivityLogs(freshLogs);
      addToast(`Created & logged new deliverable [${created.ref}]`);
    } catch (err) {
      console.error('Failed to create activity:', err);
      addToast('Failed to create activity', 'error');
    }
  };

  // Delete activity
  const handleDeleteActivity = async (ref) => {
    try {
      setItems(prev => prev.filter(item => item.ref !== ref));
      if (selectedItem && selectedItem.ref === ref) {
        setIsDrawerOpen(false);
      }
      await api.deleteItem(ref);
      const freshLogs = await api.getActivityLogs(100);
      setActivityLogs(freshLogs);
      addToast(`Deleted activity [${ref}]`);
    } catch (err) {
      console.error('Failed to delete activity:', err);
      addToast(`Failed to delete activity [${ref}]`, 'error');
      fetchData();
    }
  };

  // Reset to original seed data
  const handleReset = async () => {
    if (window.confirm('Reset all 58 milestones to original defaults? Custom changes will be cleared.')) {
      setLoading(true);
      await api.resetToSeed();
      await fetchData();
      addToast('Tracker successfully reset to original seed data', 'info');
    }
  };

  // Export current list to CSV
  const handleExport = () => {
    api.exportCsv(filteredItems.length > 0 ? filteredItems : items);
    addToast(`Exported ${filteredItems.length > 0 ? filteredItems.length : items.length} activities to CSV`);
  };

  // Selective Excel Upload updates handler
  const handleApplyExcelUpdates = async (updatedItems, meta) => {
    try {
      setItems(updatedItems);
      await api.importItems(updatedItems);

      // Persist any renamed column labels
      if (meta?.columnRenames && Object.keys(meta.columnRenames).length > 0) {
        try {
          const raw = localStorage.getItem('hdfc_table_column_labels');
          const existing = raw ? JSON.parse(raw) : {};
          const merged = { ...existing, ...meta.columnRenames };
          localStorage.setItem('hdfc_table_column_labels', JSON.stringify(merged));
          const config = await api.getTableConfig();
          await api.saveTableConfig({ 
            customColumns: config?.customColumns || [], 
            columnOrder: config?.columnOrder || [],
            columnLabels: merged
          });
        } catch (e) {
          console.warn('Could not save column renames:', e);
        }
      }

      await fetchData(false, true);
      addToast(
        `Updated ${meta.updatedColumns.join(', ')} across deliverables — untouched columns preserved!`,
        'success'
      );
    } catch (err) {
      console.error('Failed to apply Excel updates:', err);
      addToast('Error applying Excel updates', 'error');
    }
  };

  // Unique milestones
  const milestones = useMemo(() => {
    const set = new Set();
    items.forEach(i => {
      if (i.milestone) set.add(i.milestone);
    });
    return Array.from(set);
  }, [items]);

  // Operational Counts & Health Metrics
  const counts = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const next14Days = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];

    const c = {
      total: items.length,
      'In Progress': 0,
      'Ongoing': 0,
      'Completed': 0,
      'Not Started': 0,
      'On Hold': 0,
      overdue: 0,
      upcomingDeadline: 0
    };

    items.forEach(i => {
      const s = i.status || 'Not Started';
      if (c[s] !== undefined) c[s]++;
      else c[s] = 1;

      if (i.end && i.end < today && i.status !== 'Completed') {
        c.overdue++;
      }
      if (i.end && i.end >= today && i.end <= next14Days && i.status !== 'Completed') {
        c.upcomingDeadline++;
      }
    });

    return c;
  }, [items]);

  const completionPct = items.length > 0
    ? calculateProgress(items)
    : 0;

  // Filtered Activities
  const filteredItems = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const next14Days = new Date(Date.now() + 14 * 86400000).toISOString().split('T')[0];

    return items.filter(item => {
      // Preset filters
      if (filterPreset === 'inprogress') {
        if (item.status !== 'In Progress' && item.status !== 'Ongoing') return false;
      } else if (filterPreset === 'overdue') {
        if (!item.end || item.end >= today || item.status === 'Completed') return false;
      } else if (filterPreset === 'upcoming') {
        if (!item.end || item.end < today || item.end > next14Days || item.status === 'Completed') return false;
      } else if (filterPreset === 'completed') {
        if (item.status !== 'Completed') return false;
      } else if (filterPreset === 'attention') {
        const isOverdue = item.end && item.end < today && item.status !== 'Completed';
        const isOnHold = item.status === 'On Hold';
        if (!isOverdue && !isOnHold) return false;
      }

      // Status pill filter
      if (statusFilter && (item.status || 'Not Started').toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }

      // Milestone filter
      if (selectedMilestone && item.milestone !== selectedMilestone) {
        return false;
      }

      // Role filter
      if (selectedRole && item.niit_role !== selectedRole) {
        return false;
      }

      // Search filter
      if (search) {
        const q = search.toLowerCase();
        const matchesRef = item.ref && item.ref.toLowerCase().includes(q);
        const matchesActivity = item.activity && item.activity.toLowerCase().includes(q);
        const matchesOwner = item.partner_owner && item.partner_owner.toLowerCase().includes(q);
        const matchesActual = item.actual && item.actual.toLowerCase().includes(q);
        const matchesHdfc = item.hdfc_owner && item.hdfc_owner.toLowerCase().includes(q);
        const matchesRemarks = item.remarks && item.remarks.toLowerCase().includes(q);
        const matchesMilestone = item.milestone && item.milestone.toLowerCase().includes(q);
        if (!matchesRef && !matchesActivity && !matchesOwner && !matchesActual && !matchesHdfc && !matchesRemarks && !matchesMilestone) {
          return false;
        }
      }

      return true;
    });
  }, [items, filterPreset, statusFilter, selectedMilestone, selectedRole, search]);

  const handleClearFilters = () => {
    setSearch('');
    setSelectedMilestone('');
    setSelectedRole('');
    setStatusFilter('');
    setFilterPreset('');
    try {
      localStorage.removeItem('hdfc_filter_milestone');
      localStorage.removeItem('hdfc_filter_role');
      localStorage.removeItem('hdfc_filter_status');
      localStorage.removeItem('hdfc_filter_preset');
    } catch (e) { }
  };

  const handleSelectRefFromFeed = (ref) => {
    const found = items.find(i => i.ref === ref);
    if (found) {
      handleOpenDrawer(found);
    }
  };

  const handleSelectMilestoneFromMatrix = (milestoneName) => {
    setSelectedMilestone(milestoneName);
    setActiveView('table');
  };

  return (
    <div className="app-layout">
      {/* 5-Tab Navigation Sidebar */}
      <Sidebar
        activeView={activeView}
        setActiveView={setActiveView}
        logsCount={activityLogs.length}
        isOnline={isOnline}
        theme={theme}
        toggleTheme={toggleTheme}
        completionPct={completionPct}
        totalDeliverables={items.length}
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
      />

      {/* Main App Column */}
      <div className="app-main-content">
        <Header
          isOnline={isOnline}
          theme={theme}
          toggleTheme={toggleTheme}
          onAddClick={() => setIsAddModalOpen(true)}
          onUploadClick={() => {
            setPendingUploadFile(null);
            setIsExcelUploadOpen(true);
          }}
          onExportClick={handleExport}
          onResetClick={handleReset}
          activeView={activeView}
          onToggleSidebar={() => setIsSidebarOpen(prev => !prev)}
        />

        <main className="main-viewport">
          {loading ? (
            <div className="table-container" style={{ padding: '3.5rem', textAlign: 'center' }}>
              <p style={{ color: 'var(--text-muted)' }}>Loading live tracker data...</p>
            </div>
          ) : (
            <>
              {/* Tab 1: Dashboard View */}
              {activeView === 'dashboard' && (
                <DashboardView
                  items={items}
                  counts={counts}
                  activityLogs={activityLogs}
                  onSelectMilestone={handleSelectMilestoneFromMatrix}
                  onSelectPreset={(preset) => {
                    handleClearFilters();
                    setFilterPreset(preset);
                  }}
                  onSelectFilter={(val) => {
                    handleClearFilters();
                    setStatusFilter(val);
                  }}
                  onOpenDrawer={handleOpenDrawer}
                  onNavigateTab={(tab) => setActiveView(tab)}
                />
              )}

              {/* Filter Bar for Table & Kanban views */}
              {(activeView === 'table' || activeView === 'kanban') && (
                <FilterBar
                  search={search}
                  setSearch={setSearch}
                  selectedMilestone={selectedMilestone}
                  setSelectedMilestone={setSelectedMilestone}
                  selectedRole={selectedRole}
                  setSelectedRole={setSelectedRole}
                  filterPreset={filterPreset}
                  setFilterPreset={setFilterPreset}
                  activeView={activeView}
                  setActiveView={setActiveView}
                  milestones={milestones}
                  onClear={handleClearFilters}
                  onRefresh={handleRefresh}
                  isRefreshing={isRefreshing}
                  onAddRowClick={() => setIsInlineRowOpen(prev => !prev)}
                  onAddColClick={() => setIsAddColumnOpen(true)}
                  onManageColsClick={() => setIsColumnManagerOpen(true)}
                  columnsCount={columnsCount}
                />
              )}

              {/* Tab 2: Table View */}
              {activeView === 'table' && (
                <TrackerTable
                  items={filteredItems}
                  onSaveRow={handleSaveRow}
                  onDeleteRow={handleDeleteActivity}
                  onOpenDrawer={handleOpenDrawer}
                  onAddRow={handleAddActivity}
                  onOpenAddModal={() => setIsAddModalOpen(true)}
                  milestones={milestones}
                  isGrouped={!statusFilter && !search && !filterPreset}
                  isInlineRowOpen={isInlineRowOpen}
                  setIsInlineRowOpen={setIsInlineRowOpen}
                  isAddColumnOpen={isAddColumnOpen}
                  setIsAddColumnOpen={setIsAddColumnOpen}
                  isColumnManagerOpen={isColumnManagerOpen}
                  setIsColumnManagerOpen={setIsColumnManagerOpen}
                  onColumnsChange={setColumnsCount}
                />
              )}

              {/* Tab 3: Kanban Board */}
              {activeView === 'kanban' && (
                <KanbanBoard
                  items={filteredItems}
                  onSelectRow={handleOpenDrawer}
                  onQuickStatusChange={handleQuickStatusChange}
                />
              )}

              {/* Tab 4: Activity Logs Feed */}
              {activeView === 'feed' && (
                <ActivityLogFeed
                  logs={activityLogs}
                  onSelectRef={handleSelectRefFromFeed}
                />
              )}

              {/* Tab 5: Readiness Matrix */}
              {activeView === 'matrix' && (
                <MilestoneMatrix
                  items={items}
                  onSelectMilestone={handleSelectMilestoneFromMatrix}
                />
              )}

              {/* Tab 6: Uploaded Excel Sheet */}
              {activeView === 'sheet' && (
                <SheetView
                  onToast={addToast}
                  items={items}
                  onOpenUploadModal={(file) => {
                    setPendingUploadFile(file);
                    setIsExcelUploadOpen(true);
                  }}
                  onSyncItems={async (newItems) => {
                    const ok = await api.importItems(newItems);
                    if (!ok) {
                      addToast('Server rejected the sync — restart the backend (npm start) and try again', 'error');
                      return;
                    }
                    await fetchData(false, true);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Activity Details & Quick Fill Drawer */}
      <ActivityDrawer
        item={selectedItem}
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        onSave={handleSaveRow}
        historyLogs={itemHistory}
        initialTab={drawerInitialTab}
      />

      {/* Add Deliverable Modal */}
      <AddActivityModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onAdd={handleAddActivity}
        milestones={milestones}
      />

      {/* Excel Selective Upload Modal */}
      <ExcelUploadModal
        isOpen={isExcelUploadOpen}
        onClose={() => {
          setIsExcelUploadOpen(false);
          setPendingUploadFile(null);
        }}
        initialFile={pendingUploadFile}
        items={items}
        onApplyUpdates={handleApplyExcelUpdates}
        onToast={addToast}
      />

      <Toast toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
