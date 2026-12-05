import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { cleanZoneName, useEvac } from '../App';

function CountUp({ value, decimals = 0, suffix = '' }) {
  const mv = useMotionValue(0);
  const rounded = useTransform(mv, (v) => (decimals > 0 ? v.toFixed(decimals) : Math.round(v)) + suffix);
  useEffect(() => {
    const c = animate(mv, Number(value) || 0, { duration: 0.45, ease: [0.22, 1, 0.36, 1] });
    return () => c.stop();
  }, [value, mv]);
  return <motion.span>{rounded}</motion.span>;
}

export default function TelemetryPanel({ isMobileSheet = false }) {
  const { state, dispatch, replayConvoy } = useEvac();
  const [legendOpen, setLegendOpen] = useState(() => !localStorage.getItem('evac_legend_seen'));
  const isDark = state.theme === 'dark';
  const isCommand = state.uiMode === 'command';
  const plan = state.plan;
  const totalReports = Object.values(state.reports || {}).reduce((a, b) => a + b, 0);

  useEffect(() => {
    try {
      localStorage.setItem('evac_legend_seen', '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const cardCls = isDark
    ? 'border-slate-700/80 bg-slate-900/95 text-slate-100'
    : 'border-slate-200 bg-white/98 text-slate-900';
  const subCls = isDark ? 'text-slate-400' : 'text-slate-500';
  const innerCls = isDark ? 'border-slate-700/70 bg-slate-800/70' : 'border-slate-200 bg-slate-50';

  const zoneByName = useMemo(() => {
    const m = {};
    for (const z of state.zones) m[z.name] = z;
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

  // Live Road-Flood Alert Banner sorted by urgency (< 10 min for soon)
  const floodAlerts = useMemo(() => {
    if (!plan?.flood_times) return [];
    const list = [];
    for (const [zone, eta] of Object.entries(plan.flood_times)) {
      const rem = eta - state.time;
      if (rem <= 0) {
        list.push({ zone, status: 'closed', rem: 0 });
      } else if (rem < 10) {
        list.push({ zone, status: 'soon', rem });
      }
    }
    return list.sort((a, b) => a.rem - b.rem);
  }, [plan, state.time]);

  // Live alert card for the user's current position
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
    : `pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border shadow-[0_8px_28px_rgba(0,0,0,0.18)] backdrop-blur-md ${cardCls}`;

  return (
    <aside className={wrapperCls}>
      {!isMobileSheet && (
        <div
          className={`flex shrink-0 items-center justify-between border-b px-4 py-2.5 ${
            isDark ? 'border-slate-800' : 'border-slate-100'
          }`}
        >
          <span className="text-xs font-bold tracking-wide uppercase">
            {isCommand ? 'Command Telemetry' : 'Route & Flood Alerts'}
          </span>
          {state.execTimeUs !== null && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
              <CountUp value={state.execTimeUs} suffix=" µs" />
            </span>
          )}
        </div>
      )}

      <div className={`${isMobileSheet ? 'space-y-2.5 px-0.5 pb-2' : 'map-scroll min-h-0 flex-1 space-y-2.5 p-3.5'}`}>
        {/* Collapsible "What do colors mean?" Legend Card */}
        <div className={`rounded-xl border ${innerCls}`}>
          <button
            type="button"
            onClick={() => setLegendOpen((o) => !o)}
            className="flex min-h-[40px] w-full items-center justify-between px-3 text-left text-xs font-bold"
          >
            <span>What do colors mean?</span>
            <span className="text-[11px] text-slate-400">{legendOpen ? 'Hide ▲' : 'Show ▼'}</span>
          </button>
          {legendOpen && (
            <div className="space-y-1.5 border-t border-slate-700/60 px-3 py-2.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-0.5 w-5 bg-[#10b981]" />
                  <strong>Safe</strong> — Clear road
                </span>
                <span className="text-emerald-300">Safe to drive</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-0.5 w-5 border-t-2 border-dashed border-[#f59e0b]" />
                  <strong>Floods soon</strong> — &lt;10 min
                </span>
                <span className="text-amber-300">Leave within X min</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-1 w-5 bg-[#ef4444]" />
                  <strong>Closed</strong> — Flooded (✕)
                </span>
                <span className="text-red-300">Avoid</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-1 w-5 bg-[#22d3ee]" />
                  <strong>Your route</strong> — Safest path
                </span>
                <span className="text-cyan-300">Follow this route</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-1 w-5 bg-[#FFD400]" />
                  <strong>Weak link</strong> — Single exit
                </span>
                <span className="text-yellow-300">Caution</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#c084fc]" />
                  <strong>Airlift</strong> — Area isolated
                </span>
                <span className="text-purple-300">Await rescue</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2">
                  <span className="h-0.5 w-5 border-t-2 border-dashed border-[#94a3b8]" />
                  <strong>Shortest avoided</strong>
                </span>
                <span className="text-slate-400">Avoid</span>
              </div>
            </div>
          )}
        </div>

        {!plan && (
          <div className={`rounded-xl border border-dashed p-4 text-center text-xs leading-relaxed ${innerCls} ${subCls}`}>
            Drag the <strong>Simulated GPS</strong> marker (or use <strong>Live GPS</strong>) and tap{' '}
            <strong>Evacuate me</strong>.
          </div>
        )}

        {/* User Position Live Alert Card */}
        {plan && userAirlift && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-red-500/60 bg-red-600/20 p-3 text-red-100"
          >
            <div className="text-xs font-bold">
              🚨 Your area is cut off, AIRLIFT REQUESTED
            </div>
            <div className="mt-1 text-[11px] text-red-200/90">
              Location: {cleanZoneName(state.fromZone)}. Stay on high ground and await rescue.
            </div>
          </motion.div>
        )}

        {plan && !userAirlift && userRoute && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-xl border p-3 ${
              userFloodEta !== null && userFloodEta < 15
                ? 'border-amber-500/60 bg-amber-500/15 text-amber-100'
                : 'border-cyan-500/45 bg-cyan-500/10 text-cyan-100'
            }`}
          >
            <div className="text-xs font-bold">
              {userFloodEta !== null ? (
                <>
                  ⚠️ Your road floods in {Math.ceil(userFloodEta)} min.{' '}
                  {userRoute.slack_min !== null
                    ? `Leave within ${Math.max(0, Math.floor(userRoute.slack_min))} min.`
                    : 'Evacuate now.'}
                </>
              ) : userRoute.slack_min !== null ? (
                <>
                  Your road is safe. Leave within {Math.max(0, Math.floor(userRoute.slack_min))} min.
                </>
              ) : (
                <>✓ Your road and evacuation route are currently dry.</>
              )}
            </div>
          </motion.div>
        )}

        {/* Airlift Alerts */}
        {(plan?.airlift || []).map((zone) => (
          <motion.div
            key={zone}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-xl border border-purple-400/50 bg-purple-500/10 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold">
                🚁 {cleanZoneName(zone)} isolated — Airlift priority
              </span>
              <span className="rounded-full bg-[#9333EA] px-2 py-0.5 text-[10px] font-bold text-white">
                AIRLIFT
              </span>
            </div>
          </motion.div>
        ))}

        {/* Live Flood Alerts */}
        {floodAlerts.length > 0 && (
          <div className={`rounded-xl border p-2.5 ${innerCls}`}>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide">
              Live Flood Alerts ({floodAlerts.length})
            </div>
            <div className="space-y-1.5">
              {floodAlerts.slice(0, 6).map((a) => (
                <div key={a.zone} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate">
                    {a.status === 'closed'
                      ? `⛔ ${cleanZoneName(a.zone)} flooded`
                      : `⚠️ ${cleanZoneName(a.zone)} floods in ${Math.ceil(a.rem)} min`}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      a.status === 'closed'
                        ? 'bg-red-500 text-white'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {a.status === 'closed' ? 'Closed' : '<10m'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Safe Route Cards */}
        {(plan?.routes || []).map((r, idx) => {
          const totalM = routeDistanceM(r.path);
          const totalKm = (totalM / 1000).toFixed(2);
          const prog = r.time_min > 0 ? Math.min(1, state.time / r.time_min) : 1;
          const remKm = ((totalM * (1 - prog)) / 1000).toFixed(2);

          const maxN = Math.max(1, r.astar_nodes, r.dijkstra_nodes);
          const aPct = Math.round((r.astar_nodes / maxN) * 100);
          const dPct = Math.round((r.dijkstra_nodes / maxN) * 100);
          const saved =
            r.dijkstra_nodes > 0
              ? Math.max(0, Math.round(((r.dijkstra_nodes - r.astar_nodes) / r.dijkstra_nodes) * 100))
              : 0;

          let slackBadge = 'bg-emerald-500/15 text-emerald-300';
          if (r.slack_min !== null) {
            if (r.slack_min < 10) slackBadge = 'bg-red-500/20 text-red-300';
            else if (r.slack_min < 25) slackBadge = 'bg-amber-500/20 text-amber-300';
          }

          return (
            <motion.div
              key={`${r.from}-${idx}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className={`rounded-xl border border-l-4 border-l-cyan-400 p-3 ${innerCls}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-xs font-bold">
                    {cleanZoneName(r.from)} → {cleanZoneName(r.to_shelter)}
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-cyan-400">
                    <CountUp value={r.time_min} decimals={1} suffix=" min" /> · {totalKm} km
                  </div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${slackBadge}`}>
                  {r.slack_min === null ? 'Dry route' : `${Math.round(r.slack_min)}m margin`}
                </span>
              </div>

              {/* Live Distance Remaining Counter + Replay Button */}
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-300">
                <span>
                  Distance remaining: <span className="font-mono">{remKm} km</span>
                </span>
                <button
                  type="button"
                  onClick={replayConvoy}
                  title="Replay convoy animation"
                  className="rounded-md border border-cyan-400/40 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200 transition hover:bg-cyan-500/35"
                >
                  ↻ Replay
                </button>
              </div>

              {r.unsafe_path && (
                <div className="mt-1.5 rounded-lg border border-slate-600/50 bg-slate-800/60 px-2.5 py-1 text-[10px] text-slate-300">
                  Shortest route avoided (floods at +{Math.round(r.unsafe_flood_min)} min)
                </div>
              )}

              {/* Step-by-step road list with distance per step */}
              <ol className={`mt-2.5 space-y-1 border-t pt-2 text-[11px] ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                {r.path.map((step, sIdx) => {
                  const segM = sIdx > 0 ? stepDistanceM(r.path[sIdx - 1], step) : 0;
                  return (
                    <li key={`${step}-${sIdx}`} className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-cyan-500/20 text-[9px] font-bold text-cyan-300">
                          {sIdx + 1}
                        </span>
                        <span className={`truncate ${sIdx === r.path.length - 1 ? 'font-bold text-emerald-400' : ''}`}>
                          {cleanZoneName(step)}
                        </span>
                      </div>
                      {segM > 0 && (
                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                          {segM >= 1000 ? `${(segM / 1000).toFixed(2)} km` : `${segM} m`}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>

              {/* Command Mode: A* vs Dijkstra Telemetry */}
              {isCommand && (
                <div className={`mt-2.5 border-t pt-2 ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className={`w-11 ${subCls}`}>A*</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-700">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${aPct}%` }}
                        className="h-full rounded-full bg-cyan-400"
                      />
                    </div>
                    <span className="w-6 text-right font-mono font-semibold">{r.astar_nodes}</span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[10px]">
                    <span className={`w-11 ${subCls}`}>Dijkstra</span>
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-700">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${dPct}%` }}
                        className="h-full rounded-full bg-slate-500"
                      />
                    </div>
                    <span className="w-6 text-right font-mono font-semibold">{r.dijkstra_nodes}</span>
                  </div>
                  <div className="mt-1 text-right text-[10px] font-semibold text-cyan-400">
                    A* explored {saved}% fewer nodes
                  </div>
                </div>
              )}
            </motion.div>
          );
        })}

        {isCommand && (
          <>
            <div className={`grid grid-cols-4 gap-1.5 rounded-xl border p-2 text-center ${innerCls}`}>
              <div>
                <div className="font-mono text-xs font-bold text-blue-400">{state.floods.length}</div>
                <div className="text-[10px] text-slate-400">Floods</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-cyan-400">{state.evacs.length}</div>
                <div className="text-[10px] text-slate-400">Evac</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-orange-400">{state.bridges.length}</div>
                <div className="text-[10px] text-slate-400">Bridges</div>
              </div>
              <div>
                <div className="font-mono text-xs font-bold text-purple-400">{plan?.airlift?.length || 0}</div>
                <div className="text-[10px] text-slate-400">Airlift</div>
              </div>
            </div>

            {/* Data-Source Channels Panel + Simulated Live Feed Toggle */}
            <div className={`rounded-xl border p-2.5 ${innerCls}`}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide">
                  Data Channels
                </span>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'TOGGLE_LIVE_FEED' })}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold transition ${
                    state.liveFeed
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-700 text-slate-300'
                  }`}
                >
                  {state.liveFeed ? '● Live Feed ON' : 'Live Feed OFF'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                <div className="flex justify-between rounded-lg bg-slate-900/60 px-2 py-1">
                  <span className="text-slate-400">Forecast</span>
                  <span className="font-semibold text-blue-300">
                    {state.activePreset ? state.activePreset : 'Ready'}
                  </span>
                </div>
                <div className="flex justify-between rounded-lg bg-slate-900/60 px-2 py-1">
                  <span className="text-slate-400">Sensors</span>
                  <span className="font-mono font-semibold text-emerald-300">
                    {state.sensorHits}
                  </span>
                </div>
                <div className="flex justify-between rounded-lg bg-slate-900/60 px-2 py-1">
                  <span className="text-slate-400">Citizen</span>
                  <span className="font-mono font-semibold text-amber-300">{totalReports}</span>
                </div>
                <div className="flex justify-between rounded-lg bg-slate-900/60 px-2 py-1">
                  <span className="text-slate-400">Manual</span>
                  <span className="font-mono font-semibold text-cyan-300">
                    {state.floods.length}
                  </span>
                </div>
              </div>
              {state.feedEvents.length > 0 && (
                <div className="mt-2 space-y-1 border-t border-slate-700/70 pt-1.5 text-[10px] text-slate-300">
                  {state.feedEvents.slice(0, 3).map((ev) => (
                    <div key={ev.id} className="flex justify-between gap-2 truncate">
                      <span className="truncate">• {ev.text}</span>
                      <span className="shrink-0 font-mono text-slate-500">{ev.time}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Bottom Legend */}
      <div
        className={`flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t px-3.5 py-2 text-[10px] ${
          isDark ? 'border-slate-800 bg-slate-900/80' : 'border-slate-100 bg-slate-50/90'
        }`}
      >
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 bg-[#10b981]" /> Safe
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 border-t-2 border-dashed border-[#f59e0b]" /> Floods soon &lt;10m
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1 w-3 bg-[#ef4444]" /> Closed
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1 w-3 bg-[#22d3ee]" /> Your route
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-1 w-3 bg-[#FFD400]" /> Weak link
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-[#c084fc]" /> Airlift
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-0.5 w-3 border-t-2 border-dashed border-[#94a3b8]" /> Shortest avoided
        </span>
      </div>
    </aside>
  );
}
