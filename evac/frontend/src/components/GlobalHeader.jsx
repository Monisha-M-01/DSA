import { useEffect, useState } from 'react';
import { useEvac } from '../App';
import NotificationCentre from './NotificationCentre';

export default function GlobalHeader() {
  const { state, dispatch, layoutMode } = useEvac();
  const [syncText, setSyncText] = useState('just now');
  const isDark = state.theme === 'dark';
  const isPhone = layoutMode === 'phone';

  useEffect(() => {
    const update = () => {
      const secs = Math.max(0, Math.floor((Date.now() - state.lastAdvisoryAt) / 1000));
      if (secs < 45) setSyncText('just now');
      else if (secs < 3600) setSyncText(`${Math.floor(secs / 60)}m ago`);
      else setSyncText(`${Math.floor(secs / 3600)}h ago`);
    };
    update();
    const id = setInterval(update, 15000);
    return () => clearInterval(id);
  }, [state.lastAdvisoryAt]);

  const shellCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/96 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white/97 text-[#1f2328]';
  const pillBase = isDark
    ? 'border-[#30363d] bg-[#1f2630] text-[#c9d1d9]'
    : 'border-[#d0d7de] bg-[#f6f8fa] text-[#24292f]';

  const mapAvailable = state.tilesEnabled && state.online;
  const isCachedMap = Boolean(state.mapFromCache);

  return (
    <header
      style={isPhone ? { top: 'max(0px, env(safe-area-inset-top))' } : undefined}
      className={`evac-global-header fixed inset-x-0 top-0 z-[520] flex h-12 items-center justify-between gap-2 border-b px-3 shadow-sm backdrop-blur-md ${shellCls}`}
    >
      {/* Left: Brand Identity + Study Area */}
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-600 text-[11px] font-extrabold tracking-tight text-white">
          E
        </span>
        <div className="min-w-0 leading-tight">
          <div className="flex items-center gap-2">
            <span className="truncate text-[13px] font-bold tracking-tight">EvacMaps</span>
            {!isPhone && (
              <span
                className={`hidden rounded px-1.5 py-0.5 text-[9px] font-semibold tracking-wider uppercase lg:inline-block ${
                  isDark ? 'bg-teal-500/15 text-teal-300' : 'bg-teal-50 text-teal-800'
                }`}
              >
                Ops Console
              </span>
            )}
          </div>
          <div
            className={`truncate text-[9.5px] font-medium ${
              isDark ? 'text-[#8b949e]' : 'text-[#57606a]'
            }`}
          >
            {isPhone
              ? 'Bengaluru Study Area'
              : 'Bengaluru · Silk Board – HSR – Koramangala – Bellandur'}
          </div>
        </div>
      </div>

      {/* Center/Right: Status Indicators & Theme Toggle */}
      <div className="evac-header-right flex shrink-0 items-center gap-1.5">
        {/* GPS Status */}
        <span
          title={
            state.gpsMode === 'live'
              ? 'Using browser geolocation inside study area'
              : 'Using simulated draggable GPS position'
          }
          className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold md:inline-flex ${pillBase}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              state.gpsMode === 'live' ? 'bg-emerald-400' : 'bg-blue-400'
            }`}
          />
          {state.gpsMode === 'live' ? 'Real GPS' : 'Simulated GPS'}
        </span>

        {/* Independent Connectivity / Routing State */}
        {(() => {
          let label = 'ONLINE';
          let tone = isDark
            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
            : 'border-emerald-300 bg-emerald-50 text-emerald-700';
          let dot = 'bg-emerald-400';

          if (!state.backendAvailable || !state.engineAvailable) {
            label = 'ROUTING UNAVAILABLE';
            tone = isDark
              ? 'border-red-500/45 bg-red-500/15 text-red-300'
              : 'border-red-300 bg-red-50 text-red-700';
            dot = 'bg-red-400';
          } else if (state.pendingReportsCount > 0) {
            label = `SYNC PENDING (${state.pendingReportsCount})`;
            tone = isDark
              ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
              : 'border-amber-300 bg-amber-50 text-amber-800';
            dot = 'bg-amber-400';
          } else if (!state.online) {
            label = 'LOCAL NETWORK';
            tone = isDark
              ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-300'
              : 'border-cyan-300 bg-cyan-50 text-cyan-800';
            dot = 'bg-cyan-400';
          }

          return (
            <span
              title={`Internet: ${state.online ? 'Yes' : 'No'} · Backend: ${state.backendAvailable ? 'OK' : 'Down'} · C Engine: ${state.engineAvailable ? 'Ready' : 'Missing'} · Pending reports: ${state.pendingReportsCount}`}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${tone}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
              {label}
            </span>
          );
        })()}

        {/* Notification Bell positioned near GPS & connectivity indicators */}
        <NotificationCentre />

        {/* Map Availability */}
        <span
          className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold sm:inline-flex ${pillBase}`}
        >
          {mapAvailable ? 'OSM Map' : isCachedMap ? 'Grid (Cached)' : 'No-Tiles Grid'}
        </span>

        {/* Last Sync */}
        <span
          className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium xl:inline-flex ${pillBase}`}
          title="Last synchronization with backend"
        >
          Sync: {syncText}
        </span>

        {/* Compact Command Mode Broadcast shortcut */}
        {state.uiMode === 'command' && (
          <button
            type="button"
            title="Open Emergency Broadcast composer"
            onClick={() => dispatch({ type: 'SET_SECTION', section: 'alerts' })}
            className={`hidden min-h-[26px] items-center rounded-md border px-2 text-[10px] font-semibold transition sm:inline-flex ${
              state.activeSection === 'alerts'
                ? 'border-amber-500 bg-amber-600 text-white'
                : isDark
                ? 'border-amber-500/45 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                : 'border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100'
            }`}
          >
            Broadcast Alert
          </button>
        )}

        {/* Evacuee / Command Mode Switcher */}
        <div
          className={`inline-flex rounded-md border p-0.5 ${
            isDark ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-[#f6f8fa]'
          }`}
        >
          <button
            type="button"
            title="Citizen-focused evacuation view"
            onClick={() => dispatch({ type: 'SET_UI_MODE', uiMode: 'evacuee' })}
            className={`min-h-[26px] rounded px-2 text-[10.5px] font-semibold transition ${
              state.uiMode === 'evacuee'
                ? 'bg-teal-600 text-white'
                : isDark
                ? 'text-[#8b949e] hover:text-[#e6edf3]'
                : 'text-[#57606a] hover:text-[#1f2328]'
            }`}
          >
            Evacuee
          </button>
          <button
            type="button"
            title="Operator & examiner controls"
            onClick={() => dispatch({ type: 'SET_UI_MODE', uiMode: 'command' })}
            className={`min-h-[26px] rounded px-2 text-[10.5px] font-semibold transition ${
              state.uiMode === 'command'
                ? 'bg-teal-600 text-white'
                : isDark
                ? 'text-[#8b949e] hover:text-[#e6edf3]'
                : 'text-[#57606a] hover:text-[#1f2328]'
            }`}
          >
            Command
          </button>
        </div>

        {/* Day / Night Theme Toggle */}
        <button
          type="button"
          onClick={() => dispatch({ type: 'TOGGLE_THEME' })}
          title={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
          aria-label={isDark ? 'Switch to Light theme' : 'Switch to Dark theme'}
          className={`flex h-7 w-7 items-center justify-center rounded-md border text-xs transition ${
            isDark
              ? 'border-[#30363d] bg-[#1f2630] text-amber-300 hover:bg-[#30363d]'
              : 'border-[#d0d7de] bg-[#f6f8fa] text-[#24292f] hover:bg-[#eaeef2]'
          }`}
        >
          {isDark ? '☀' : '☾'}
        </button>
      </div>
    </header>
  );
}
