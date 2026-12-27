import { useCallback, useEffect, useRef, useState } from 'react';
import { hasActiveFlood, useEvac } from '../App';

const CHIPS = [
  { label: 'NOW', val: 0 },
  { label: '+30', val: 30 },
  { label: '+60', val: 60 },
];

function getActivePresetLabel(activePreset) {
  if (!activePreset) return null;
  const raw = String(activePreset).split('|')[0];
  if (!raw) return null;
  return raw[0].toUpperCase() + raw.slice(1);
}

function computeRouteStatus(state) {
  if (!state.plan) return null;
  const airlift = Boolean(state.fromZone && state.plan.airlift?.includes(state.fromZone));
  if (airlift) {
    return {
      tone: 'red',
      label: 'No safe ground route available',
      reason: 'All roads to reachable shelters are flooded at this forecast time.',
    };
  }
  const cur =
    state.plan.routes?.find((r) => r.from === state.fromZone) || state.plan.routes?.[0] || null;
  if (!cur) return null;
  const base = state.baselineRoute;
  if (base && base.from === cur.from) {
    const basePath = (base.path || []).join(',');
    const curPath = (cur.path || []).join(',');
    if (basePath !== curPath || base.to_shelter !== cur.to_shelter) {
      return {
        tone: 'amber',
        label: 'Alternative route recommended',
        reason: 'Original route became flooded or unsafe; rerouted around hazard.',
      };
    }
  }
  return {
    tone: 'green',
    label: 'Original route remains safe',
    reason:
      cur.slack_min !== null && cur.slack_min !== undefined
        ? `Minimum route safety margin: ${Math.max(0, Math.round(cur.slack_min))} min.`
        : 'No active flood intersects this route.',
  };
}

function useAnimatedTime(stateTime, dispatch, onManualInteract) {
  const animRef = useRef(0);
  const scrubbingRef = useRef(false);

  const cancelAnim = useCallback(() => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }
  }, []);

  const animateTo = useCallback(
    (target, durationMs = 600) => {
      cancelAnim();
      const from = stateTime;
      const t0 = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - t0) / durationMs);
        const ease = 1 - Math.pow(1 - p, 3);
        dispatch({ type: 'SET_TIME', time: Math.round((from + (target - from) * ease) * 2) / 2 });
        if (p < 1) {
          animRef.current = requestAnimationFrame(step);
        } else {
          animRef.current = 0;
        }
      };
      animRef.current = requestAnimationFrame(step);
    },
    [stateTime, dispatch, cancelAnim]
  );

  const onChipClick = useCallback(
    (val) => {
      onManualInteract?.();
      dispatch({ type: 'SET_PLAYING', playing: false });
      animateTo(val, 600);
    },
    [dispatch, animateTo, onManualInteract]
  );

  const onScrubStart = useCallback(() => {
    scrubbingRef.current = true;
    cancelAnim();
    dispatch({ type: 'SET_PLAYING', playing: false });
    onManualInteract?.();
  }, [cancelAnim, dispatch, onManualInteract]);

  const onScrubChange = useCallback(
    (e) => {
      cancelAnim();
      dispatch({ type: 'SET_PLAYING', playing: false });
      dispatch({ type: 'SET_TIME', time: parseFloat(e.target.value) });
      onManualInteract?.();
    },
    [cancelAnim, dispatch, onManualInteract]
  );

  const onScrubEnd = useCallback(() => {
    scrubbingRef.current = false;
  }, []);

  useEffect(() => cancelAnim, [cancelAnim]);

  return { animRef, scrubbingRef, cancelAnim, onChipClick, onScrubStart, onScrubChange, onScrubEnd };
}

export function TimelineSheetRow() {
  const { state, dispatch, selectForecastOffset } = useEvac();
  const hasFlood = hasActiveFlood(state.floods, state.plan?.flood_times, state.blockedEdges);
  const { cancelAnim, onScrubStart, onScrubChange, onScrubEnd } = useAnimatedTime(
    state.time,
    dispatch
  );

  useEffect(() => {
    cancelAnim();
  }, [state.timeOffset, cancelAnim]);

  if (!hasFlood && state.uiMode === 'evacuee') return null;

  const forecastOffsetMinutes = Math.round(state.timeOffset + state.time);
  const presetLabel = getActivePresetLabel(state.activePreset);
  const routeStatus = computeRouteStatus(state);
  const isDark = state.theme === 'dark';

  return (
    <div
      className={`rounded-xl border p-2.5 ${isDark ? 'border-slate-700/70 bg-slate-800/70' : 'border-slate-200 bg-slate-100/90'
        }`}
    >
      {routeStatus && (
        <div
          className={`mb-2 rounded-lg px-2 py-1 text-[10.5px] font-semibold ${routeStatus.tone === 'red'
            ? 'bg-red-500/20 text-red-400'
            : routeStatus.tone === 'amber'
              ? 'bg-amber-500/20 text-amber-400'
              : 'bg-emerald-500/15 text-emerald-500'
            }`}
        >
          {routeStatus.label}
        </div>
      )}
      <div className="mb-2 flex items-center justify-between gap-1.5">
        <div className="flex flex-wrap gap-1">
          {CHIPS.map((c) => (
            <button
              key={c.val}
              type="button"
              onClick={() => selectForecastOffset(c.val)}
              className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition ${
                state.time === 0 && state.timeOffset === c.val
                  ? 'bg-[#1A73E8] text-white'
                  : isDark
                    ? 'bg-slate-900/70 text-slate-300'
                    : 'bg-white text-slate-700 border border-slate-300'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <span className="font-mono text-[11px] font-bold text-cyan-500">
          {presetLabel ? `${presetLabel} · ` : ''}
          {forecastOffsetMinutes <= 0 ? 'NOW' : `+${forecastOffsetMinutes}m`}
        </span>
      </div>
      <input
        type="range"
        min={0}
        max={60}
        step={0.5}
        value={Math.min(60, state.time)}
        onPointerDown={onScrubStart}
        onPointerUp={onScrubEnd}
        onChange={onScrubChange}
        className="h-2 w-full cursor-pointer accent-[#1A73E8]"
      />
    </div>
  );
}

export default function Timeline() {
  const { state, dispatch, selectForecastOffset, layoutMode, tabletCollapsed } = useEvac();
  const isCommand = state.uiMode === 'command';
  const hasFlood = hasActiveFlood(state.floods, state.plan?.flood_times, state.blockedEdges);

  const [expanded, setExpanded] = useState(() => isCommand);
  const [prevIsCommand, setPrevIsCommand] = useState(isCommand);
  const idleTimerRef = useRef(null);

  if (prevIsCommand !== isCommand) {
    setPrevIsCommand(isCommand);
    setExpanded(isCommand);
  }

  const resetIdleTimer = useCallback(() => {
    clearTimeout(idleTimerRef.current);
    if (!isCommand) {
      idleTimerRef.current = setTimeout(() => {
        setExpanded(false);
      }, 4000);
    }
  }, [isCommand]);

  const { cancelAnim, onScrubStart, onScrubChange, onScrubEnd } =
    useAnimatedTime(state.time, dispatch, resetIdleTimer);

  // Clear idle timer when switching Evacuee <-> Command
  useEffect(() => {
    clearTimeout(idleTimerRef.current);
  }, [isCommand]);

  // Collapse on map tap in Evacuee View
  useEffect(() => {
    const onMapTap = () => {
      if (!isCommand) setExpanded(false);
    };
    window.addEventListener('evac-map-tap', onMapTap);
    return () => window.removeEventListener('evac-map-tap', onMapTap);
  }, [isCommand]);

  useEffect(() => {
    if (expanded && !isCommand) resetIdleTimer();
    return () => clearTimeout(idleTimerRef.current);
  }, [expanded, isCommand, resetIdleTimer]);

  // Cancel any in-flight slider animation when forecast baseline changes (NOW / +30 / +60 / Next Hour / Reset)
  useEffect(() => {
    cancelAnim();
  }, [state.timeOffset, cancelAnim]);

  // Hide completely in Evacuee View when no flood is active
  if (!isCommand && !hasFlood) {
    return null;
  }

  const forecastOffsetMinutes = Math.round(state.timeOffset + state.time);
  const presetLabel = getActivePresetLabel(state.activePreset);
  const routeStatus = computeRouteStatus(state);
  const isDark = state.theme === 'dark';
  const timeLabel = `${presetLabel ? `${presetLabel} · ` : ''}${
    forecastOffsetMinutes <= 0
      ? 'NOW · +0 min'
      : `T+${forecastOffsetMinutes} min`
  }`;

  // Phone portrait: hide floating pill above sheet so it never overlaps map pins
  if (layoutMode === 'phone') {
    return null;
  }

  // Shared CSS variable for bottom offset & clear of sidebar/right controls
  const bottomVar = layoutMode === 'phone-landscape' ? '8px' : '16px';
  const leftBound =
    layoutMode === 'desktop'
      ? tabletCollapsed
        ? 'left-4'
        : 'left-[384px]'
      : layoutMode === 'tablet'
        ? tabletCollapsed
          ? 'left-4'
          : 'left-[344px]'
        : 'left-[308px]';

  if (!expanded) {
    return (
      <div
        style={{ '--timeline-bottom': bottomVar, bottom: 'var(--timeline-bottom)' }}
        className={`pointer-events-none fixed right-[92px] z-20 flex justify-center ${leftBound}`}
      >
        <button
          type="button"
          onClick={() => {
            setExpanded(true);
            resetIdleTimer();
          }}
          className="pointer-events-auto min-h-[40px] rounded-full border border-slate-700/80 bg-slate-900/85 px-4 font-mono text-xs font-semibold text-cyan-300 shadow-lg backdrop-blur-md transition hover:bg-slate-800"
        >
          ⏱ {timeLabel}
        </button>
      </div>
    );
  }

  return (
    <div
      style={{ '--timeline-bottom': bottomVar, bottom: 'var(--timeline-bottom)' }}
      className={`pointer-events-none fixed right-[92px] z-20 flex flex-col items-center gap-1.5 ${leftBound}`}
    >
      {routeStatus && (
        <div
          title={routeStatus.reason}
          className={`pointer-events-auto rounded-full border px-3 py-0.5 text-[10.5px] font-semibold shadow-sm backdrop-blur-md ${routeStatus.tone === 'red'
            ? isDark
              ? 'border-red-500/50 bg-red-950/90 text-red-200'
              : 'border-red-300 bg-red-50 text-red-700'
            : routeStatus.tone === 'amber'
              ? isDark
                ? 'border-amber-500/50 bg-amber-950/90 text-amber-200'
                : 'border-amber-300 bg-amber-50 text-amber-800'
              : isDark
                ? 'border-emerald-500/40 bg-emerald-950/85 text-emerald-200'
                : 'border-emerald-300 bg-emerald-50 text-emerald-700'
            }`}
        >
          {routeStatus.label}
        </div>
      )}
      <div
        className={`pointer-events-auto flex max-h-[48px] w-full max-w-2xl items-center gap-2 rounded-2xl border px-3 py-1.5 shadow-xl backdrop-blur-md ${isDark
          ? 'border-slate-700/80 bg-slate-900/92 text-slate-100'
          : 'border-slate-300 bg-white/95 text-slate-900'
          }`}
      >
        <button
          type="button"
          onClick={() => {
            resetIdleTimer();
            dispatch({ type: 'TOGGLE_PLAY' });
          }}
          title={state.playing ? 'Pause' : 'Play'}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-teal-600 text-[10px] font-bold text-white transition hover:bg-teal-700"
        >
          {state.playing ? '❚❚' : '▶'}
        </button>

        <div className="hidden items-center gap-1 sm:flex">
          {CHIPS.map((c) => (
            <button
              key={c.val}
              type="button"
              onClick={() => {
                resetIdleTimer();
                selectForecastOffset(c.val);
              }}
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition ${
                state.time === 0 && state.timeOffset === c.val
                  ? 'bg-teal-600 text-white'
                  : isDark
                    ? 'bg-[#1f2630] text-[#c9d1d9] hover:bg-[#30363d]'
                    : 'bg-[#f6f8fa] text-[#24292f] hover:bg-[#eaeef2]'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <input
          type="range"
          min={0}
          max={60}
          step={0.5}
          value={Math.min(60, state.time)}
          onPointerDown={onScrubStart}
          onPointerUp={onScrubEnd}
          onChange={onScrubChange}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-teal-600"
        />

        <span className="min-w-[68px] text-right font-mono text-[11px] font-bold text-cyan-500">
          {forecastOffsetMinutes <= 0 ? 'NOW' : `+${forecastOffsetMinutes}m`}
          {presetLabel && (
            <span className="block text-[8.5px] leading-none font-medium opacity-75">
              {presetLabel}
            </span>
          )}
        </span>

        <button
          type="button"
          onClick={() => setExpanded(false)}
          title="Collapse timeline"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs opacity-70 hover:bg-slate-500/20 hover:opacity-100"
        >
          ▾
        </button>
      </div>
    </div>
  );
}
