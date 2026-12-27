import { useEffect, useState } from 'react';
import { fetchBridgeInfrastructure } from '../api';
import { cleanZoneName, useEvac } from '../App';

const STAGE_META = [
  { id: 1, title: 'The Incident', short: 'Origin' },
  { id: 2, title: 'Flood Detection', short: 'Sources' },
  { id: 3, title: 'Ordinary Shortest Path', short: 'Shortest' },
  { id: 4, title: 'Risk Analysis', short: 'Risk' },
  { id: 5, title: 'Recommended Evacuation Route', short: 'Safe A*' },
  { id: 6, title: 'Shelter & Evacuation Metrics', short: 'Metrics' },
  { id: 7, title: 'Future Scenario (+10 min)', short: '+10 min' },
  { id: 8, title: 'DSA Evidence', short: 'DSA' },
];

const AUTO_STAGE_MS = 9000; // 8 * 9s = 72s complete guided walkthrough

export default function GuidedDemoPanel() {
  const {
    state,
    dispatch,
    layoutMode,
    demoSetStage,
    demoToggleAuto,
    demoTogglePause,
    demoReplay,
    exitGuidedDemo,
    addToast,
  } = useEvac();

  const [infraLoading, setInfraLoading] = useState(false);
  const [infraResult, setInfraResult] = useState(null);

  const runInfraAnalysis = async () => {
    setInfraLoading(true);
    try {
      const data = await fetchBridgeInfrastructure();
      const top = data.critical_links?.[0] || null;
      setInfraResult(top);
      if (top) {
        dispatch({
          type: 'SET_BRIDGES',
          bridges: [{ u: top.u, v: top.v, cut_off_count: top.affected_junction_count }],
          execTimeUs: data.exec_time_us,
        });
        addToast(`Highlighted hypothetical critical link (${top.affected_junction_count} junctions affected)`, 'info');
      } else {
        addToast('No disconnecting bridge links found', 'info');
      }
    } catch (err) {
      addToast(`Infrastructure analysis failed: ${err.message}`, 'error');
    } finally {
      setInfraLoading(false);
    }
  };

  const resetInfraHighlight = () => {
    setInfraResult(null);
    dispatch({ type: 'SET_BRIDGES', bridges: [] });
  };

  const demo = state.demo;
  const isDark = state.theme === 'dark';

  // Optional automatic stage playback (stops cleanly at Stage 8; NEVER auto-exits or resets)
  useEffect(() => {
    if (!demo.active || !demo.autoPlay || demo.paused || demo.stage >= 8) return;
    const timer = setTimeout(() => {
      demoSetStage(demo.stage + 1);
    }, AUTO_STAGE_MS);
    return () => clearTimeout(timer);
  }, [demo.active, demo.autoPlay, demo.paused, demo.stage, demoSetStage]);

  if (!demo.active) return null;

  const basePlan = demo.basePlan || state.plan;
  const futurePlan = demo.futurePlan;
  const baseRoute = basePlan?.routes?.[0] || null;
  const futureRoute = futurePlan?.routes?.[0] || null;
  const futureAirlift = Boolean(futurePlan?.airlift?.length);

  const floodCount = Object.keys(basePlan?.flood_times || {}).length;
  const originFloodEta =
    state.fromZone && basePlan?.flood_times?.[state.fromZone] !== undefined
      ? Math.round(basePlan.flood_times[state.fromZone])
      : null;

  const routeChanged =
    Boolean(baseRoute && futureRoute) &&
    ((baseRoute.path || []).join(',') !== (futureRoute.path || []).join(',') ||
      baseRoute.to_shelter !== futureRoute.to_shelter);

  const savedPct =
    baseRoute && baseRoute.dijkstra_nodes > 0
      ? Math.max(
          0,
          Math.round(((baseRoute.dijkstra_nodes - baseRoute.astar_nodes) / baseRoute.dijkstra_nodes) * 100)
        )
      : 0;

  const threatenedOnRoute = (() => {
    if (!basePlan?.flood_times || !baseRoute?.path) return [];
    return baseRoute.path
      .filter((n) => basePlan.flood_times[n] !== undefined && basePlan.flood_times[n] < 35)
      .map((n) => ({ name: cleanZoneName(n), eta: basePlan.flood_times[n] }))
      .sort((a, b) => a.eta - b.eta)
      .slice(0, 3);
  })();

  const shellCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/97 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white/98 text-[#1f2328]';
  const mutedCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';
  const btnCls = isDark
    ? 'border-[#30363d] bg-[#1f2630] text-[#e6edf3] hover:bg-[#30363d]'
    : 'border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328] hover:bg-[#eaeef2]';

  const stage = demo.stage;
  const meta = STAGE_META[stage - 1] || STAGE_META[0];
  const isPhone = layoutMode === 'phone';

  const renderBody = () => {
    switch (stage) {
      case 1:
        return (
          <p className="text-xs leading-relaxed">
            Evacuation origin is set to <strong>{cleanZoneName(state.fromZone)}</strong> inside the
            real Bengaluru OpenStreetMap network (<strong>{state.zones.length}</strong> junctions,{' '}
            <strong>{state.roads.length}</strong> roads). The teal <strong>START</strong> ring
            marks the exact vehicle departure node.
          </p>
        );
      case 2:
        return (
          <div className="space-y-1.5 text-xs leading-relaxed">
            <p>
              Two flood sources are active:{' '}
              <strong>{state.floods.map(cleanZoneName).join(' & ')}</strong>. Multi-source Dijkstra
              computes elevation-aware flood arrival times across{' '}
              <strong>{floodCount}</strong> reachable junctions.
            </p>
            {originFloodEta !== null && (
              <div className={`text-[11px] font-semibold ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>
                Predicted flood arrival at origin: +{originFloodEta} min
              </div>
            )}
          </div>
        );
      case 3:
        return (
          <p className="text-xs leading-relaxed">
            {baseRoute?.unsafe_path ? (
              <>
                The dashed grey line shows the <strong>ordinary shortest path</strong> (plain
                Dijkstra ignoring flood risk). It enters flooded roads at{' '}
                <strong>+{Math.round(baseRoute.unsafe_flood_min)} min</strong> — shortest distance
                alone is not safe.
              </>
            ) : (
              <>
                At T=0, the ordinary shortest path and safe path coincide because floodwater has not
                yet intersected this corridor.
              </>
            )}
          </p>
        );
      case 4:
        return (
          <div className="space-y-1.5 text-xs leading-relaxed">
            <p>
              The engine rejects any road segment where <code>arrival_time ≥ flood_time[v]</code>.
              Amber circular markers identify the nearest threatened junctions with actual predicted
              arrival times.
            </p>
            {threatenedOnRoute.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10.5px]">
                {threatenedOnRoute.map((j) => (
                  <span
                    key={j.name}
                    className={`rounded px-2 py-0.5 font-medium ${
                      isDark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {j.name}: +{Math.round(j.eta)}m
                  </span>
                ))}
              </div>
            )}
          </div>
        );
      case 5:
        return (
          <p className="text-xs leading-relaxed">
            Predictive <strong>A*</strong> selects the bright <strong>teal route</strong> avoiding
            flooded segments, using numbered checkpoints and directional chevrons. The evacuation
            vehicle follows the exact returned road geometry from origin to shelter.
          </p>
        );
      case 6:
        return baseRoute ? (
          <div className="grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-4">
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Safe Shelter</div>
              <div className="truncate font-bold text-emerald-500">
                {cleanZoneName(baseRoute.to_shelter)}
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Travel Time</div>
              <div className="font-mono font-bold text-teal-500">
                {baseRoute.time_min.toFixed(1)} min
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Flood ETA (Origin)</div>
              <div className="font-mono font-bold text-amber-500">
                {originFloodEta !== null ? `+${originFloodEta} min` : 'Dry'}
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Min Safety Margin</div>
              <div className="font-mono font-bold text-emerald-500">
                {baseRoute.slack_min !== null ? `${Math.max(0, baseRoute.slack_min).toFixed(1)} min` : 'Dry'}
              </div>
            </div>
          </div>
        ) : (
          <p className="text-xs text-red-400">No safe ground route exists — AIRLIFT REQUIRED.</p>
        );
      case 7:
        return (
          <div className="space-y-1 text-xs leading-relaxed">
            <p>
              Re-running the actual <strong>C11 engine at T=+10 min</strong>:
            </p>
            {futureAirlift ? (
              <p className="font-semibold text-red-500">
                No safe ground route exists at +10 min — origin shifts to AIRLIFT REQUIRED.
              </p>
            ) : routeChanged ? (
              <p className="font-semibold text-amber-500">
                Alternative route recommended: path changed to{' '}
                {cleanZoneName(futureRoute.to_shelter)} ({futureRoute.time_min.toFixed(1)} min,
                margin {futureRoute.slack_min?.toFixed(1) ?? 'N/A'} min).
              </p>
            ) : futureRoute ? (
              <p className="font-semibold text-emerald-500">
                Original route remains safe at +10 min ({futureRoute.time_min.toFixed(1)} min,
                margin {futureRoute.slack_min?.toFixed(1) ?? 'N/A'} min vs{' '}
                {baseRoute?.slack_min?.toFixed(1) ?? 'N/A'} min at T=0).
              </p>
            ) : (
              <p className={mutedCls}>Loading +10 min C engine comparison…</p>
            )}
          </div>
        );
      case 8:
      default:
        return (
          <div className="grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-4">
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>A* Nodes Visited</div>
              <div className="font-mono font-bold text-teal-500">
                {baseRoute ? baseRoute.astar_nodes : '—'}
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Dijkstra Nodes</div>
              <div className="font-mono font-bold">
                {baseRoute ? baseRoute.dijkstra_nodes : '—'}
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Search Reduction</div>
              <div className="font-mono font-bold text-emerald-500">
                {baseRoute ? `${savedPct}% fewer` : '—'}
              </div>
            </div>
            <div className={`rounded-md border px-2 py-1 ${btnCls}`}>
              <div className={`text-[9.5px] ${mutedCls}`}>Critical Bridges</div>
              <div className="font-mono font-bold text-amber-500">
                {state.bridges.length} (≥1 zone)
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <div
      className={`fixed z-[510] border shadow-xl backdrop-blur-md ${shellCls} ${
        isPhone
          ? 'inset-x-2 top-[56px] rounded-xl p-2.5'
          : 'bottom-[68px] left-[384px] right-[92px] mx-auto max-w-2xl rounded-xl p-3'
      }`}
    >
      {/* Header: Stage indicator + Progress bar + Exit */}
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-amber-500 uppercase">
            Guided Demo
          </span>
          <span className="truncate text-xs font-bold">
            {stage} of 8 — {meta.title}
          </span>
        </div>
        <button
          type="button"
          onClick={exitGuidedDemo}
          title="Exit Guided Demo and return to normal map mode"
          className={`shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-semibold transition ${btnCls}`}
        >
          Exit Demo
        </button>
      </div>

      {/* Stage progress bar */}
      <div className={`mb-2 h-1 w-full overflow-hidden rounded-full ${isDark ? 'bg-[#30363d]' : 'bg-[#d0d7de]'}`}>
        <div
          style={{ width: `${(stage / 8) * 100}%` }}
          className="h-full rounded-full bg-teal-500 transition-[width] duration-300"
        />
      </div>

      {/* Stage explanation content */}
      <div className="mb-2.5">{renderBody()}</div>

      {/* Optional Critical Infrastructure Analysis (hypothetical graph connectivity) */}
      <div className="mb-2 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={infraLoading}
            onClick={runInfraAnalysis}
            className={`min-h-[28px] rounded-md border px-2.5 text-[10.5px] font-semibold transition disabled:opacity-50 ${btnCls}`}
          >
            {infraLoading ? 'Analyzing…' : 'Critical Infrastructure Analysis'}
          </button>
          {infraResult && (
            <button
              type="button"
              onClick={resetInfraHighlight}
              className={`min-h-[28px] rounded-md border px-2 text-[10.5px] font-semibold transition ${btnCls}`}
            >
              Reset
            </button>
          )}
        </div>
        {infraResult && (
          <div className={`rounded-md border p-2 text-[10.5px] leading-snug ${btnCls}`}>
            <div className="font-bold">Critical road link: {infraResult.label}</div>
            <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-3">
              <span>Affected junctions: <strong>{infraResult.affected_junction_count}</strong></span>
              <span>Hospitals inaccessible: <strong>{infraResult.hospitals_inaccessible}</strong></span>
              <span>Schools inaccessible: <strong>{infraResult.schools_inaccessible}</strong></span>
              <span>Emergency inaccessible: <strong>{infraResult.emergency_inaccessible}</strong></span>
              <span>Helipads inaccessible: <strong>{infraResult.helipads_inaccessible}</strong></span>
              <span>Alt. connectivity: <strong>Unavailable</strong></span>
            </div>
            <div className={`mt-1 text-[9.5px] ${mutedCls}`}>
              Hypothetical graph connectivity analysis (not a physical bridge failure).
            </div>
          </div>
        )}
      </div>

      {/* Controls: Prev / Next / Auto-Play / Pause / Resume / Replay */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={stage <= 1}
            onClick={() => demoSetStage(stage - 1)}
            className={`min-h-[30px] rounded-md border px-2.5 text-[11px] font-semibold transition disabled:opacity-40 ${btnCls}`}
          >
            ← Previous
          </button>
          <button
            type="button"
            disabled={stage >= 8}
            onClick={() => demoSetStage(stage + 1)}
            className="min-h-[30px] rounded-md bg-teal-600 px-3 text-[11px] font-semibold text-white transition hover:bg-teal-700 disabled:opacity-40"
          >
            Next →
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={demoToggleAuto}
            className={`min-h-[30px] rounded-md border px-2 text-[10.5px] font-semibold transition ${
              demo.autoPlay
                ? 'border-teal-500 bg-teal-500/20 text-teal-400'
                : btnCls
            }`}
          >
            {demo.autoPlay ? 'Auto: ON' : 'Auto-Play'}
          </button>
          {demo.autoPlay && (
            <button
              type="button"
              onClick={demoTogglePause}
              className={`min-h-[30px] rounded-md border px-2 text-[10.5px] font-semibold transition ${btnCls}`}
            >
              {demo.paused ? 'Resume' : 'Pause'}
            </button>
          )}
          <button
            type="button"
            onClick={demoReplay}
            className={`min-h-[30px] rounded-md border px-2 text-[10.5px] font-semibold transition ${btnCls}`}
          >
            ↻ Replay
          </button>
        </div>
      </div>
    </div>
  );
}
