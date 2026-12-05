import { useEffect, useMemo, useState } from 'react';
import { cleanZoneName, useEvac } from '../App';

function ShelterAutocomplete({ valueLabel, options, alwaysOptions, onSelect }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [...alwaysOptions, ...options].slice(0, 8);
    const out = [...alwaysOptions];
    for (const opt of options) {
      if (opt.label.toLowerCase().includes(q)) {
        out.push(opt);
        if (out.length >= 8) break;
      }
    }
    return out.slice(0, 8);
  }, [query, options, alwaysOptions]);

  const handleKeyDown = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (!matches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + matches.length) % matches.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = matches[activeIdx] || matches[0];
      if (picked) {
        onSelect(picked);
        setQuery(picked.label);
        setOpen(false);
      }
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="relative flex-1">
      <input
        type="text"
        value={open ? query : valueLabel}
        onFocus={() => {
          setQuery('');
          setActiveIdx(0);
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActiveIdx(0);
          setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Destination: Search shelters…"
        className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-medium text-slate-100 placeholder-slate-400 outline-none focus:border-[#1A73E8]"
      />
      {open && (
        <div className="map-scroll absolute top-full right-0 left-0 z-50 mt-1 max-h-52 rounded-xl border border-slate-700 bg-slate-900/98 shadow-xl">
          {matches.map((m, idx) => (
            <button
              key={m.value}
              type="button"
              onMouseDown={() => {
                onSelect(m);
                setQuery(m.label);
                setOpen(false);
              }}
              className={`flex min-h-[40px] w-full items-center justify-between px-3 text-left text-xs transition ${
                idx === activeIdx ? 'bg-[#1A73E8] text-white' : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              <span className="truncate font-medium">{m.label}</span>
              {m.meta && (
                <span
                  className={`ml-2 shrink-0 text-[10px] ${
                    idx === activeIdx ? 'text-blue-100' : 'text-slate-400'
                  }`}
                >
                  {m.meta}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Toolbar() {
  const {
    state,
    dispatch,
    requestLiveGps,
    triggerBridges,
    triggerEvacuateMe,
    selectPreset,
    nextHour,
    addToast,
  } = useEvac();
  const [minsAgo, setMinsAgo] = useState(0);
  const isCommand = state.uiMode === 'command';

  useEffect(() => {
    const update = () => {
      setMinsAgo(Math.max(0, Math.floor((Date.now() - state.lastAdvisoryAt) / 60000)));
    };
    update();
    const id = setInterval(update, 15000);
    return () => clearInterval(id);
  }, [state.lastAdvisoryAt]);

  const shelterOptions = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const z of state.zones) {
      if (!z.is_shelter) continue;
      const lbl = cleanZoneName(z.name);
      if (!lbl || seen.has(lbl.toLowerCase())) continue;
      seen.add(lbl.toLowerCase());
      list.push({ value: z.name, label: lbl, meta: `Shelter · ${Math.round(z.elev)}m` });
    }
    return list;
  }, [state.zones]);

  const autoOption = useMemo(
    () => [{ value: 'AUTO', label: 'Nearest safe shelter (auto)', meta: 'Optimal' }],
    []
  );

  const toLabel =
    state.toZone === 'AUTO' || !state.toZone
      ? 'Nearest safe shelter (auto)'
      : cleanZoneName(state.toZone);

  return (
    <div className="pointer-events-auto rounded-2xl border border-slate-700/80 bg-slate-900/95 p-3 text-slate-100 shadow-[0_8px_28px_rgba(0,0,0,0.28)] backdrop-blur-md">
      {/* Top Row: Brand + Connection Badge + Dual-Mode Toggle */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1A73E8] text-xs font-bold text-white shadow-sm">
            E
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight">EvacMaps</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${
                  state.online
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    state.online ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                {state.online ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="text-[10px] text-slate-400">
              Advisory updated {minsAgo === 0 ? 'just now' : `${minsAgo} min ago`}
            </div>
          </div>
        </div>

        <div className="inline-flex rounded-xl bg-slate-800 p-0.5">
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_UI_MODE', uiMode: 'evacuee' })}
            className={`min-h-[36px] rounded-lg px-2 text-[11px] font-semibold transition ${
              !isCommand
                ? 'bg-[#1A73E8] text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Evacuee
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_UI_MODE', uiMode: 'command' })}
            className={`min-h-[36px] rounded-lg px-2 text-[11px] font-semibold transition ${
              isCommand
                ? 'bg-[#1A73E8] text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Command
          </button>
        </div>
      </div>

      {/* Automatic Start Location Status + Live GPS / Simulated Toggle */}
      <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-slate-700/70 bg-slate-800/60 px-2.5 py-1.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-300">
            <span className="h-2 w-2 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa]" />
            <span>You are here</span>
          </div>
          <div className="truncate text-[11px] text-slate-300">
            {state.fromZone ? cleanZoneName(state.fromZone) : 'Locating…'}
          </div>
        </div>

        <div className="inline-flex shrink-0 rounded-lg bg-slate-900 p-0.5">
          <button
            type="button"
            onClick={requestLiveGps}
            className={`min-h-[32px] rounded-md px-2 text-[10px] font-semibold transition ${
              state.gpsMode === 'live'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Live GPS
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' })}
            className={`min-h-[32px] rounded-md px-2 text-[10px] font-semibold transition ${
              state.gpsMode === 'simulated'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Simulated
          </button>
        </div>
      </div>

      {/* Evacuee View: Active Flood Banner + Report Flooded Road Toggle */}
      {!isCommand && (
        <div className="mb-2 space-y-1.5">
          <div
            className={`rounded-xl border px-3 py-1.5 text-[11px] ${
              state.floods.length > 0
                ? 'border-blue-500/35 bg-blue-500/10 text-blue-200'
                : 'border-slate-700/60 bg-slate-800/40 text-slate-400'
            }`}
          >
            {state.floods.length > 0 ? (
              <span>
                <strong>Active Flood:</strong> {state.floods.map(cleanZoneName).join(', ')}
              </span>
            ) : (
              <span>No active flood — switch to Command Mode to place flood sources.</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              dispatch({ type: 'TOGGLE_REPORT_MODE' });
              if (!state.reportMode) {
                addToast('Tap any road on the map to report flooding', 'warn');
              }
            }}
            className={`min-h-[40px] w-full rounded-xl border px-3 text-xs font-semibold transition ${
              state.reportMode
                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                : 'border-slate-700 bg-slate-800/70 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {state.reportMode ? '🚧 Tap a road on map to report… (Active)' : '🚧 Report flooded road'}
          </button>
        </div>
      )}

      {/* Optional Destination Shelter Search */}
      <ShelterAutocomplete
        valueLabel={toLabel}
        options={shelterOptions}
        alwaysOptions={autoOption}
        onSelect={(opt) => dispatch({ type: 'SET_TO_ZONE', name: opt.value })}
      />

      {/* Command Mode Simulation Controls + Scenario Presets */}
      {isCommand && (
        <div className="mt-2.5 space-y-2 border-t border-slate-800 pt-2.5">
          {/* Scenario Presets: Light / Heavy / Extreme rainfall */}
          <div>
            <div className="mb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Rainfall Presets
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {['light', 'heavy', 'extreme'].map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => selectPreset(p)}
                  className={`min-h-[38px] rounded-xl border text-xs font-semibold capitalize transition ${
                    state.activePreset === p
                      ? 'border-blue-400 bg-blue-600/30 text-blue-200'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_MODE', mode: 'flood' })}
              className={`min-h-[44px] flex-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
                state.mode === 'flood'
                  ? 'border-blue-400 bg-blue-500/20 text-blue-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              💧 Flood Source ({state.floods.length})
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_MODE', mode: 'evac' })}
              className={`min-h-[44px] flex-1 rounded-xl border px-2.5 text-xs font-semibold transition ${
                state.mode === 'evac'
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-300'
                  : 'border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              ◎ Extra Evac ({state.evacs.length})
            </button>
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={triggerBridges}
              className="min-h-[44px] flex-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
            >
              ⚠ Scan Bridges
            </button>
            <button
              type="button"
              onClick={nextHour}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Next Hour
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: 'RESET' })}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-800 px-3 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              Reset
            </button>
          </div>
        </div>
      )}

      {/* One Big Primary CTA: Evacuate me */}
      <button
        type="button"
        onClick={triggerEvacuateMe}
        disabled={state.loading}
        className="mt-2.5 min-h-[48px] w-full rounded-xl bg-[#1A73E8] px-4 text-sm font-bold text-white shadow-md transition hover:bg-[#1557B0] disabled:opacity-60"
      >
        {state.loading ? 'Computing Safe Route…' : 'Evacuate me'}
      </button>
    </div>
  );
}
