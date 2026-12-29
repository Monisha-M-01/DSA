import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { cleanZoneName, useEvac } from '../App';
import EmergencyBroadcastPanel from './EmergencyBroadcastPanel';
import EvacueeAlertsPanel from './EvacueeAlertsPanel';
import {
  formatDistanceKm,
  formatSafetyMargin,
  formatTravelTimeMin,
  getAuthoritativeDistanceM,
} from '../routeFormat';

function CountUp({ value, decimals = 0, suffix = '' }) {
  const mv = useMotionValue(0);
  const rounded = useTransform(mv, (v) => (decimals > 0 ? v.toFixed(decimals) : Math.round(v)) + suffix);
  useEffect(() => {
    const c = animate(mv, Number(value) || 0, { duration: 0.45, ease: [0.22, 1, 0.36, 1] });
    return () => c.stop();
  }, [value, mv]);
  return <motion.span>{rounded}</motion.span>;
}

const SECTION_TITLES = {
  overview: 'Operations Overview',
  evacuation: 'Evacuation Decision Panel',
  forecast: 'Flood Forecast',
  alerts: 'Emergency Alerts',
  reports: 'Citizen Road Reports',
};

export default function TelemetryPanel({ isMobileSheet = false }) {
  const { state, dispatch, replayConvoy } = useEvac();
  const [legendOpen, setLegendOpen] = useState(() => !localStorage.getItem('evac_legend_seen'));
  const [panelOpen, setPanelOpen] = useState(true);
  const [convoyProgress, setConvoyProgress] = useState({
    mode: 'preview',
    status: 'idle',
    pct: 0,
    totalMeters: 0,
    travelledMeters: 0,
    remainingMeters: 0,
    elapsedSec: 0,
    durationSec: 24,
    from: '',
    toShelter: '',
    routeKey: '',
  });

  const isDark = state.theme === 'dark';
  const sec = state.activeSection;
  const plan = state.plan;

  useEffect(() => {
    const handler = (e) => setConvoyProgress(e.detail);
    window.addEventListener('evac-convoy-progress', handler);
    return () => window.removeEventListener('evac-convoy-progress', handler);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('evac_legend_seen', '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const totalReports = useMemo(
    () => Object.values(state.reports || {}).reduce((a, b) => a + b, 0),
    [state.reports]
  );
  const blockedList = useMemo(() => Object.entries(state.blockedEdges || {}), [state.blockedEdges]);
  const reportList = useMemo(() => Object.entries(state.reports || {}), [state.reports]);

  const cardCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/96 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white/97 text-[#1f2328]';
  const subCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';
  const innerCls = isDark
    ? 'border-[#30363d] bg-[#0d1117]/60'
    : 'border-[#d0d7de] bg-[#f6f8fa]';
  const dividerCls = isDark ? 'border-[#30363d]' : 'border-[#d0d7de]';

  const zoneByName = useMemo(() => {
    const m = {};
    for (const z of state.zones) m[z.name] = z;
    return m;
  }, [state.zones]);

  const zoneById = useMemo(() => {
    const m = {};
    for (const z of state.zones) m[z.id] = z;
    return m;
  }, [state.zones]);

  const edgeLen = useMemo(() => {
    const m = {};
    for (const e of state.roads) {
      m[`${e.u}-${e.v}`] = e.length_m;
      m[`${e.v}-${e.u}`] = e.length_m;
    }
    return m;
  }, [state.roads]);

  const stepDistanceM = (uName, vName) => {
    const u = zoneByName[uName]?.id;
    const v = zoneByName[vName]?.id;
    if (u === undefined || v === undefined) return 0;
    return Math.round(edgeLen[`${u}-${v}`] || 0);
  };

  const routeDistanceM = (path) => {
    let meters = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      meters += stepDistanceM(path[i], path[i + 1]);
    }
    return meters;
  };

  const timeBucket = Math.floor(state.time);
  const floodAlerts = useMemo(() => {
    if (!plan?.flood_times) return [];
    const list = [];
    for (const [zone, eta] of Object.entries(plan.flood_times)) {
      const rem = eta - timeBucket;
      if (rem <= 0) {
        list.push({ zone, status: 'closed', rem: 0 });
      } else if (rem < 10) {
        list.push({ zone, status: 'soon', rem });
      }
    }
    return list.sort((a, b) => a.rem - b.rem).slice(0, 8);
  }, [plan, timeBucket]);

  const userAirlift = Boolean(state.fromZone && plan?.airlift?.includes(state.fromZone));
  const userRoute = useMemo(() => {
    if (!state.fromZone || !plan?.routes) return null;
    return plan.routes.find((r) => r.from === state.fromZone) || null;
  }, [plan, state.fromZone]);

  const userFloodEta =
    state.fromZone && plan?.flood_times?.[state.fromZone] !== undefined
      ? Math.max(0, plan.flood_times[state.fromZone] - state.time)
      : null;

  const wrapperCls = isMobileSheet
    ? 'flex min-h-0 flex-1 flex-col'
    : `pointer-events-auto flex min-h-0 ${panelOpen ? 'flex-1' : 'flex-none'} flex-col overflow-hidden rounded-lg border shadow-sm backdrop-blur-md ${cardCls}`;

  const renderDataTransparency = () => (
    <div className={`rounded-xl border p-2.5 ${innerCls}`}>
      <div className={`mb-1.5 text-[10px] font-bold tracking-wider uppercase ${subCls}`}>
        Data Source Transparency
      </div>
      <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
        <div className={`rounded-lg border px-2 py-1 ${innerCls}`}>
          <div className={subCls}>Location</div>
          <div className="font-semibold text-blue-500">
            {state.gpsMode === 'live' ? 'Real browser GPS' : 'Simulated GPS'}
          </div>
        </div>
        <div className={`rounded-lg border px-2 py-1 ${innerCls}`}>
          <div className={subCls}>Routing Engine</div>
          <div className="font-semibold text-emerald-500">
            {plan ? (plan._fromCache ? 'Cached plan' : 'Fresh C11 run') : 'Waiting for run'}
          </div>
        </div>
        <div className={`rounded-lg border px-2 py-1 ${innerCls}`}>
          <div className={subCls}>Road Reports</div>
          <div className="font-semibold text-amber-500">
            {totalReports} citizen-submitted
          </div>
        </div>
        <div className={`rounded-lg border px-2 py-1 ${innerCls}`}>
          <div className={subCls}>Sensor Feed</div>
          <div className="font-semibold text-cyan-500">
            {state.sensorHits} simulated
          </div>
        </div>
      </div>
      <div className={`mt-1.5 text-[10px] leading-snug ${subCls}`}>
        Local engineering simulation on OpenStreetMap Bengaluru geometry — not connected to live
        external emergency authorities, physical flood sensors, or hospital dispatch systems.
      </div>
    </div>
  );

  const hasFlood = state.floods.length > 0 || Boolean(plan?.flood_times && Object.keys(plan.flood_times).length > 0);
  const formatMargin = (slackMin) => formatSafetyMargin(slackMin, hasFlood);

  const classifySafety = (slackMin) => {
    if (!hasFlood) {
      return {
        label: 'DRY CONDITIONS',
        detail: 'No active flood hazard in this scenario.',
        badge: 'bg-emerald-500/15 text-emerald-500',
        border: 'border-l-emerald-500',
        text: 'text-emerald-500',
      };
    }
    if (slackMin === null || slackMin === undefined) {
      return {
        label: 'CLEAR ROUTE',
        detail: 'No active flood intersects this route.',
        badge: 'bg-emerald-500/15 text-emerald-500',
        border: 'border-l-emerald-500',
        text: 'text-emerald-500',
      };
    }
    if (slackMin <= 0) {
      return {
        label: 'UNSAFE',
        detail: 'Zero safety buffer remaining along route.',
        badge: 'bg-red-500/20 text-red-500',
        border: 'border-l-red-500',
        text: 'text-red-500',
      };
    }
    if (slackMin < 1) {
      return {
        label: `CRITICAL MARGIN (${Math.round(slackMin * 60)}s)`,
        detail: 'Positive buffer is under the 1-minute critical threshold — depart immediately.',
        badge: 'bg-red-500/20 text-red-500',
        border: 'border-l-red-500',
        text: 'text-red-500',
      };
    }
    if (slackMin < 5) {
      return {
        label: 'MARGINAL',
        detail: 'Safety buffer is below the 5-minute safe threshold — depart promptly.',
        badge: 'bg-amber-500/20 text-amber-500',
        border: 'border-l-amber-500',
        text: 'text-amber-500',
      };
    }
    return {
      label: 'SAFE',
      detail: 'Safety buffer meets the ≥5-minute model threshold.',
      badge: 'bg-emerald-500/15 text-emerald-500',
      border: 'border-l-teal-500',
      text: 'text-emerald-500',
    };
  };

  const renderRouteCards = (showSteps = true) => {
    const routes = plan?.routes || [];
    const activeIdx = Math.min(state.selectedRouteIdx || 0, Math.max(0, routes.length - 1));
    const activeList = routes.length ? [routes[activeIdx]] : [];

    return (
      <div className="space-y-2">
        {/* Compact Route Selector + Blocked Direct Route Toggle */}
        {routes.length > 0 && (
          <div className={`rounded-lg border p-2 ${innerCls}`}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
              <span className="font-bold tracking-wider uppercase">
                Routes ({routes.length})
              </span>
              <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                <input
                  type="checkbox"
                  checked={Boolean(state.showBlockedDirect)}
                  onChange={() => dispatch({ type: 'TOGGLE_BLOCKED_DIRECT' })}
                  className="accent-red-500"
                />
                <span className={subCls}>Blocked Direct Route</span>
              </label>
            </div>
            <div className="space-y-1">
              {routes.map((rt, rIdx) => {
                const isSel = rIdx === activeIdx;
                const authM = getAuthoritativeDistanceM(rt, routeDistanceM(rt.path));
                return (
                  <button
                    key={`${rt.from}-${rt.label || rIdx}-${rIdx}`}
                    type="button"
                    onClick={() => dispatch({ type: 'SET_SELECTED_ROUTE', idx: rIdx })}
                    className={`flex w-full items-center justify-between rounded border px-2 py-1 text-left text-[10.5px] transition ${
                      isSel
                        ? isDark
                          ? 'border-teal-500 bg-teal-500/15 text-teal-200'
                          : 'border-teal-600 bg-teal-50 text-teal-900'
                        : isDark
                        ? 'border-[#30363d] bg-[#161b22] text-[#c9d1d9] hover:bg-[#1f2630]'
                        : 'border-[#d0d7de] bg-white text-[#24292f] hover:bg-[#f3f4f6]'
                    }`}
                  >
                    <span className="truncate font-semibold">
                      {rt.label || (rIdx === 0 ? 'Safest' : 'Alternate')} → {cleanZoneName(rt.to_shelter)}
                    </span>
                    <span className="ml-2 shrink-0 font-mono text-[10px]">
                      {formatDistanceKm(authM)} · {formatTravelTimeMin(rt.time_min)} ·{' '}
                      <span className={!hasFlood || rt.slack_min === null || rt.slack_min >= 5 ? 'text-emerald-500' : 'text-amber-500'}>
                        {formatMargin(rt.slack_min)}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {activeList.map((r, idx) => {
      const routeKey = `${r.from}|${r.to_shelter}|${(r.path || []).join(',')}`;
      const isTracked = Boolean(plan) && convoyProgress.routeKey === routeKey;
      const authTotalM = getAuthoritativeDistanceM(r, routeDistanceM(r.path));
      const travelledM = isTracked ? convoyProgress.travelledMeters : 0;
      const remainingM = isTracked ? convoyProgress.remainingMeters : authTotalM;
      const pct = isTracked ? convoyProgress.pct : 0;
      const status = isTracked ? convoyProgress.status : 'idle';

      const totalKm = formatDistanceKm(authTotalM);
      const animTotalKm = totalKm;
      const travelledKm = formatDistanceKm(travelledM);
      const remKm = formatDistanceKm(remainingM);

      const floodEtaAtOrigin =
        plan?.flood_times?.[r.from] !== undefined
          ? Math.max(0, plan.flood_times[r.from] - state.time)
          : null;

      const threatenedCount = plan?.flood_times
        ? (r.path || []).filter((n) => {
            const ft = plan.flood_times[n];
            return ft !== undefined && ft - state.time < 30;
          }).length
        : 0;

      const forecastDepMin = Math.round(state.timeOffset + state.time);
      const safety = classifySafety(r.slack_min);
      const marginLabel = formatMargin(r.slack_min);
      const hasAvoidedAlt = Boolean(r.unsafe_path);

      return (
        <motion.div
          key={`${r.from}-${idx}`}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className={`rounded-lg border border-l-4 ${safety.border} p-2.5 ${innerCls}`}
        >
          {state.closureNotice && (
            <div
              className={`mb-2 rounded border px-2 py-1 text-[10px] font-semibold ${
                state.closureNotice.tone === 'red'
                  ? 'border-red-500/50 bg-red-500/15 text-red-500'
                  : state.closureNotice.tone === 'amber'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-500'
                  : 'border-teal-500/40 bg-teal-500/10 text-teal-500'
              }`}
            >
              {state.closureNotice.text}
            </div>
          )}
          {/* Main Recommendation Header (visible without scrolling) */}
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[10.5px] font-medium">
                <span className={subCls}>FROM:</span> <strong>{cleanZoneName(r.from)}</strong>
              </div>
              <div className="truncate text-xs font-bold">
                <span className={`font-medium ${subCls}`}>TO:</span> {cleanZoneName(r.to_shelter)}
              </div>
              <div className={`text-[10px] font-semibold ${
                state.destMode === 'custom' && r.is_shelter === false
                  ? 'text-amber-500'
                  : isDark ? 'text-emerald-300' : 'text-emerald-700'
              }`}>
                {state.destMode === 'custom'
                  ? r.is_shelter === false
                    ? 'SELECTED DESTINATION · ORDINARY DESTINATION — NOT A DESIGNATED SHELTER'
                    : 'SELECTED DESTINATION · DESIGNATED SAFE SHELTER'
                  : 'RECOMMENDED SAFE SHELTER'}
              </div>
            </div>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-bold whitespace-nowrap ${safety.badge}`}>
              {safety.label}
            </span>
          </div>

          {/* Compact 2×3 Decision Metrics Grid */}
          <div className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
            <div className={`rounded border px-2 py-1 ${innerCls}`}>
              <div className={subCls}>Road distance</div>
              <div className="font-mono text-[11px] font-bold">{totalKm}</div>
            </div>
            <div className={`rounded border px-2 py-1 ${innerCls}`} title="Modelled C-engine journey time (separate from visual animation duration)">
              <div className={subCls}>Estimated journey time</div>
              <div className="font-mono text-[11px] font-bold text-teal-500">
                <CountUp value={r.time_min} decimals={1} suffix=" min" />
              </div>
            </div>
            <div className={`rounded border px-2 py-1 ${innerCls}`}>
              <div className={subCls}>Forecast departure</div>
              <div className="font-mono text-[11px] font-bold">T+{forecastDepMin} min</div>
            </div>
            <div className={`rounded border px-2 py-1 ${innerCls}`}>
              <div className={subCls}>Flood ETA at origin</div>
              <div className="font-mono text-[11px] font-bold text-amber-500">
                {floodEtaAtOrigin !== null ? `+${Math.ceil(floodEtaAtOrigin)} min` : 'Dry / none'}
              </div>
            </div>
            <div className={`rounded border px-2 py-1 ${innerCls}`} title={safety.detail}>
              <div className={subCls}>Min safety margin</div>
              <div className={`font-mono text-[11px] font-bold ${safety.text}`}>{marginLabel}</div>
            </div>
            <div className={`rounded border px-2 py-1 ${innerCls}`}>
              <div className={subCls}>Threatened junctions</div>
              <div className="font-mono text-[11px] font-bold">
                {threatenedCount} <span className={`font-sans font-normal ${subCls}`}>(&lt;30m)</span>
              </div>
            </div>
          </div>

          {/* Alternative path availability + Change Destination action */}
          <div className={`mt-1.5 flex items-center justify-between gap-2 text-[10px] ${subCls}`}>
            <span>
              {r.slack_min !== null && r.slack_min < 5 ? (
                <span className="font-semibold text-amber-500">Warning: below 5m safety buffer</span>
              ) : (
                <>
                  Direct shortest:{' '}
                  <strong className={isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'}>
                    {hasAvoidedAlt ? 'Avoided (flooded)' : 'Same as safest'}
                  </strong>
                </>
              )}
            </span>
            <button
              type="button"
              onClick={() => {
                dispatch({ type: 'SET_DEST_MODE', destMode: 'custom' });
                dispatch({ type: 'SET_PICK_MODE', pickMode: 'dest' });
              }}
              className={`shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                isDark
                  ? 'border-[#30363d] bg-[#161b22] text-sky-300 hover:bg-[#1f2630]'
                  : 'border-[#d0d7de] bg-white text-sky-700 hover:bg-[#f3f4f6]'
              }`}
            >
              Change destination
            </button>
          </div>

          {/* Expandable "Why this route?" explanation */}
          <details className={`mt-1.5 rounded border px-2 py-1 text-[10px] leading-snug ${isDark ? 'border-[#30363d] bg-[#161b22]/80 text-[#c9d1d9]' : 'border-[#d0d7de] bg-white text-[#24292f]'}`}>
            <summary className="cursor-pointer select-none font-bold">Why this route?</summary>
            <div className="mt-1">
              {!hasFlood ? (
                <>
                  <strong>DRY CONDITIONS:</strong> No active flood sources are set, so this is the
                  fastest road route to <strong>{cleanZoneName(r.to_shelter)}</strong> under
                  monsoon speed caps (not a flood-avoidance detour).
                </>
              ) : hasAvoidedAlt ? (
                <>
                  Ordinary shortest path was rejected because it intersects floodwater at{' '}
                  <strong>+{Math.round(r.unsafe_flood_min)} min</strong>. Predictive A* selected
                  this detour to reach <strong>{cleanZoneName(r.to_shelter)}</strong> while
                  maintaining a <strong>{marginLabel}</strong> safety buffer.
                </>
              ) : (
                <>
                  No floodwater blocks the shortest road path to{' '}
                  <strong>{cleanZoneName(r.to_shelter)}</strong> under the current forecast;{' '}
                  {r.slack_min !== null
                    ? `minimum safety buffer is ${marginLabel}.`
                    : 'all segments along the path remain dry.'}
                </>
              )}
            </div>
            <div className={`mt-1 text-[9.5px] ${subCls}`}>
              Note: Waiting time, traffic signals, and real-time traffic are not modelled. Travel
              time uses a monsoon speed cap and <code>1 + load/capacity</code> convoy adjustment,
              separate from visual animation playback.
            </div>
          </details>

          {/* Expandable Detailed Route Info (Vehicle Playback + Step-by-Step Roads) */}
          <details className="mt-1.5" open={showSteps}>
            <summary className={`cursor-pointer select-none py-1 text-[10.5px] font-semibold ${isDark ? 'text-teal-300' : 'text-teal-700'}`}>
              Detailed route &amp; vehicle playback ({r.path.length} junctions)
            </summary>

            {/* Strictly Separated Playback Modes: Route Preview (24s) vs Simulated Journey (1x real-time) */}
            <div className="mt-1 rounded border border-teal-500/30 bg-teal-500/10 px-2 py-2 text-[10.5px]">
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span className="text-[9.5px] font-bold tracking-wider uppercase text-teal-500">
                  {state.gpsMode === 'live'
                    ? 'LIVE GPS TRACKING'
                    : state.convoyMode === 'journey'
                    ? `SIMULATED JOURNEY (${state.convoySpeed}×)`
                    : 'DEMONSTRATION PREVIEW (18s)'}
                </span>
                {state.gpsMode !== 'live' && (
                  <div className={`inline-flex rounded border p-0.5 text-[9px] font-semibold ${isDark ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-white'}`}>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'SET_CONVOY_MODE', mode: 'preview' })}
                      className={`rounded px-1.5 py-0.5 ${state.convoyMode === 'preview' ? 'bg-teal-600 text-white' : subCls}`}
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'SET_CONVOY_MODE', mode: 'journey' })}
                      className={`rounded px-1.5 py-0.5 ${state.convoyMode === 'journey' ? 'bg-sky-600 text-white' : subCls}`}
                    >
                      Journey
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      status === 'arrived'
                        ? 'bg-emerald-500'
                        : status === 'preview_complete'
                        ? 'bg-sky-500'
                        : status === 'moving'
                        ? 'animate-pulse bg-teal-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className={status === 'arrived' ? 'font-bold text-emerald-500' : status === 'preview_complete' ? 'font-bold text-sky-500' : ''}>
                    {status === 'arrived'
                      ? 'ARRIVED'
                      : status === 'preview_complete'
                      ? 'ROUTE PREVIEW COMPLETE'
                      : status === 'paused' || state.convoyPaused
                      ? 'Paused'
                      : status === 'moving'
                      ? state.convoyMode === 'journey'
                        ? 'Simulated journey active'
                        : 'Preview playing'
                      : status === 'tracking'
                      ? 'Tracking real GPS'
                      : 'Ready at origin'}
                  </span>
                  <span className="font-mono text-teal-500">({pct}%)</span>
                </div>
                {state.gpsMode !== 'live' && (
                  <div className="flex items-center gap-1">
                    {status !== 'idle' && status !== 'preview_complete' && status !== 'arrived' && (
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'TOGGLE_CONVOY_PAUSE' })}
                        className="rounded border border-teal-500/40 bg-teal-500/15 px-1.5 py-0.5 text-[9.5px] font-bold transition hover:bg-teal-500/30"
                      >
                        {state.convoyPaused ? 'Resume' : 'Pause'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={replayConvoy}
                      title="Replay from origin (0%)"
                      className="rounded border border-teal-500/40 bg-teal-500/15 px-1.5 py-0.5 text-[9.5px] font-bold transition hover:bg-teal-500/30"
                    >
                      ↻ Replay
                    </button>
                  </div>
                )}
              </div>

              <div className={`mt-1.5 h-1.5 w-full overflow-hidden rounded-full ${isDark ? 'bg-[#0d1117]' : 'bg-slate-200'}`}>
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full rounded-full transition-[width] duration-150 ${
                    status === 'arrived' ? 'bg-emerald-500' : status === 'preview_complete' ? 'bg-sky-500' : 'bg-teal-500'
                  }`}
                />
              </div>

              <div className={`mt-1.5 grid grid-cols-2 gap-1 text-[9.5px] ${subCls}`}>
                <div className="truncate">
                  <span>Current: </span>
                  <strong className={isDark ? 'text-[#e6edf3]' : 'text-[#1f2328]'}>
                    {status === 'arrived' || status === 'preview_complete'
                      ? cleanZoneName(r.to_shelter)
                      : status === 'idle'
                      ? cleanZoneName(r.from)
                      : `${cleanZoneName(r.from)} → ${cleanZoneName(r.to_shelter)}`}
                  </strong>
                </div>
                <div className="truncate text-right">
                  <span>Dest: </span>
                  <strong className="text-emerald-500">{cleanZoneName(r.to_shelter)}</strong>
                </div>
              </div>

              <div className="mt-1 grid grid-cols-3 gap-1 text-[9.5px]">
                <div>
                  <span className={subCls}>Total: </span>
                  <span className="font-mono font-semibold">{animTotalKm}</span>
                </div>
                <div>
                  <span className={subCls}>Done: </span>
                  <span className="font-mono font-semibold text-teal-500">{travelledKm}</span>
                </div>
                <div>
                  <span className={subCls}>Left: </span>
                  <span className="font-mono font-semibold text-amber-500">{remKm}</span>
                </div>
              </div>

              {state.gpsMode !== 'live' && (
                <div className={`mt-1 flex items-center justify-between gap-2 text-[9.5px] font-mono ${subCls}`}>
                  <span>
                    {state.convoyMode === 'journey' ? 'Elapsed' : 'Preview'}:{' '}
                    {Math.floor((convoyProgress.elapsedSec || 0) / 60)}:
                    {String(Math.floor((convoyProgress.elapsedSec || 0) % 60)).padStart(2, '0')} /{' '}
                    {Math.floor((convoyProgress.durationSec || 18) / 60)}:
                    {String(Math.floor((convoyProgress.durationSec || 18) % 60)).padStart(2, '0')}
                  </span>
                  {state.convoyMode === 'journey' ? (
                    <div className="inline-flex items-center gap-0.5">
                      {[1, 2, 4].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => dispatch({ type: 'SET_CONVOY_SPEED', speed: spd })}
                          className={`rounded px-1.5 py-0.5 text-[9px] font-bold transition ${
                            state.convoySpeed === spd
                              ? 'bg-sky-600 text-white'
                              : isDark
                              ? 'bg-[#0d1117] text-[#8b949e] hover:text-[#e6edf3]'
                              : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                          }`}
                        >
                          {spd}×
                        </button>
                      ))}
                    </div>
                  ) : (
                    <span>Predicted trip: {formatTravelTimeMin(r.time_min)}</span>
                  )}
                </div>
              )}
            </div>

            {showSteps && (
              <ol className={`mt-2 space-y-1 border-t pt-1.5 text-[10.5px] ${dividerCls}`}>
                {r.path.map((step, sIdx) => {
                  const segM = sIdx > 0 ? stepDistanceM(r.path[sIdx - 1], step) : 0;
                  return (
                    <li key={`${step}-${sIdx}`} className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-teal-500/20 text-[9px] font-bold text-teal-500">
                          {sIdx + 1}
                        </span>
                        <span className={`truncate ${sIdx === r.path.length - 1 ? 'font-bold text-emerald-500' : ''}`}>
                          {cleanZoneName(step)}
                        </span>
                      </div>
                      {segM > 0 && (
                        <span className={`shrink-0 font-mono text-[9.5px] ${subCls}`}>
                          {segM >= 1000 ? `${(segM / 1000).toFixed(2)} km` : `${segM} m`}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </details>
        </motion.div>
      );
    })}
      </div>
    );
  };

  return (
    <aside className={wrapperCls}>
      {!isMobileSheet && (
        <button
          type="button"
          onClick={() => setPanelOpen((o) => !o)}
          title={panelOpen ? 'Collapse decision panel' : 'Expand decision panel'}
          className={`flex shrink-0 items-center justify-between border-b px-3 py-2 text-left transition ${dividerCls} ${
            isDark ? 'hover:bg-[#1f2630]' : 'hover:bg-[#f3f4f6]'
          }`}
        >
          <span className="text-[11px] font-bold tracking-wide uppercase">{SECTION_TITLES[sec]}</span>
          <span className="flex items-center gap-2">
            {state.execTimeUs !== null && (
              <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${isDark ? 'bg-teal-500/15 text-teal-300' : 'bg-teal-50 text-teal-800'}`}>
                <CountUp value={state.execTimeUs} suffix=" µs" />
              </span>
            )}
            <span className={`text-[10px] ${subCls}`}>{panelOpen ? '▾' : '▸'}</span>
          </span>
        </button>
      )}

      {(isMobileSheet || panelOpen) && (
      <div className={`${isMobileSheet ? 'space-y-2.5 px-0.5 pb-2' : 'map-scroll min-h-0 flex-1 space-y-2.5 p-3'}`}>
        {/* OVERVIEW */}
        {sec === 'overview' && (
          <>
            <div className={`grid grid-cols-4 gap-1.5 rounded-xl border p-2 text-center ${innerCls}`}>
              <div>
                <div className="font-mono text-xs font-bold text-blue-500">{state.floods.length}</div>
                <div className={`text-[9.5px] ${subCls}`}>Floods</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-cyan-500">{plan?.routes?.length || 0}</div>
                <div className={`text-[9.5px] ${subCls}`}>Routes</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-amber-500">{state.bridges.length}</div>
                <div className={`text-[9.5px] ${subCls}`}>Bridges</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-purple-500">{plan?.airlift?.length || 0}</div>
                <div className={`text-[9.5px] ${subCls}`}>Airlift</div>
              </div>
            </div>

            {plan && state.destMode === 'custom' && plan.routes?.length === 0 && (
              <div className="rounded-lg border border-red-500/60 bg-red-500/15 p-3">
                <div className="text-xs font-bold text-red-500">
                  NO SAFE GROUND ROUTE AVAILABLE.
                </div>
                <div className={`mt-1 text-[11px] ${subCls}`}>
                  {plan.custom_message ||
                    `No flood-safe path to ${cleanZoneName(state.destZone)} under the current forecast.`}
                </div>
              </div>
            )}
            {plan && userAirlift && state.destMode !== 'custom' && (
              <div className="rounded-xl border border-red-500/60 bg-red-500/15 p-3 text-xs font-semibold text-red-400">
                Your area ({cleanZoneName(state.fromZone)}) is cut off — AIRLIFT REQUESTED.
              </div>
            )}

            {plan ? renderRouteCards(false) : (
              <div className={`rounded-xl border border-dashed p-3.5 text-center text-xs leading-relaxed ${innerCls} ${subCls}`}>
                Drag the <strong>Simulated GPS</strong> marker (or select <strong>Live GPS</strong>) and tap{' '}
                <strong>Evacuate Me</strong>.
              </div>
            )}

            {renderDataTransparency()}

            {/* Collapsible Color Key */}
            <div className={`rounded-xl border ${innerCls}`}>
              <button
                type="button"
                onClick={() => setLegendOpen((o) => !o)}
                className="flex min-h-[38px] w-full items-center justify-between px-3 text-left text-xs font-bold"
              >
                <span>What do colors mean?</span>
                <span className={`text-[11px] ${subCls}`}>{legendOpen ? 'Hide ▲' : 'Show ▼'}</span>
              </button>
              {legendOpen && (
                <div className={`space-y-1.5 border-t px-3 py-2 text-[11px] ${dividerCls}`}>
                  <div className="flex justify-between"><span className="flex items-center gap-2"><span className="h-0.5 w-4 bg-[#64748b]" />OPEN / NO MODELLED HAZARD</span><span className={subCls}>Clear</span></div>
                  <div className="flex justify-between"><span className="flex items-center gap-2"><span className="h-0.5 w-4 border-t-2 border-dashed border-[#f59e0b]" />Flood expected</span><span className={subCls}>Modelled</span></div>
                  <div className="flex justify-between"><span className="flex items-center gap-2"><span className="h-1 w-4 bg-[#ef4444]" />Flooded / blocked</span><span className={subCls}>Avoid</span></div>
                  <div className="flex justify-between"><span className="flex items-center gap-2"><span className="h-1 w-4 bg-[#22d3ee]" />Recommended route</span><span className={subCls}>Calculated</span></div>
                  <div className="flex justify-between"><span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-[#c084fc]" />Airlift</span><span className={subCls}>Isolated</span></div>
                </div>
              )}
            </div>
          </>
        )}

        {/* EVACUATION DECISION PANEL */}
        {sec === 'evacuation' && (
          <>
            {!plan && (
              <div className={`rounded-xl border border-dashed p-4 text-center text-xs ${innerCls} ${subCls}`}>
                No active evacuation plan. Tap <strong>Evacuate Me</strong> to run predictive A*.
              </div>
            )}
            {plan && state.destMode === 'custom' && plan.routes?.length === 0 && (
              <div className="rounded-lg border border-red-500/60 bg-red-500/15 p-3">
                <div className="text-xs font-bold text-red-500">
                  NO SAFE GROUND ROUTE AVAILABLE.
                </div>
                <div className={`mt-1 text-[11px] ${subCls}`}>
                  {plan.custom_message ||
                    `No flood-safe path to ${cleanZoneName(state.destZone)} under the current forecast.`}
                </div>
              </div>
            )}
            {plan && userAirlift && state.destMode !== 'custom' && (
              <div className="rounded-xl border border-red-500/60 bg-red-500/15 p-3">
                <div className="text-xs font-bold text-red-400">
                  No safe ground route — AIRLIFT REQUESTED
                </div>
                <div className={`mt-1 text-[11px] ${subCls}`}>
                  Origin: {cleanZoneName(state.fromZone)}. Stay on high ground and await rescue.
                </div>
              </div>
            )}
            {plan && !userAirlift && userRoute && userFloodEta !== null && (
              <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-2.5 text-xs">
                <strong>Flood ETA at {cleanZoneName(state.fromZone)}:</strong> +{Math.ceil(userFloodEta)} min
              </div>
            )}
            {plan && renderRouteCards(true)}
            {(plan?.airlift || []).map((z) => (
              <div key={z} className="rounded-xl border border-purple-500/50 bg-purple-500/10 p-2.5 text-xs font-semibold">
                {cleanZoneName(z)} — isolated (AIRLIFT priority)
              </div>
            ))}
          </>
        )}

        {/* FLOOD FORECAST */}
        {sec === 'forecast' && (
          <>
            <div className={`rounded-xl border p-2.5 text-xs ${innerCls}`}>
              <div className="font-bold">Forecast Timeline (Modelled Estimates)</div>
              <div className={`mt-1 text-[11px] leading-snug ${subCls}`}>
                Current baseline offset: <strong>+{state.timeOffset} min</strong>. Relative slider:{' '}
                <strong>+{Math.round(state.time)} min</strong>. Effective forecast:{' '}
                <strong>+{Math.round(state.timeOffset + state.time)} min</strong>.
              </div>
              <details className={`mt-2 border-t pt-1.5 text-[10.5px] leading-snug ${dividerCls} ${subCls}`}>
                <summary className="cursor-pointer select-none font-semibold text-teal-500">
                  How flooding is predicted
                </summary>
                <div className="mt-1 space-y-1">
                  <div>
                    <strong>Algorithm:</strong> Multi-Source Dijkstra (<code>hazard.c</code>) seeded at{' '}
                    <code>t = 0</code> from selected flood-source nodes.
                  </div>
                  <div>
                    <strong>Speed &amp; Slope:</strong> Base speed <code>11.5 m/min</code> (~690 m/hr
                    urban pooling), adjusted by <code>mult = 1 − 4.0 × (Δelev / length_m)</code>,
                    clamped to <code>[0.2, 2.0]</code> (downhill faster, uphill slower).
                  </div>
                  <div>
                    <strong>Presets:</strong> Light / Heavy / Extreme seed <strong>1 / 3 / 6</strong>{' '}
                    lowest-elevation nodes as simulated sources — they do <em>not</em> model actual mm/hr rainfall.
                  </div>
                  <div className="text-[9.5px] opacity-85">
                    All flood arrival times are <strong>MODELLED ESTIMATES</strong>, not live hydrological or rainfall sensor measurements.
                  </div>
                </div>
              </details>
            </div>

            {state.floods.length > 0 && (
              <div className={`rounded-xl border p-2.5 ${innerCls}`}>
                <div className="mb-1 text-[11px] font-bold uppercase tracking-wide">
                  Active Flood Sources ({state.floods.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {state.floods.map((f) => (
                    <span
                      key={f}
                      className="rounded-full bg-red-500/15 px-2 py-0.5 text-[10.5px] font-medium text-red-400"
                    >
                      {cleanZoneName(f)}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {floodAlerts.length > 0 ? (
              <div className={`rounded-xl border p-2.5 ${innerCls}`}>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide">
                  Urgent Road Flood Alerts ({floodAlerts.length})
                </div>
                <div className="space-y-1.5">
                  {floodAlerts.map((a) => (
                    <div key={a.zone} className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate">
                        {a.status === 'closed'
                          ? `${cleanZoneName(a.zone)} flooded`
                          : `${cleanZoneName(a.zone)} floods in ${Math.ceil(a.rem)}m`}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${a.status === 'closed'
                          ? 'bg-red-500 text-white'
                          : 'bg-amber-500/20 text-amber-500'
                          }`}
                      >
                        {a.status === 'closed' ? 'Closed' : '<10m'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className={`rounded-xl border border-dashed p-3 text-center text-xs ${innerCls} ${subCls}`}>
                No zones flooded or at imminent (&lt;10 min) risk at this forecast minute.
              </div>
            )}
          </>
        )}

        {/* ROAD REPORTS */}
        {sec === 'reports' && (
          <>
            <div className={`rounded-xl border p-2.5 text-xs ${innerCls}`}>
              <div className="flex items-center justify-between">
                <span className="font-bold">Citizen-Submitted Reports</span>
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-500">
                  {totalReports}
                </span>
              </div>
              <div className={`mt-1 text-[10.5px] ${subCls}`}>
                Community-reported flooding is NOT an officially verified government road closure.
                Threshold: <strong>6 unique browser IDs</strong> (limitation: browser IDs do not
                prove six different real people). Cleared on Reset.
              </div>
            </div>

            {reportList.length > 0 ? (
              <div className={`rounded-xl border p-2.5 space-y-1.5 ${innerCls}`}>
                {reportList.map(([edgeKey, count]) => {
                  const [u, v] = edgeKey.split('-').map(Number);
                  const isBlocked = state.blockedEdges?.[edgeKey] !== undefined;
                  return (
                    <div key={edgeKey} className="flex items-center justify-between text-xs">
                      <span className="truncate">
                        {cleanZoneName(zoneById[u]?.name || `Node ${u}`)} –{' '}
                        {cleanZoneName(zoneById[v]?.name || `Node ${v}`)}
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${isBlocked ? 'bg-red-500 text-white' : 'bg-amber-500/20 text-amber-500'
                          }`}
                      >
                        {isBlocked ? `COMMUNITY-REPORTED FLOODED (${count})` : `${count}/6`}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className={`rounded-xl border border-dashed p-3 text-center text-xs ${innerCls} ${subCls}`}>
                No citizen flood reports submitted yet.
              </div>
            )}

            {blockedList.length > 0 && (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-2.5 text-xs">
                <strong>{blockedList.length}</strong> road(s) marked{' '}
                <strong>COMMUNITY-REPORTED FLOODED</strong> and temporarily excluded from routing
                (not officially verified).
              </div>
            )}
          </>
        )}

        {/* EMERGENCY ALERTS */}
        {sec === 'alerts' &&
          (state.uiMode === 'command' ? (
            <EmergencyBroadcastPanel />
          ) : (
            <EvacueeAlertsPanel />
          ))}
      </div>
      )}
    </aside>
  );
}
