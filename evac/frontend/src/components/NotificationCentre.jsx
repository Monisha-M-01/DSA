import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAlerts,
  seedThreeDemoAlerts,
  triggerDemoAgaraAlert,
  updateOfficialAlert,
  withdrawOfficialAlert,
} from '../api';
import { useEvac } from '../App';

const PREFS_KEY = 'evac_alert_prefs_v2';
const READ_KEY = 'evac_alert_read_v1';
const ACK_KEY = 'evac_alert_ack_v1';
const DELIVERED_PUSH_KEY = 'evac_alert_pushed_v1';

const MONITOR_AREAS = [
  'Bengaluru (City-wide)',
  'Agara Lake',
  'HSR Layout',
  'Koramangala',
  'Silk Board',
  'Bellandur',
];

const SEVERITY_RANK = {
  CRITICAL: 0,
  WARNING: 1,
  ADVISORY: 1,
  INFORMATION: 2,
};

const SEVERITY_STYLES = {
  CRITICAL: {
    badge: 'bg-red-500/15 text-red-400 border-red-500/45',
    dot: 'bg-red-500',
    label: 'CRITICAL',
  },
  WARNING: {
    badge: 'bg-amber-500/15 text-amber-400 border-amber-500/45',
    dot: 'bg-amber-400',
    label: 'WARNING',
  },
  ADVISORY: {
    badge: 'bg-amber-500/15 text-amber-400 border-amber-500/45',
    dot: 'bg-amber-400',
    label: 'WARNING',
  },
  INFORMATION: {
    badge: 'bg-slate-500/15 text-slate-300 border-slate-500/40',
    dot: 'bg-sky-400',
    label: 'INFORMATION',
  },
};

function readJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeCategory(severity) {
  if (severity === 'CRITICAL') return 'CRITICAL';
  if (severity === 'WARNING' || severity === 'ADVISORY') return 'WARNING';
  return 'INFORMATION';
}

export default function NotificationCentre() {
  const { state, dispatch, addToast, triggerEvacuateMe } = useEvac();
  const isDark = state.theme === 'dark';

  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('alerts'); // 'alerts' | 'prefs' | 'demo'
  const [filter, setFilter] = useState('all'); // 'all' | 'CRITICAL' | 'WARNING' | 'INFORMATION' | 'unread' | 'history'
  const [search, setSearch] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [fromCache, setFromCache] = useState(false);
  const [savedAt, setSavedAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pushPerm, setPushPerm] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const [prefs, setPrefs] = useState(() =>
    readJsonStorage(PREFS_KEY, {
      receiveCritical: true,
      receiveWarnings: true,
      receiveInfo: true,
      pushEnabled: true,
      areas: ['Bengaluru (City-wide)', 'Agara Lake', 'HSR Layout', 'Koramangala'],
    })
  );
  const [readIds, setReadIds] = useState(() => readJsonStorage(READ_KEY, {}));
  const [ackIds, setAckIds] = useState(() => readJsonStorage(ACK_KEY, {}));
  const pushedRef = useRef(readJsonStorage(DELIVERED_PUSH_KEY, {}));

  const updatePrefs = (patch) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveJsonStorage(PREFS_KEY, next);
      return next;
    });
  };

  const toggleArea = (area) => {
    setPrefs((prev) => {
      const has = prev.areas.includes(area);
      const areas = has ? prev.areas.filter((a) => a !== area) : [...prev.areas, area];
      const next = { ...prev, areas };
      saveJsonStorage(PREFS_KEY, next);
      return next;
    });
  };

  const markRead = (alertId, rev) => {
    const key = `${alertId}:r${rev}`;
    setReadIds((prev) => {
      if (prev[key]) return prev;
      const next = { ...prev, [key]: true };
      saveJsonStorage(READ_KEY, next);
      return next;
    });
  };

  const acknowledgeAlert = (alertId, rev) => {
    const key = `${alertId}:r${rev}`;
    markRead(alertId, rev);
    setAckIds((prev) => {
      if (prev[key]) return prev;
      const next = { ...prev, [key]: true };
      saveJsonStorage(ACK_KEY, next);
      return next;
    });
  };

  // Match alert category + geographical area against user preferences (no continuous GPS required)
  const matchesSubscription = useCallback(
    (alert) => {
      const cat = normalizeCategory(alert.severity);
      if (cat === 'CRITICAL' && !prefs.receiveCritical) return false;
      if (cat === 'WARNING' && !prefs.receiveWarnings) return false;
      if (cat === 'INFORMATION' && !prefs.receiveInfo) return false;
      if (alert.scope === 'city') return prefs.areas.includes('Bengaluru (City-wide)');
      return (
        prefs.areas.includes('Bengaluru (City-wide)') ||
        prefs.areas.some((a) => alert.area?.toLowerCase().includes(a.toLowerCase()))
      );
    },
    [prefs]
  );

  // Sync alerts from backend (with offline cache fallback & duplicate push prevention)
  const refreshAlerts = useCallback(async () => {
    try {
      const res = await fetchAlerts();
      const list = res.alerts || [];
      setAlerts(list);
      setFromCache(Boolean(res._fromCache));
      setSavedAt(res._savedAt || Date.now());

      window.dispatchEvent(new CustomEvent('evac-official-alerts', { detail: list }));

      // Optional Web Push only for CRITICAL / WARNING (never unnecessary urgent push for INFORMATION)
      if (
        !res._fromCache &&
        prefs.pushEnabled &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        for (const a of list) {
          const cat = normalizeCategory(a.severity);
          if (cat === 'INFORMATION') continue;
          const dedupKey = `${a.id}:r${a.revision}:${a.effective_status}`;
          if (
            a.effective_status === 'active' &&
            matchesSubscription(a) &&
            !pushedRef.current[dedupKey]
          ) {
            pushedRef.current[dedupKey] = true;
            saveJsonStorage(DELIVERED_PUSH_KEY, pushedRef.current);
            try {
              new Notification(`[${cat}] ${a.title}`, {
                body: `${a.official_label}: ${a.area} — ${a.message}`,
              });
            } catch {
              // ignore restricted notification contexts
            }
          }
        }
      }
    } catch {
      // ignore background poll failures
    }
  }, [matchesSubscription, prefs.pushEnabled]);

  useEffect(() => {
    const t0 = setTimeout(refreshAlerts, 0);
    const id = setInterval(refreshAlerts, 15000);
    const onOpen = () => {
      setOpen(true);
      setTab('alerts');
      refreshAlerts();
    };
    const onRefresh = () => refreshAlerts();
    window.addEventListener('evac-open-notifications', onOpen);
    window.addEventListener('evac-alerts-refresh', onRefresh);
    let ch = null;
    try {
      ch = new BroadcastChannel('evac-alerts-sync');
      ch.onmessage = () => refreshAlerts();
    } catch {
      // ignore if BroadcastChannel unavailable
    }
    return () => {
      clearTimeout(t0);
      clearInterval(id);
      window.removeEventListener('evac-open-notifications', onOpen);
      window.removeEventListener('evac-alerts-refresh', onRefresh);
      if (ch) ch.close();
    };
  }, [refreshAlerts]);

  const sortedAlerts = useMemo(() => {
    return [...alerts].sort((a, b) => {
      const activeA = a.effective_status === 'active' ? 0 : 1;
      const activeB = b.effective_status === 'active' ? 0 : 1;
      if (activeA !== activeB) return activeA - activeB;
      const rA = SEVERITY_RANK[a.severity] ?? 2;
      const rB = SEVERITY_RANK[b.severity] ?? 2;
      if (rA !== rB) return rA - rB;
      return new Date(b.issued_at || 0).getTime() - new Date(a.issued_at || 0).getTime();
    });
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedAlerts.filter((a) => {
      const isActive = a.effective_status === 'active';
      const cat = normalizeCategory(a.severity);
      const isRead = Boolean(readIds[`${a.id}:r${a.revision}`]);

      if (filter === 'history') {
        if (isActive) return false;
      } else {
        if (!isActive) return false;
        if (filter === 'unread' && isRead) return false;
        if (filter !== 'all' && filter !== 'unread' && cat !== filter) return false;
      }

      if (q) {
        const hay = `${a.title} ${a.message} ${a.area} ${a.official_ref} ${a.severity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sortedAlerts, filter, search, readIds]);

  const counts = useMemo(() => {
    let activeUnread = 0;
    let unreadCritical = 0;
    let unreadWarning = 0;
    let history = 0;
    for (const a of sortedAlerts) {
      if (a.effective_status !== 'active') {
        history++;
        continue;
      }
      if (!matchesSubscription(a)) continue;
      const isRead = Boolean(readIds[`${a.id}:r${a.revision}`]);
      if (!isRead) {
        activeUnread++;
        const cat = normalizeCategory(a.severity);
        if (cat === 'CRITICAL') unreadCritical++;
        else if (cat === 'WARNING') unreadWarning++;
      }
    }
    return { activeUnread, unreadCritical, unreadWarning, history };
  }, [sortedAlerts, readIds, matchesSubscription]);

  const activeBannerAlert = useMemo(() => {
    return (
      sortedAlerts.find(
        (a) =>
          a.effective_status === 'active' &&
          normalizeCategory(a.severity) !== 'INFORMATION' &&
          matchesSubscription(a) &&
          !ackIds[`${a.id}:r${a.revision}`]
      ) || null
    );
  }, [sortedAlerts, matchesSubscription, ackIds]);

  const activeRelevantCount = useMemo(
    () =>
      sortedAlerts.filter(
        (a) => a.effective_status === 'active' && matchesSubscription(a)
      ).length,
    [sortedAlerts, matchesSubscription]
  );

  const badgeColor =
    counts.unreadCritical > 0
      ? 'bg-red-500'
      : counts.unreadWarning > 0
      ? 'bg-amber-500'
      : 'bg-teal-500';

  const requestPush = async () => {
    if (typeof Notification === 'undefined') {
      addToast('Browser does not support Web Push notifications', 'warn');
      return;
    }
    const perm = await Notification.requestPermission();
    setPushPerm(perm);
    if (perm === 'granted') updatePrefs({ pushEnabled: true });
    addToast(
      perm === 'granted'
        ? 'Web Push enabled for Critical & Warning alerts (online only)'
        : 'Web Push permission declined — in-app alerts remain active',
      perm === 'granted' ? 'info' : 'warn'
    );
  };

  const locateAlert = (a) => {
    markRead(a.id, a.revision);
    if (Number.isFinite(a.lat) && Number.isFinite(a.lng)) {
      window.dispatchEvent(
        new CustomEvent('evac-locate-node', {
          detail: { lat: a.lat, lng: a.lng, label: a.area, kind: 'dest' },
        })
      );
    }
    const closed = a.closed_edges || [];
    const curRoute = state.plan?.routes?.[state.selectedRouteIdx || 0];
    if (closed.length && curRoute?.path?.length >= 2) {
      const idByName = {};
      for (const z of state.zones) idByName[z.name] = z.id;
      const closedSet = new Set(closed.map(([u, v]) => `${Math.min(u, v)}-${Math.max(u, v)}`));
      let crosses = false;
      for (let i = 0; i + 1 < curRoute.path.length; i++) {
        const u = idByName[curRoute.path[i]];
        const v = idByName[curRoute.path[i + 1]];
        if (closedSet.has(`${Math.min(u, v)}-${Math.max(u, v)}`)) {
          crosses = true;
          break;
        }
      }
      if (crosses) {
        addToast(
          `Active route crosses closed road in "${a.area}" — recalculating via C engine…`,
          'error'
        );
        dispatch({
          type: 'SET_CLOSURE_NOTICE',
          notice: {
            tone: 'amber',
            text: `Official closure (${a.area}) affected your route — recalculating via C engine.`,
          },
        });
        if (!state.loading && typeof triggerEvacuateMe === 'function') {
          triggerEvacuateMe();
        }
      }
    }
    setOpen(false);
  };

  const handleSeedAllThree = async () => {
    setBusy(true);
    try {
      const res = await seedThreeDemoAlerts(true);
      if (res.blocked_edges) {
        dispatch({ type: 'SET_REPORTS', reports: state.reports, blockedEdges: res.blocked_edges });
      }
      await refreshAlerts();
      setTab('alerts');
      setFilter('all');
      addToast('Seeded 3 DEMONSTRATION ONLY alerts (Critical, Warning, Information)', 'warn');
    } catch (err) {
      addToast(`Demo seed failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePublishAgaraDemo = async () => {
    setBusy(true);
    try {
      const res = await triggerDemoAgaraAlert(true);
      if (res.blocked_edges) {
        dispatch({ type: 'SET_REPORTS', reports: state.reports, blockedEdges: res.blocked_edges });
      }
      await refreshAlerts();
      addToast('Published Agara Lake WARNING (DEMONSTRATION ONLY)', 'warn');
    } catch (err) {
      addToast(`Demo publish failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCorrectAgaraDemo = async () => {
    setBusy(true);
    try {
      await updateOfficialAlert({
        id: 'demo-agara-lake-flood',
        severity: 'CRITICAL',
        title: 'UPDATED: Avoid Agara Lake & Outer Ring Road Stretch',
        message:
          'Water level rising rapidly. Official diversion active via 14th Main Road HSR Layout. Helpline: 112 (DEMONSTRATION ONLY).',
      });
      await refreshAlerts();
      addToast('Published correction (Agara Lake updated in-place, rev incremented)', 'info');
    } catch (err) {
      addToast(`Correction failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawAgaraDemo = async () => {
    setBusy(true);
    try {
      await withdrawOfficialAlert({
        id: 'demo-agara-lake-flood',
        reason: 'Water receded — advisory withdrawn for demonstration.',
      });
      await refreshAlerts();
      addToast('Agara Lake warning withdrawn (moved to History)', 'info');
    } catch (err) {
      addToast(`Withdrawal failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const panelCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/98 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white/99 text-[#1f2328]';
  const subCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';

  // Never display citizen notification centre inside Command mode, or when no active relevant alerts exist
  if (state.uiMode === 'command' || (activeRelevantCount === 0 && !open)) {
    return null;
  }

  return (
    <div className="relative">
      {/* Compact banner when an active relevant CRITICAL or WARNING alert exists */}
      {activeBannerAlert && (
        <div
          role="alert"
          className={`evac-alert-banner fixed top-[54px] left-1/2 z-[515] flex w-[min(640px,calc(100vw-24px))] -translate-x-1/2 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] shadow-xl backdrop-blur-md ${
            normalizeCategory(activeBannerAlert.severity) === 'CRITICAL'
              ? 'border-red-500/70 bg-red-950/95 text-red-100'
              : 'border-amber-500/70 bg-amber-950/92 text-amber-100'
          }`}
        >
          <div className="min-w-0 flex-1">
            <span
              className={`mr-1.5 rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider text-white uppercase ${
                normalizeCategory(activeBannerAlert.severity) === 'CRITICAL'
                  ? 'bg-red-600'
                  : 'bg-amber-600'
              }`}
            >
              {normalizeCategory(activeBannerAlert.severity)}
            </span>
            <strong className="truncate">{activeBannerAlert.title}</strong>
            <span className="ml-1.5 text-[10px] opacity-80">
              ({activeBannerAlert.area})
            </span>
          </div>
          <div className="evac-alert-banner-actions flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTab('alerts');
                setFilter('all');
                setOpen(true);
              }}
              className="rounded border border-white/35 bg-white/15 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-white/25"
            >
              View details
            </button>
            <button
              type="button"
              onClick={() =>
                acknowledgeAlert(activeBannerAlert.id, activeBannerAlert.revision)
              }
              className="rounded bg-white px-2 py-0.5 text-[10px] font-bold text-slate-900 hover:bg-slate-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {activeRelevantCount > 0 && (
        <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) refreshAlerts();
        }}
        title="Official Emergency Notifications"
        aria-label="Official Emergency Notifications"
        className={`relative flex h-7 w-7 items-center justify-center rounded-md border text-xs transition ${
          open
            ? 'border-teal-500 bg-teal-600 text-white'
            : isDark
            ? 'border-[#30363d] bg-[#1f2630] text-[#e6edf3] hover:bg-[#30363d]'
            : 'border-[#d0d7de] bg-[#f6f8fa] text-[#24292f] hover:bg-[#eaeef2]'
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {counts.activeUnread > 0 && (
          <span className={`absolute -top-1 -right-1 flex h-3.5 min-w-[14px] items-center justify-center rounded-full px-0.5 text-[9px] font-bold text-white ${badgeColor}`}>
            {counts.activeUnread}
          </span>
        )}
        </button>
      )}

      {open && (
        <div
          className={`fixed top-14 right-3 z-[700] flex max-h-[78dvh] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur-xl ${panelCls}`}
        >
          {/* Header */}
          <div className={`flex items-center justify-between border-b px-3 py-2 ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}`}>
            <div>
              <div className="text-xs font-bold">Emergency Notifications</div>
              <div className={`text-[9.5px] ${subCls}`}>
                {fromCache
                  ? `Cached offline · ${savedAt ? fmtTime(new Date(savedAt).toISOString()) : 'stale'}`
                  : 'Verified channel · DEMONSTRATION ONLY'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`rounded px-1.5 py-0.5 text-xs ${subCls} hover:opacity-100`}
            >
              ✕
            </button>
          </div>

          {/* Primary Tabs */}
          <div className={`grid grid-cols-3 border-b text-[10.5px] font-semibold ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}`}>
            {[
              { id: 'alerts', label: `Alerts (${sortedAlerts.filter((a) => a.effective_status === 'active').length})` },
              { id: 'prefs', label: 'Preferences' },
              { id: 'demo', label: 'Sim Authority' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`py-1.5 transition ${tab === t.id ? 'border-b-2 border-teal-500 text-teal-500' : subCls}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Filter Bar & Search (Alerts Tab) */}
          {tab === 'alerts' && (
            <div className={`space-y-1.5 border-b px-2.5 py-2 ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}`}>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search announcements, area, ref…"
                className={`w-full rounded border px-2 py-1 text-[10.5px] outline-none ${
                  isDark ? 'border-[#30363d] bg-[#0d1117] text-[#e6edf3]' : 'border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328]'
                }`}
              />
              <div className="flex flex-wrap gap-1 text-[9.5px] font-semibold">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'CRITICAL', label: 'Critical' },
                  { id: 'WARNING', label: 'Warnings' },
                  { id: 'INFORMATION', label: 'Information' },
                  { id: 'unread', label: `Unread (${counts.activeUnread})` },
                  { id: 'history', label: `History (${counts.history})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFilter(f.id)}
                    className={`rounded-full border px-2 py-0.5 transition ${
                      filter === f.id
                        ? f.id === 'CRITICAL'
                          ? 'border-red-500 bg-red-600 text-white'
                          : f.id === 'WARNING'
                          ? 'border-amber-500 bg-amber-600 text-white'
                          : 'border-teal-500 bg-teal-600 text-white'
                        : isDark
                        ? 'border-[#30363d] bg-[#0d1117] text-[#8b949e]'
                        : 'border-[#d0d7de] bg-white text-[#57606a]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Content */}
          <div className="map-scroll min-h-0 flex-1 space-y-2 p-2.5 text-[11px]">
            {tab === 'alerts' && (
              <>
                {filteredAlerts.length === 0 ? (
                  <div className={`rounded-lg border border-dashed p-4 text-center ${subCls} ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}`}>
                    No announcements match this filter.
                    {alerts.length === 0 && (
                      <>
                        <br />
                        Open <strong>Sim Authority</strong> to seed the 3 demo announcements.
                      </>
                    )}
                  </div>
                ) : (
                  filteredAlerts.map((a) => {
                    const sev = SEVERITY_STYLES[a.severity] || SEVERITY_STYLES.INFORMATION;
                    const cat = normalizeCategory(a.severity);
                    const isRead = Boolean(readIds[`${a.id}:r${a.revision}`]);
                    const isAck = Boolean(ackIds[`${a.id}:r${a.revision}`]);
                    const isActive = a.effective_status === 'active';
                    return (
                      <div
                        key={a.id}
                        className={`rounded-lg border p-2.5 transition ${
                          isActive && cat === 'CRITICAL'
                            ? isDark
                              ? 'border-red-500/60 bg-red-950/25'
                              : 'border-red-400 bg-red-50/70'
                            : isDark
                            ? 'border-[#30363d] bg-[#0d1117]/70'
                            : 'border-[#d0d7de] bg-[#f6f8fa]'
                        } ${!isActive ? 'opacity-75' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1">
                            <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-bold ${sev.badge}`}>
                              <span className={`h-1.5 w-1.5 rounded-full ${sev.dot}`} />
                              {sev.label}
                            </span>
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-400">
                              {a.official_label || 'DEMONSTRATION ONLY'}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                                isActive
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : a.effective_status === 'withdrawn'
                                  ? 'bg-slate-500/20 text-slate-400'
                                  : 'bg-red-500/15 text-red-400'
                              }`}
                            >
                              {a.effective_status}
                            </span>
                          </div>
                          {!isRead && isActive && (
                            <span className={`h-2 w-2 shrink-0 rounded-full ${cat === 'CRITICAL' ? 'bg-red-500' : cat === 'WARNING' ? 'bg-amber-400' : 'bg-sky-400'}`} title="Unread" />
                          )}
                        </div>

                        <div className="mt-1.5 font-bold leading-snug">{a.title}</div>
                        <div className={`mt-1 leading-snug ${isDark ? 'text-[#c9d1d9]' : 'text-[#24292f]'}`}>
                          {a.message}
                        </div>

                        <div className={`mt-2 space-y-0.5 border-t pt-1.5 text-[9.5px] ${subCls} ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}`}>
                          <div><strong>Issuer:</strong> {a.issuer_name}</div>
                          <div><strong>Area:</strong> {a.area} ({a.scope}) · <strong>Rev:</strong> {a.revision}</div>
                          <div><strong>Issued:</strong> {fmtTime(a.issued_at)} · <strong>Expires:</strong> {fmtTime(a.expires_at)}</div>
                          <div>
                            <strong>Ref:</strong> {a.official_ref} ·{' '}
                            <span className={a.verified ? 'text-emerald-400' : 'text-red-400'}>
                              {a.verified ? 'HMAC verified' : 'Unverified'}
                            </span>
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {Number.isFinite(a.lat) && Number.isFinite(a.lng) && (
                            <button
                              type="button"
                              onClick={() => locateAlert(a)}
                              className="rounded border border-teal-500/50 bg-teal-500/15 px-2 py-1 text-[10px] font-semibold text-teal-400 hover:bg-teal-500/25"
                            >
                              Locate on Map
                            </button>
                          )}
                          {isActive && cat === 'CRITICAL' && !isAck && (
                            <button
                              type="button"
                              onClick={() => acknowledgeAlert(a.id, a.revision)}
                              className="rounded border border-red-500/60 bg-red-500/15 px-2 py-1 text-[10px] font-semibold text-red-400 hover:bg-red-500/25"
                            >
                              Acknowledge
                            </button>
                          )}
                          {isActive && !isRead && (
                            <button
                              type="button"
                              onClick={() => markRead(a.id, a.revision)}
                              className={`rounded border px-2 py-1 text-[10px] font-medium ${isDark ? 'border-[#30363d] text-[#c9d1d9]' : 'border-[#d0d7de] text-[#24292f]'}`}
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}

            {tab === 'prefs' && (
              <div className="space-y-2.5">
                <div className={`rounded-lg border p-2 space-y-1.5 ${isDark ? 'border-[#30363d] bg-[#0d1117]/60' : 'border-[#d0d7de] bg-[#f6f8fa]'}`}>
                  <div className="text-[10px] font-bold uppercase tracking-wide">
                    Alert Categories
                  </div>
                  <label className="flex cursor-pointer items-center justify-between text-[10.5px]">
                    <span><strong className="text-red-400">Critical Alerts</strong> (immediate action)</span>
                    <input
                      type="checkbox"
                      checked={prefs.receiveCritical}
                      onChange={(e) => updatePrefs({ receiveCritical: e.target.checked })}
                      className="accent-red-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between text-[10.5px]">
                    <span><strong className="text-amber-400">Warnings</strong> (precautionary action)</span>
                    <input
                      type="checkbox"
                      checked={prefs.receiveWarnings}
                      onChange={(e) => updatePrefs({ receiveWarnings: e.target.checked })}
                      className="accent-amber-500"
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between text-[10.5px]">
                    <span><strong className="text-sky-400">Information</strong> (general updates)</span>
                    <input
                      type="checkbox"
                      checked={prefs.receiveInfo}
                      onChange={(e) => updatePrefs({ receiveInfo: e.target.checked })}
                      className="accent-sky-500"
                    />
                  </label>
                </div>

                <div className={`rounded-lg border p-2 ${isDark ? 'border-[#30363d] bg-[#0d1117]/60' : 'border-[#d0d7de] bg-[#f6f8fa]'}`}>
                  <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide">
                    Monitored Areas (no continuous GPS required)
                  </div>
                  <div className="space-y-1">
                    {MONITOR_AREAS.map((area) => (
                      <label key={area} className="flex cursor-pointer items-center justify-between text-[10.5px]">
                        <span>{area}</span>
                        <input
                          type="checkbox"
                          checked={prefs.areas.includes(area)}
                          onChange={() => toggleArea(area)}
                          className="accent-teal-600"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between text-[10.5px]">
                  <span>Enable Web Push (Critical &amp; Warnings only)</span>
                  <input
                    type="checkbox"
                    checked={prefs.pushEnabled}
                    onChange={(e) => updatePrefs({ pushEnabled: e.target.checked })}
                    className="accent-teal-600"
                  />
                </label>

                <button
                  type="button"
                  onClick={requestPush}
                  className="w-full rounded-md border border-teal-500/50 bg-teal-500/15 py-1.5 text-[10.5px] font-semibold text-teal-400 hover:bg-teal-500/25"
                >
                  {pushPerm === 'granted' ? 'Browser Push Permission: Granted' : 'Request Browser Push Permission'}
                </button>
                <div className={`text-[9.5px] leading-snug ${subCls}`}>
                  Permissions respect your browser/device settings and are never overridden silently.
                  Offline phones cannot receive internet push; an SMS / cell-broadcast channel slot is
                  reserved for future authorised integration.
                </div>
              </div>
            )}

            {tab === 'demo' && (
              <div className="space-y-2">
                <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-[10px] text-amber-300">
                  <strong>DEMONSTRATION ONLY:</strong> Simulates authorised disaster-management
                  announcements for the college presentation. Not connected to live government systems.
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSeedAllThree}
                  className="w-full rounded-md bg-teal-600 py-2 text-[11px] font-bold text-white hover:bg-teal-700 disabled:opacity-60"
                >
                  Seed All 3 Demo Announcements (Critical · Warning · Info)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handlePublishAgaraDemo}
                  className={`w-full rounded-md border py-1.5 text-[10.5px] font-semibold disabled:opacity-60 ${isDark ? 'border-[#30363d] bg-[#1f2630] text-[#c9d1d9]' : 'border-[#d0d7de] bg-white text-[#24292f]'}`}
                >
                  Publish Agara Lake Warning Only
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCorrectAgaraDemo}
                  className="w-full rounded-md border border-amber-500/60 bg-amber-500/15 py-1.5 text-[10.5px] font-semibold text-amber-400 hover:bg-amber-500/25 disabled:opacity-60"
                >
                  Correct Agara Lake Warning (Escalate to CRITICAL)
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleWithdrawAgaraDemo}
                  className={`w-full rounded-md border py-1.5 text-[10.5px] font-semibold disabled:opacity-60 ${isDark ? 'border-[#30363d] bg-[#1f2630] text-[#c9d1d9]' : 'border-[#d0d7de] bg-white text-[#24292f]'}`}
                >
                  Withdraw Agara Lake Warning
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
