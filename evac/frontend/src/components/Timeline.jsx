import { useCallback, useEffect, useRef, useState } from 'react';
import { useEvac } from '../App';

const CHIPS = [
  { label: 'Now', val: 0 },
  { label: '+15', val: 15 },
  { label: '+30', val: 30 },
  { label: '+60', val: 60 },
];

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
  const { state, dispatch } = useEvac();
  const hasFlood = state.floods.length > 0 || Boolean(state.plan?.flood_times);
  const { onChipClick, onScrubStart, onScrubChange, onScrubEnd } = useAnimatedTime(
    state.time,
    dispatch
  );

  if (!hasFlood && state.uiMode === 'evacuee') return null;

  return (
    <div className="rounded-xl border border-slate-700/70 bg-slate-800/70 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-1.5">
        <div className="flex gap-1">
          {CHIPS.map((c) => (
            <button
              key={c.val}
              type="button"
              onClick={() => onChipClick(c.val)}
              className={`min-h-[32px] rounded-lg px-2 text-[11px] font-semibold transition ${
                Math.abs(state.time - c.val) < 1
                  ? 'bg-[#1A73E8] text-white'
                  : 'bg-slate-900/70 text-slate-300'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <span className="font-mono text-[11px] font-bold text-cyan-300">
          +{(state.timeOffset + state.time).toFixed(0)}m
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
  const { state, dispatch, layoutMode, tabletCollapsed, sheetSnap } = useEvac();
  const isCommand = state.uiMode === 'command';
  const hasFlood = state.floods.length > 0 || Boolean(state.plan?.flood_times);

  const [expanded, setExpanded] = useState(() => isCommand);
  const idleTimerRef = useRef(null);
  const sweepRef = useRef(0);
  const lastSweepRef = useRef(0);

  const resetIdleTimer = useCallback(() => {
    clearTimeout(idleTimerRef.current);
    if (!isCommand) {
      idleTimerRef.current = setTimeout(() => {
        setExpanded(false);
      }, 4000);
    }
  }, [isCommand]);

  const { scrubbingRef, cancelAnim, onChipClick, onScrubStart, onScrubChange, onScrubEnd } =
    useAnimatedTime(state.time, dispatch, resetIdleTimer);

  // Sync default expansion when switching Evacuee <-> Command
  useEffect(() => {
    setExpanded(isCommand);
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

  // One-time ~4s preview sweep (Now -> +30 min -> Now) on "Evacuate me"
  useEffect(() => {
    if (
      state.previewSweepTrigger === 0 ||
      state.previewSweepTrigger === lastSweepRef.current ||
      !hasFlood ||
      scrubbingRef.current
    ) {
      return;
    }
    lastSweepRef.current = state.previewSweepTrigger;
    cancelAnim();
    if (sweepRef.current) cancelAnimationFrame(sweepRef.current);

    const t0 = performance.now();
    const fwdMs = 2600;
    const backMs = 1400;
    const step = (now) => {
      if (scrubbingRef.current) {
        sweepRef.current = 0;
        return;
      }
      const el = now - t0;
      if (el < fwdMs) {
        const p = el / fwdMs;
        const ease = 1 - Math.pow(1 - p, 2);
        dispatch({ type: 'SET_TIME', time: Math.round(30 * ease * 2) / 2 });
        sweepRef.current = requestAnimationFrame(step);
      } else if (el < fwdMs + backMs) {
        const p = (el - fwdMs) / backMs;
        const ease = p * p * (3 - 2 * p);
        dispatch({ type: 'SET_TIME', time: Math.round(30 * (1 - ease) * 2) / 2 });
        sweepRef.current = requestAnimationFrame(step);
      } else {
        dispatch({ type: 'SET_TIME', time: 0 });
        sweepRef.current = 0;
      }
    };
    sweepRef.current = requestAnimationFrame(step);
    return () => {
      if (sweepRef.current) cancelAnimationFrame(sweepRef.current);
    };
  }, [state.previewSweepTrigger, hasFlood, dispatch, cancelAnim, scrubbingRef]);

  // Hide completely in Evacuee View when no flood is active
  if (!isCommand && !hasFlood) {
    return null;
  }

  const timeLabel =
    state.timeOffset + state.time <= 0.1
      ? 'Now · +0 min'
      : `Now · +${(state.timeOffset + state.time).toFixed(0)} min`;

  // Phone layout: no separate scrubber bar; only floating pill above sheet when not at peek
  if (layoutMode === 'phone') {
    if (sheetSnap === 'peek' || !hasFlood) return null;
    const offset = sheetSnap === 'full' ? '88dvh' : '50dvh';
    return (
      <div
        style={{ bottom: `calc(${offset} + 10px)` }}
        className="fixed left-1/2 z-20 -translate-x-1/2 rounded-full border border-slate-700/80 bg-slate-900/90 px-3.5 py-1.5 font-mono text-xs font-bold text-cyan-300 shadow-lg backdrop-blur-md"
      >
        {timeLabel}
      </div>
    );
  }

  // Shared CSS variable for bottom offset & clear of sidebar/right controls
  const bottomVar = layoutMode === 'phone-landscape' ? '8px' : '16px';
  const leftBound =
    layoutMode === 'desktop'
      ? 'left-[504px]'
      : layoutMode === 'tablet'
      ? tabletCollapsed
        ? 'left-4'
        : 'left-[364px]'
      : 'left-[316px]';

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
      className={`pointer-events-none fixed right-[92px] z-20 flex justify-center ${leftBound}`}
    >
      <div className="pointer-events-auto flex max-h-[48px] w-full max-w-xl items-center gap-2 rounded-2xl border border-slate-700/80 bg-slate-900/92 px-3 py-1.5 text-slate-100 shadow-xl backdrop-blur-md">
        <button
          type="button"
          onClick={() => {
            resetIdleTimer();
            dispatch({ type: 'TOGGLE_PLAY' });
          }}
          title={state.playing ? 'Pause' : 'Play'}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1A73E8] text-[11px] font-bold text-white transition hover:bg-[#1557B0]"
        >
          {state.playing ? '❚❚' : '▶'}
        </button>

        <div className="hidden items-center gap-1 sm:flex">
          {CHIPS.map((c) => (
            <button
              key={c.val}
              type="button"
              onClick={() => onChipClick(c.val)}
              className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                Math.abs(state.time - c.val) < 1
                  ? 'bg-[#1A73E8] text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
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
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-[#1A73E8]"
        />

        <span className="min-w-[54px] text-right font-mono text-[11px] font-bold text-cyan-300">
          +{(state.timeOffset + state.time).toFixed(0)}m
        </span>

        <button
          type="button"
          onClick={() => setExpanded(false)}
          title="Collapse timeline"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200"
        >
          ▾
        </button>
      </div>
    </div>
  );
}
