import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAlerts } from '../api';
import { useEvac } from '../App';

const SEV_RANK = { CRITICAL: 0, WARNING: 1, ADVISORY: 1, INFORMATION: 2 };

function normCategory(sev) {
  if (sev === 'CRITICAL') return 'CRITICAL';
  if (sev === 'WARNING' || sev === 'ADVISORY') return 'WARNING';
  return 'INFORMATION';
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

export default function EvacueeAlertsPanel() {
  const { state, addToast } = useEvac();
  const isDark = state.theme === 'dark';
  const [alerts, setAlerts] = useState([]);
  const [expandedId, setExpandedId] = useState(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchAlerts();
      setAlerts(res.alerts || []);
    } catch {
      // keep last known alerts on transient failure
    }
  }, []);

  useEffect(() => {
    const t0 = setTimeout(refresh, 0);
    const id = setInterval(refresh, 15000);
    const onRefresh = () => refresh();
    window.addEventListener('evac-alerts-refresh', onRefresh);
    let ch = null;
    try {
      ch = new BroadcastChannel('evac-alerts-sync');
      ch.onmessage = () => refresh();
    } catch {
      // ignore if unavailable
    }
    return () => {
      clearTimeout(t0);
      clearInterval(id);
      window.removeEventListener('evac-alerts-refresh', onRefresh);
      if (ch) ch.close();
    };
  }, [refresh]);

  // Only show active, non-expired, non-withdrawn announcements sorted by severity
  const activeAlerts = useMemo(() => {
    return alerts
      .filter((a) => a.effective_status === 'active')
      .sort((a, b) => {
        const ra = SEV_RANK[a.severity] ?? 2;
        const rb = SEV_RANK[b.severity] ?? 2;
        if (ra !== rb) return ra - rb;
        return new Date(b.issued_at || 0).getTime() - new Date(a.issued_at || 0).getTime();
      });
  }, [alerts]);

  const subCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';
  const baseCardCls = isDark
    ? 'border-[#30363d] bg-[#0d1117]/65 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328]';

  if (activeAlerts.length === 0) {
    return (
      <div className={`rounded-xl border p-4 text-center text-xs ${baseCardCls} ${subCls}`}>
        No active emergency alerts.
      </div>
    );
  }

  const handleLocate = (a) => {
    if (Number.isFinite(a.lat) && Number.isFinite(a.lng)) {
      window.dispatchEvent(
        new CustomEvent('evac-locate-node', {
          detail: { lat: a.lat, lng: a.lng, label: a.area, kind: 'dest' },
        })
      );
      addToast(`Centered map on ${a.area}`, 'info');
    } else {
      addToast(`No specific coordinates attached to ${a.area}`, 'warn');
    }
  };

  return (
    <div className="space-y-2">
      {activeAlerts.map((a) => {
        const cat = normCategory(a.severity);
        const isOpen = expandedId === a.id;
        const cardStyle =
          cat === 'CRITICAL'
            ? isDark
              ? 'border-red-500/65 bg-red-950/30 text-[#e6edf3]'
              : 'border-red-400 bg-red-50 text-[#1f2328]'
            : cat === 'WARNING'
            ? isDark
              ? 'border-amber-500/50 bg-amber-950/20 text-[#e6edf3]'
              : 'border-amber-400 bg-amber-50 text-[#1f2328]'
            : baseCardCls;
        const badgeStyle =
          cat === 'CRITICAL'
            ? 'bg-red-600 text-white'
            : cat === 'WARNING'
            ? 'bg-amber-600 text-white'
            : isDark
            ? 'bg-sky-500/20 text-sky-300'
            : 'bg-sky-100 text-sky-800';

        return (
          <div key={a.id} className={`rounded-xl border p-2.5 text-[11px] ${cardStyle}`}>
            <div className="flex items-center justify-between gap-2">
              <span className={`rounded px-1.5 py-0.5 text-[9px] font-extrabold tracking-wider uppercase ${badgeStyle}`}>
                {cat}
              </span>
              <span className={`truncate text-[9.5px] ${subCls}`}>{a.area}</span>
            </div>

            <div className="mt-1.5 font-bold leading-snug">{a.title}</div>

            <div className={`mt-1 space-y-0.5 text-[9.5px] ${subCls}`}>
              <div><strong>Authority:</strong> {a.issuer_name}</div>
              <div>
                <strong>Issued:</strong> {fmtTime(a.issued_at)} · <strong>Expires:</strong> {fmtTime(a.expires_at)}
              </div>
            </div>

            {isOpen && (
              <div className={`mt-2 space-y-1 border-t pt-1.5 text-[10.5px] leading-snug ${isDark ? 'border-white/10' : 'border-black/10'}`}>
                <div>{a.message}</div>
                <div className={`text-[9.5px] ${subCls}`}>
                  Source: {a.official_label || 'DEMONSTRATION ONLY'} · Ref: {a.official_ref} ·{' '}
                  {a.verified ? 'Verified' : 'Unverified'}
                </div>
              </div>
            )}

            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setExpandedId(isOpen ? null : a.id)}
                className={`rounded border px-2 py-1 text-[10px] font-semibold transition ${
                  isDark
                    ? 'border-[#30363d] bg-[#161b22] text-[#e6edf3] hover:bg-[#1f2630]'
                    : 'border-[#d0d7de] bg-white text-[#1f2328] hover:bg-[#f3f4f6]'
                }`}
              >
                {isOpen ? 'Hide Details' : 'View Details'}
              </button>
              {Number.isFinite(a.lat) && Number.isFinite(a.lng) && (
                <button
                  type="button"
                  onClick={() => handleLocate(a)}
                  className="rounded border border-teal-500/50 bg-teal-500/15 px-2 py-1 text-[10px] font-semibold text-teal-400 hover:bg-teal-500/25"
                >
                  Locate on Map
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
