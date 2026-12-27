import { useMemo } from 'react';
import { cleanZoneName, useEvac } from '../App';
import LocationCombobox from './LocationCombobox';

export default function Toolbar() {
  const {
    state,
    dispatch,
    requestLiveGps,
    switchToSimulatedGps,
    triggerBridges,
    triggerEvacuateMe,
    runExamDemo,
    selectPreset,
    handleReset,
    nextHour,
    addToast,
  } = useEvac();

  const isDark = state.theme === 'dark';
  const isCommand = state.uiMode === 'command';
  const sec = state.activeSection;

  const userAirlift = Boolean(state.fromZone && state.plan?.airlift?.includes(state.fromZone));
  const userRoute =
    state.fromZone && state.plan?.routes
      ? state.plan.routes.find((r) => r.from === state.fromZone) || null
      : null;

  const shellCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/96 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white/97 text-[#1f2328]';
  const rowCls = isDark
    ? 'border-[#30363d] bg-[#0d1117]/65 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328]';
  const mutedCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';
  const btnSecondaryCls = isDark
    ? 'border-[#30363d] bg-[#1f2630] text-[#c9d1d9] hover:bg-[#30363d]'
    : 'border-[#d0d7de] bg-white text-[#24292f] hover:bg-[#f3f4f6]';
  const btnGhostCls = isDark
    ? 'border-transparent text-[#8b949e] hover:bg-[#1f2630] hover:text-[#e6edf3]'
    : 'border-transparent text-[#57606a] hover:bg-[#f3f4f6] hover:text-[#1f2328]';

  const namedOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const z of state.zones) {
      if (!z.lat || !z.lng || z.name.startsWith('node_')) continue;
      const lbl = cleanZoneName(z.name);
      if (!lbl || seen.has(lbl.toLowerCase())) continue;
      seen.add(lbl.toLowerCase());
      list.push({
        id: z.id,
        name: z.name,
        label: lbl,
        searchText: `${lbl} ${z.name}`.toLowerCase(),
        lat: z.lat,
        lng: z.lng,
        is_shelter: Boolean(z.is_shelter),
      });
    }
    return list.sort((a, b) => a.label.localeCompare(b.label));
  }, [state.zones]);

  const showGpsCard = sec === 'overview' || sec === 'evacuation';
  const showForecastControls = sec === 'forecast' || (isCommand && sec === 'overview');
  const showReportControls = sec === 'reports';
  const showNetworkControls = sec === 'network';

  return (
    <div className={`pointer-events-auto rounded-lg border p-2.5 shadow-sm backdrop-blur-md ${shellCls}`}>
      {/* Origin ("FROM") & Destination ("TO") Controls */}
      {showGpsCard && (
        <div className={`mb-2 space-y-2 rounded-md border px-2.5 py-2 ${rowCls}`}>
          {/* Mode Toggle: NEAREST SAFE SHELTER vs CHOOSE DESTINATION */}
          <div className={`grid grid-cols-2 gap-1 rounded border p-0.5 ${isDark ? 'border-[#30363d] bg-[#161b22]' : 'border-[#d0d7de] bg-white'}`}>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_DEST_MODE', destMode: 'shelter' })}
              className={`min-h-[26px] rounded px-1.5 text-[9.5px] font-bold tracking-tight transition ${
                state.destMode === 'shelter' ? 'bg-emerald-600 text-white' : mutedCls
              }`}
            >
              NEAREST SAFE SHELTER
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_DEST_MODE', destMode: 'custom' })}
              className={`min-h-[26px] rounded px-1.5 text-[9.5px] font-bold tracking-tight transition ${
                state.destMode === 'custom' ? 'bg-sky-600 text-white' : mutedCls
              }`}
            >
              CHOOSE DESTINATION
            </button>
          </div>

          {/* FROM Field */}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className={`flex items-center gap-1.5 text-[10px] font-bold uppercase ${isDark ? 'text-teal-300' : 'text-teal-700'}`}>
                <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-teal-600 text-[9px] font-extrabold text-white">A</span>
                FROM ({state.gpsMode === 'live' ? 'Live GPS' : 'Sim'})
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="Click on the map to place starting pin A"
                  onClick={() => {
                    const next = state.pickMode === 'origin' ? null : 'origin';
                    dispatch({ type: 'SET_PICK_MODE', pickMode: next });
                    if (next) addToast('Click map to select Starting Point (A)', 'info');
                  }}
                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                    state.pickMode === 'origin'
                      ? 'border-teal-500 bg-teal-600 text-white'
                      : btnSecondaryCls
                  }`}
                >
                  {state.pickMode === 'origin' ? 'Cancel' : 'Pick on map'}
                </button>
                <button
                  type="button"
                  title="Use browser GPS inside study area"
                  onClick={requestLiveGps}
                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                    state.gpsMode === 'live' ? 'border-emerald-500 bg-emerald-600 text-white' : btnSecondaryCls
                  }`}
                >
                  GPS
                </button>
                <button
                  type="button"
                  title="Reset to simulated draggable pin"
                  onClick={switchToSimulatedGps}
                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                    state.gpsMode === 'simulated' ? 'border-teal-500 bg-teal-600/20 text-teal-400' : btnSecondaryCls
                  }`}
                >
                  Sim
                </button>
              </div>
            </div>

            <LocationCombobox
              kind="origin"
              value={state.fromZone}
              options={namedOptions}
              placeholder="Search starting location…"
              isDark={isDark}
              onSelect={(opt) => {
                dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
                dispatch({
                  type: 'SET_USER_POS',
                  pos: [opt.lat, opt.lng],
                  nodeName: opt.name,
                  snapM: 0,
                });
              }}
            />
            {state.originSnapM > 0 && (
              <div className={`text-[9.5px] ${mutedCls}`}>
                Snapped {state.originSnapM.toFixed(1)} m to graph node
              </div>
            )}
          </div>

          {/* TO Field (only when CHOOSE DESTINATION is active) */}
          {state.destMode === 'custom' && (
            <div className="space-y-1 border-t border-slate-500/20 pt-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className={`flex items-center gap-1.5 text-[10px] font-bold uppercase ${isDark ? 'text-sky-300' : 'text-sky-700'}`}>
                  <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-sky-600 text-[9px] font-extrabold text-white">B</span>
                  TO (Destination)
                </span>
                <button
                  type="button"
                  title="Click on the map to select destination pin B"
                  onClick={() => {
                    const next = state.pickMode === 'dest' ? null : 'dest';
                    dispatch({ type: 'SET_PICK_MODE', pickMode: next });
                    if (next) addToast('Click map to select Destination (B)', 'info');
                  }}
                  className={`rounded border px-1.5 py-0.5 text-[9.5px] font-semibold transition ${
                    state.pickMode === 'dest'
                      ? 'border-sky-500 bg-sky-600 text-white'
                      : btnSecondaryCls
                  }`}
                >
                  {state.pickMode === 'dest' ? 'Cancel' : 'Pick on map'}
                </button>
              </div>
              <LocationCombobox
                kind="dest"
                value={state.destZone}
                options={namedOptions}
                placeholder="Search destination…"
                isDark={isDark}
                onSelect={(opt) => {
                  dispatch({
                    type: 'SET_DEST_POS',
                    pos: [opt.lat, opt.lng],
                    nodeName: opt.name,
                    snapM: 0,
                  });
                  dispatch({
                    type: 'SET_DEST_INFO',
                    destInfo: {
                      is_shelter: Boolean(opt.is_shelter),
                      destination_type: opt.is_shelter ? 'safe_shelter' : 'ordinary_destination',
                    },
                  });
                }}
              />
              <div className="flex items-center justify-between text-[9.5px]">
                <span className={state.destInfo?.is_shelter ? 'font-semibold text-emerald-500' : 'text-amber-500'}>
                  {state.destInfo?.is_shelter
                    ? 'Designated safe shelter'
                    : 'Ordinary destination (not a shelter)'}
                </span>
                {state.destSnapM > 0 && (
                  <span className={mutedCls}>snap {state.destSnapM.toFixed(1)} m</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Destination status summary line */}
      {showGpsCard && (
        <div className={`mb-2 text-[10.5px] leading-snug ${mutedCls}`}>
          {state.destMode === 'custom' && state.destZone ? (
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-500" />
              <span>Custom destination (drag <strong>DEST</strong> pin to adjust).</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
              <span>Nearest reachable safe shelter — automatically selected.</span>
            </div>
          )}
          {state.plan && userAirlift && (
            <div className="mt-1 font-semibold text-red-500">
              No safe route reachable — assigned to AIRLIFT
            </div>
          )}
          {state.plan && !userAirlift && userRoute?.to_shelter && (
            <div className={`mt-1 font-semibold ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
              Target: {cleanZoneName(userRoute.to_shelter)}
            </div>
          )}
        </div>
      )}

      {/* Flood Forecast Controls */}
      {showForecastControls && (
        <div className={`mb-2 space-y-2 ${showGpsCard ? `border-t pt-2 ${isDark ? 'border-[#30363d]' : 'border-[#d0d7de]'}` : ''}`}>
          <div>
            <div className={`mb-1 flex items-center justify-between text-[10px] font-semibold tracking-wider uppercase ${mutedCls}`}>
              <span>Simulated Sources (1 / 3 / 6)</span>
              {state.activePreset && (
                <span className="font-mono text-[9.5px] text-teal-500">
                  {state.activePreset.split('|')[0]} · {state.timeOffset + state.time <= 0 ? 'NOW' : `+${Math.round(state.timeOffset + state.time)}m`}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {[
                { id: 'light', label: 'Light (1)' },
                { id: 'heavy', label: 'Heavy (3)' },
                { id: 'extreme', label: 'Extreme (6)' },
              ].map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={`Seed ${p.id === 'light' ? 1 : p.id === 'heavy' ? 3 : 6} lowest-elevation nodes as simulated flood sources (does not alter mm/hr rainfall)`}
                  onClick={() => selectPreset(p.id)}
                  className={`min-h-[32px] rounded-md border text-[10.5px] font-semibold transition ${
                    state.activePreset?.startsWith(`${p.id}|`)
                      ? isDark
                        ? 'border-teal-500 bg-teal-500/20 text-teal-200'
                        : 'border-teal-600 bg-teal-50 text-teal-800'
                      : btnSecondaryCls
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {isCommand && (
            <div className="flex gap-1">
              <button
                type="button"
                title="Click map junctions to toggle flood origin sources"
                onClick={() => dispatch({ type: 'SET_MODE', mode: 'flood' })}
                className={`min-h-[32px] flex-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                  state.mode === 'flood'
                    ? isDark
                      ? 'border-red-500/60 bg-red-500/15 text-red-300'
                      : 'border-red-400 bg-red-50 text-red-700'
                    : btnSecondaryCls
                }`}
              >
                Flood Source ({state.floods.length})
              </button>
              <button
                type="button"
                title="Click map junctions to add extra evacuation origins"
                onClick={() => dispatch({ type: 'SET_MODE', mode: 'evac' })}
                className={`min-h-[32px] flex-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                  state.mode === 'evac'
                    ? isDark
                      ? 'border-teal-500/60 bg-teal-500/15 text-teal-200'
                      : 'border-teal-600 bg-teal-50 text-teal-800'
                    : btnSecondaryCls
                }`}
              >
                Extra Evac ({state.evacs.length})
              </button>
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              type="button"
              title="Advance forecast baseline by +60 minutes and reset relative timeline"
              onClick={nextHour}
              className={`min-h-[32px] flex-1 rounded-md border px-2.5 text-[11px] font-semibold transition ${btnSecondaryCls}`}
            >
              Next Hour (+60m)
            </button>
            <button
              type="button"
              title="Reset scenario, reports, blocked roads, and timeline"
              onClick={handleReset}
              disabled={state.resetting}
              className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-medium transition disabled:opacity-50 ${btnGhostCls}`}
            >
              {state.resetting ? 'Resetting…' : 'Reset'}
            </button>
          </div>
        </div>
      )}

      {/* Road Reports Action */}
      {showReportControls && (
        <div className="space-y-2">
          <div className={`text-[11px] leading-snug ${mutedCls}`}>
            {state.instantClose
              ? 'Demo Mode: tapping a road flags it immediately for route testing.'
              : 'Community Mode: requires more than 5 unique reports (6/6) to mark COMMUNITY-REPORTED FLOODED (not officially verified).'}
          </div>
          <div
            className={`grid grid-cols-2 gap-1 rounded-md border p-0.5 ${
              isDark ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-[#f6f8fa]'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (!state.instantClose) dispatch({ type: 'TOGGLE_INSTANT_CLOSE' });
              }}
              className={`min-h-[30px] rounded px-2 text-[10px] font-semibold transition ${
                state.instantClose
                  ? 'bg-amber-600 text-white'
                  : mutedCls
              }`}
            >
              Instant Close (1 tap)
            </button>
            <button
              type="button"
              onClick={() => {
                if (state.instantClose) dispatch({ type: 'TOGGLE_INSTANT_CLOSE' });
              }}
              className={`min-h-[30px] rounded px-2 text-[10px] font-semibold transition ${
                !state.instantClose
                  ? 'bg-teal-600 text-white'
                  : mutedCls
              }`}
            >
              Consensus (6 unique)
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              dispatch({ type: 'TOGGLE_REPORT_MODE' });
              if (!state.reportMode) {
                addToast('Tap near any road (within 60 m) to report flooding', 'warn');
              }
            }}
            className={`min-h-[36px] w-full rounded-md border px-3 text-xs font-semibold transition ${
              state.reportMode
                ? isDark
                  ? 'border-amber-500/70 bg-amber-500/15 text-amber-300'
                  : 'border-amber-500 bg-amber-50 text-amber-800'
                : btnSecondaryCls
            }`}
          >
            {state.reportMode ? 'Tap near any road… (Active)' : 'Report Flooded Road'}
          </button>
        </div>
      )}

      {/* Network Analysis Action */}
      {showNetworkControls && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            title="Run Tarjan bridge-finding DFS across the current road graph"
            onClick={triggerBridges}
            className={`min-h-[36px] flex-1 rounded-md border px-3 text-xs font-semibold transition ${
              isDark
                ? 'border-amber-500/50 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                : 'border-amber-500 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            Scan Weak-Link Roads
          </button>
          <button
            type="button"
            title="Clear bridges and reset scenario"
            onClick={handleReset}
            disabled={state.resetting}
            className={`min-h-[36px] rounded-md border px-2.5 text-xs font-medium transition disabled:opacity-50 ${btnGhostCls}`}
          >
            {state.resetting ? '…' : 'Reset'}
          </button>
        </div>
      )}

      {/* Distinct 3-Tier Action Hierarchy: Primary / Secondary / Tertiary */}
      {showGpsCard && (
        <div className="space-y-1.5">
          <button
            type="button"
            title="Compute the safest evacuation route to the nearest reachable shelter using predictive A*"
            onClick={triggerEvacuateMe}
            disabled={state.loading}
            className="min-h-[38px] w-full rounded-md bg-teal-600 px-3 text-xs font-semibold text-white transition hover:bg-teal-700 disabled:opacity-60"
          >
            {state.loading ? 'Finding Safest Route…' : 'Find Safest Route'}
          </button>

          {isCommand && (
            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                title="Load the predefined Bengaluru examiner presentation scenario (7th Cross Road floods, node_1091 origin)"
                onClick={runExamDemo}
                disabled={state.loading || state.resetting || state.mapLoading}
                className={`min-h-[32px] flex-1 rounded-md border px-2.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                  isDark
                    ? 'border-amber-500/45 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                    : 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
                }`}
              >
                {state.loading ? 'Loading Demo…' : 'Guided Demo'}
              </button>
              <button
                type="button"
                title="Clear flood sources, reports, blocked roads, and timeline"
                onClick={handleReset}
                disabled={state.resetting}
                className={`min-h-[32px] rounded-md border px-2.5 text-[11px] font-medium transition disabled:opacity-50 ${btnGhostCls}`}
              >
                {state.resetting ? 'Resetting…' : 'Reset'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
