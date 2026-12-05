import { motion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { fetchBridges, fetchMap, reportFloodedRoad, runEvacPlan } from './api';
import MapCanvas from './components/MapCanvas';
import TelemetryPanel from './components/TelemetryPanel';
import Timeline, { TimelineSheetRow } from './components/Timeline';
import Toasts from './components/Toasts';
import Toolbar from './components/Toolbar';
import { useLayoutMode } from './hooks/useLayoutMode';

const EvacContext = createContext(null);

export function cleanZoneName(raw) {
  if (!raw) return '';
  return raw
    .replaceAll('_', ' ')
    .replace(/\s+\d+$/, '')
    .replace(/\s+&\s+/, ' & ')
    .trim();
}

export function snapToNearestNode(zones, lat, lng) {
  let best = null;
  let bestD2 = Infinity;
  for (const z of zones) {
    if (!z.lat || !z.lng) continue;
    const d2 = (z.lat - lat) ** 2 + (z.lng - lng) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = z;
    }
  }
  return best;
}

export function useEvac() {
  const ctx = useContext(EvacContext);
  if (!ctx) throw new Error('useEvac must be used inside EvacProvider');
  return ctx;
}

const initialState = {
  zones: [],
  roads: [],
  geometry: [],
  tilesEnabled: true,   // Default to darkened OSM tiles; auto-falls back when offline
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  lastAdvisoryAt: Date.now(),
  theme: 'dark',
  uiMode: 'evacuee',    // 'evacuee' | 'command'
  mode: 'evac',         // Command Mode map click: 'evac' | 'flood'
  reportMode: false,    // Evacuee View: tap road to report flooded
  gpsMode: 'simulated', // 'live' | 'simulated'
  userPos: null,
  fromZone: '',
  toZone: 'AUTO',
  evacActive: false,
  convoyTrigger: 0,
  previewSweepTrigger: 0,
  activePreset: null,   // 'light' | 'heavy' | 'extreme' | null
  presetCache: {},      // { light: planData, heavy: planData, extreme: planData }
  liveFeed: false,
  feedEvents: [],
  sensorHits: 0,
  reports: {},          // { "u-v": count }
  blockedEdges: {},     // { "u-v": flood_minute }
  floods: [],
  evacs: [],
  plan: null,
  bridges: [],
  execTimeUs: null,
  time: 0,
  timeOffset: 0,
  playing: false,
  loading: false,
  toasts: [],
  fitTrigger: 0,
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_MAP':
      return {
        ...state,
        zones: action.zones,
        roads: action.roads,
        geometry: action.geometry || [],
        reports: action.reports || {},
        blockedEdges: action.blockedEdges || {},
        lastAdvisoryAt: action.savedAt || Date.now(),
        fitTrigger: state.fitTrigger + 1,
      };
    case 'SET_ONLINE':
      return { ...state, online: action.online };
    case 'TOGGLE_TILES':
      return { ...state, tilesEnabled: !state.tilesEnabled };
    case 'SET_UI_MODE':
      return {
        ...state,
        uiMode: action.uiMode,
        mode: action.uiMode === 'evacuee' ? 'evac' : state.mode,
        reportMode: action.uiMode === 'command' ? false : state.reportMode,
      };
    case 'SET_MODE':
      return { ...state, mode: action.mode };
    case 'TOGGLE_REPORT_MODE':
      return { ...state, reportMode: !state.reportMode };
    case 'SET_GPS_MODE':
      return { ...state, gpsMode: action.gpsMode };
    case 'SET_USER_POS':
      return { ...state, userPos: action.pos, fromZone: action.nodeName };
    case 'SET_TO_ZONE':
      return { ...state, toZone: action.name };
    case 'SET_EVAC_ACTIVE':
      return { ...state, evacActive: action.active };
    case 'TRIGGER_CONVOY':
      return { ...state, convoyTrigger: state.convoyTrigger + 1 };
    case 'TRIGGER_SWEEP':
      return { ...state, previewSweepTrigger: state.previewSweepTrigger + 1 };
    case 'ADD_FLOOD':
      if (state.floods.includes(action.name)) return state;
      return { ...state, floods: [...state.floods, action.name], activePreset: null };
    case 'REMOVE_FLOOD':
      return { ...state, floods: state.floods.filter((n) => n !== action.name), activePreset: null };
    case 'SET_FLOODS':
      return { ...state, floods: action.floods };
    case 'REMOVE_EVAC':
      return { ...state, evacs: state.evacs.filter((n) => n !== action.name) };
    case 'TOGGLE_ZONE': {
      if (state.mode === 'flood') {
        const exists = state.floods.includes(action.name);
        const next = exists
          ? state.floods.filter((n) => n !== action.name)
          : [...state.floods, action.name];
        return { ...state, floods: next, activePreset: null };
      }
      const exists = state.evacs.includes(action.name);
      const next = exists
        ? state.evacs.filter((n) => n !== action.name)
        : [...state.evacs, action.name];
      return { ...state, evacs: next };
    }
    case 'SET_BRIDGES':
      return {
        ...state,
        bridges: (action.bridges || []).filter((b) => b.cut_off_count >= 15).slice(0, 10),
        execTimeUs: action.execTimeUs ?? state.execTimeUs,
      };
    case 'SET_PLAN':
      return {
        ...state,
        plan: action.plan,
        reports: action.plan?.reports || state.reports,
        blockedEdges: action.plan?.blocked_edges || state.blockedEdges,
        execTimeUs: action.plan?.exec_time_us ?? state.execTimeUs,
        lastAdvisoryAt: action.plan?._savedAt || Date.now(),
        time: action.resetTimeline ? 0 : state.time,
        playing: false,
        loading: false,
      };
    case 'SET_PRESET_RESULT':
      return {
        ...state,
        activePreset: action.preset,
        floods: action.floods,
        presetCache: { ...state.presetCache, [action.preset]: action.plan },
        plan: action.plan,
        execTimeUs: action.plan?.exec_time_us ?? state.execTimeUs,
        lastAdvisoryAt: Date.now(),
        loading: false,
      };
    case 'SET_REPORTS':
      return {
        ...state,
        reports: action.reports || state.reports,
        blockedEdges: action.blockedEdges || state.blockedEdges,
      };
    case 'TOGGLE_LIVE_FEED':
      return { ...state, liveFeed: !state.liveFeed };
    case 'PUSH_FEED_EVENT':
      return {
        ...state,
        sensorHits: state.sensorHits + (action.isSensor ? 1 : 0),
        feedEvents: [action.event, ...state.feedEvents].slice(0, 6),
      };
    case 'SET_TIME':
      return { ...state, time: action.time };
    case 'SET_TIME_OFFSET':
      return { ...state, timeOffset: action.timeOffset };
    case 'TOGGLE_PLAY':
      return { ...state, playing: !state.playing };
    case 'SET_PLAYING':
      return { ...state, playing: action.playing };
    case 'SET_LOADING':
      return { ...state, loading: action.loading };
    case 'FIT_VIEW':
      return { ...state, fitTrigger: state.fitTrigger + 1 };
    case 'ADD_TOAST':
      return { ...state, toasts: [...state.toasts.slice(-3), action.toast] };
    case 'DISMISS_TOAST':
      return { ...state, toasts: state.toasts.filter((t) => t.id !== action.id) };
    case 'RESET':
      return {
        ...state,
        toZone: 'AUTO',
        evacActive: false,
        convoyTrigger: 0,
        activePreset: null,
        reportMode: false,
        floods: [],
        evacs: [],
        plan: null,
        bridges: [],
        execTimeUs: null,
        time: 0,
        timeOffset: 0,
        playing: false,
      };
    default:
      return state;
  }
}

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const { layoutMode, isTouch } = useLayoutMode();
  const [sheetSnap, setSheetSnap] = useState('peek');
  const [tabletCollapsed, setTabletCollapsed] = useState(false);
  const toastIdRef = useRef(1);
  const dragStartY = useRef(null);
  const debounceRef = useRef(null);

  const addToast = useCallback((message, type = 'info') => {
    const id = toastIdRef.current++;
    dispatch({ type: 'ADD_TOAST', toast: { id, message, type } });
    setTimeout(() => dispatch({ type: 'DISMISS_TOAST', id }), 3800);
  }, []);

  // Online / Offline listeners
  useEffect(() => {
    const onOnline = () => {
      dispatch({ type: 'SET_ONLINE', online: true });
      addToast('Connection restored — live routing active', 'info');
    };
    const onOffline = () => {
      dispatch({ type: 'SET_ONLINE', online: false });
      addToast('Offline mode — using cached map & latest scenario', 'warn');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [addToast]);

  // Load map & initialize GPS
  useEffect(() => {
    fetchMap()
      .then((data) => {
        const zones = data.nodes || [];
        dispatch({
          type: 'SET_MAP',
          zones,
          roads: data.edges || [],
          geometry: data.geometry || [],
          reports: data.reports || {},
          blockedEdges: data.blocked_edges || {},
          savedAt: data._savedAt,
        });
        if (data._fromCache) {
          dispatch({ type: 'SET_ONLINE', online: false });
        }

        const valid = zones.filter((z) => z.lat && z.lng);
        if (!valid.length) return;
        const lats = valid.map((z) => z.lat);
        const lngs = valid.map((z) => z.lng);
        const minLat = Math.min(...lats);
        const maxLat = Math.max(...lats);
        const minLng = Math.min(...lngs);
        const maxLng = Math.max(...lngs);
        const cLat = (minLat + maxLat) / 2;
        const cLng = (minLng + maxLng) / 2;

        const setSimulated = () => {
          const snapped = snapToNearestNode(valid, cLat, cLng);
          dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
          if (snapped) {
            dispatch({
              type: 'SET_USER_POS',
              pos: [snapped.lat, snapped.lng],
              nodeName: snapped.name,
            });
          }
        };

        if (navigator.geolocation) {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const { latitude, longitude } = pos.coords;
              const inBounds =
                latitude >= minLat &&
                latitude <= maxLat &&
                longitude >= minLng &&
                longitude <= maxLng;
              if (inBounds) {
                const snapped = snapToNearestNode(valid, latitude, longitude);
                dispatch({ type: 'SET_GPS_MODE', gpsMode: 'live' });
                dispatch({
                  type: 'SET_USER_POS',
                  pos: [latitude, longitude],
                  nodeName: snapped?.name || '',
                });
              } else {
                setSimulated();
              }
            },
            () => setSimulated(),
            { timeout: 4000 }
          );
        } else {
          setSimulated();
        }
      })
      .catch((err) => addToast(`Failed to load map: ${err.message}`, 'error'));
  }, [addToast]);

  const requestLiveGps = useCallback(() => {
    const valid = state.zones.filter((z) => z.lat && z.lng);
    if (!valid.length || !navigator.geolocation) {
      addToast('Browser geolocation unavailable — using Simulated GPS', 'warn');
      dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
      return;
    }
    const lats = valid.map((z) => z.lat);
    const lngs = valid.map((z) => z.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        if (latitude >= minLat && latitude <= maxLat && longitude >= minLng && longitude <= maxLng) {
          const snapped = snapToNearestNode(valid, latitude, longitude);
          dispatch({ type: 'SET_GPS_MODE', gpsMode: 'live' });
          dispatch({
            type: 'SET_USER_POS',
            pos: [latitude, longitude],
            nodeName: snapped?.name || '',
          });
          addToast('Live GPS locked inside city map', 'info');
        } else {
          addToast('Your GPS is outside this Bengaluru map — using Simulated GPS', 'warn');
          dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
        }
      },
      () => {
        addToast('Location permission denied — using Simulated GPS', 'warn');
        dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
      },
      { timeout: 4000 }
    );
  }, [state.zones, addToast]);

  const triggerBridges = useCallback(async () => {
    try {
      const data = await fetchBridges();
      dispatch({
        type: 'SET_BRIDGES',
        bridges: data.bridges || [],
        execTimeUs: data.exec_time_us,
      });
      const filteredCount = (data.bridges || []).filter((b) => b.cut_off_count >= 15).length;
      addToast(
        `${Math.min(10, filteredCount)} critical bridge road(s) highlighted (cuts off ≥15 zones)`,
        'warn'
      );
    } catch (err) {
      addToast(`Bridge scan error: ${err.message}`, 'error');
    }
  }, [addToast]);

  const executePlan = useCallback(
    async (overrideOffset = null, resetTimeline = false) => {
      const evacList = Array.from(
        new Set([...(state.fromZone ? [state.fromZone] : []), ...state.evacs])
      );
      if (state.floods.length === 0 && evacList.length === 0) return;

      const offset = overrideOffset !== null ? overrideOffset : state.timeOffset;
      dispatch({ type: 'SET_LOADING', loading: true });
      try {
        const data = await runEvacPlan({
          floods: state.floods,
          evac: evacList,
          time: offset,
        });
        dispatch({ type: 'SET_PLAN', plan: data, resetTimeline });
        if (data._fromCache) {
          dispatch({ type: 'SET_ONLINE', online: false });
        }
        for (const z of data.airlift || []) {
          addToast(`${cleanZoneName(z)} is cut off — AIRLIFT REQUESTED`, 'purple');
        }
      } catch (err) {
        dispatch({ type: 'SET_LOADING', loading: false });
        addToast(`Routing error: ${err.message}`, 'error');
      }
    },
    [state.fromZone, state.evacs, state.floods, state.timeOffset, addToast]
  );

  const triggerEvacuateMe = useCallback(() => {
    dispatch({ type: 'SET_EVAC_ACTIVE', active: true });
    dispatch({ type: 'TRIGGER_CONVOY' });
    dispatch({ type: 'TRIGGER_SWEEP' });
    setSheetSnap('half');
    executePlan(null, true);
  }, [executePlan]);

  const replayConvoy = useCallback(() => {
    dispatch({ type: 'TRIGGER_CONVOY' });
  }, []);

  // Scenario Presets (Light / Heavy / Extreme rainfall) with instant cache
  const selectPreset = useCallback(
    async (preset) => {
      const counts = { light: 1, heavy: 3, extreme: 6 };
      const lowNodes = [...state.zones]
        .filter((z) => !z.is_shelter)
        .sort((a, b) => a.elev - b.elev)
        .slice(0, counts[preset] || 1)
        .map((z) => z.name);

      if (state.presetCache[preset]) {
        dispatch({
          type: 'SET_PRESET_RESULT',
          preset,
          floods: lowNodes,
          plan: state.presetCache[preset],
        });
        addToast(`Loaded cached ${preset} rainfall scenario`, 'info');
        return;
      }

      const evacList = Array.from(
        new Set([...(state.fromZone ? [state.fromZone] : []), ...state.evacs])
      );
      dispatch({ type: 'SET_LOADING', loading: true });
      try {
        const data = await runEvacPlan({
          floods: lowNodes,
          evac: evacList,
          time: state.timeOffset,
        });
        dispatch({
          type: 'SET_PRESET_RESULT',
          preset,
          floods: lowNodes,
          plan: data,
        });
        dispatch({ type: 'SET_EVAC_ACTIVE', active: true });
        addToast(`Computed ${preset} rainfall scenario (${lowNodes.length} sources)`, 'info');
      } catch (err) {
        dispatch({ type: 'SET_LOADING', loading: false });
        addToast(`Preset error: ${err.message}`, 'error');
      }
    },
    [state.zones, state.presetCache, state.fromZone, state.evacs, state.timeOffset, addToast]
  );

  // Citizen Road Flood Reporting (POST /report)
  const submitRoadReport = useCallback(
    async (u, v) => {
      try {
        const res = await reportFloodedRoad({ u, v, time: state.timeOffset + state.time });
        dispatch({
          type: 'SET_REPORTS',
          reports: res.reports,
          blockedEdges: res.blocked_edges,
        });
        if (res.blocked) {
          addToast(`Road (${u}-${v}) reached 3 reports — marked FLOODED! Re-routing…`, 'error');
          executePlan(null, false);
        } else {
          addToast(`Flood report logged (${res.count}/3)`, 'warn');
        }
      } catch (err) {
        addToast(`Report failed: ${err.message}`, 'error');
      }
    },
    [state.timeOffset, state.time, addToast, executePlan]
  );

  // Simulated Live Data Feed in Command Mode
  useEffect(() => {
    if (!state.liveFeed || !state.zones.length) return;
    const id = setInterval(() => {
      const nonShelters = state.zones.filter((z) => !z.is_shelter);
      const z = nonShelters[Math.floor(Math.random() * nonShelters.length)];
      const waterCm = Math.round(15 + Math.random() * 65);
      const msg = `Sensor @ ${cleanZoneName(z?.name || 'Junction')}: ${waterCm} cm`;
      dispatch({
        type: 'PUSH_FEED_EVENT',
        isSensor: true,
        event: { id: Date.now(), text: msg, time: new Date().toLocaleTimeString() },
      });
    }, 4000);
    return () => clearInterval(id);
  }, [state.liveFeed, state.zones]);

  // Debounced (300ms) automatic re-run when user dot is dragged or flood/time changes
  useEffect(() => {
    if (!state.evacActive) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      executePlan(null, false);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [state.evacActive, state.fromZone, state.floods, state.evacs, state.timeOffset, executePlan]);

  const nextHour = useCallback(() => {
    const nextOffset = state.timeOffset + 60;
    dispatch({ type: 'SET_TIME_OFFSET', timeOffset: nextOffset });
    dispatch({ type: 'SET_TIME', time: Math.min(60, state.time + 60) });
    addToast(`Forecast advanced to +${nextOffset} min`, 'info');
  }, [state.timeOffset, state.time, addToast]);

  const isPhone = layoutMode === 'phone';
  const isTablet = layoutMode === 'tablet';
  const isPhoneLandscape = layoutMode === 'phone-landscape';

  const sidebarWidthCls =
    layoutMode === 'desktop'
      ? 'w-[480px]'
      : layoutMode === 'tablet'
      ? 'w-[340px]'
      : 'w-[300px]';

  const sheetHeight =
    sheetSnap === 'full' ? '88dvh' : sheetSnap === 'half' ? '50dvh' : '120px';

  const userAirlift = Boolean(state.fromZone && state.plan?.airlift?.includes(state.fromZone));
  const userRoute = state.fromZone && state.plan?.routes
    ? state.plan.routes.find((r) => r.from === state.fromZone) || state.plan.routes[0]
    : null;
  const userFloodEta =
    state.fromZone && state.plan?.flood_times?.[state.fromZone] !== undefined
      ? Math.max(0, state.plan.flood_times[state.fromZone] - state.time)
      : null;

  const onHandleTouchStart = (e) => {
    dragStartY.current = e.touches[0].clientY;
  };
  const onHandleTouchEnd = (e) => {
    if (dragStartY.current === null) return;
    const dy = e.changedTouches[0].clientY - dragStartY.current;
    dragStartY.current = null;
    if (Math.abs(dy) < 20) {
      setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
    } else if (dy < -20) {
      setSheetSnap((s) => (s === 'peek' ? 'half' : 'full'));
    } else {
      setSheetSnap((s) => (s === 'full' ? 'half' : 'peek'));
    }
  };

  return (
    <EvacContext.Provider
      value={{
        state,
        dispatch,
        layoutMode,
        isTouch,
        tabletCollapsed,
        setTabletCollapsed,
        addToast,
        requestLiveGps,
        triggerBridges,
        triggerEvacuateMe,
        replayConvoy,
        selectPreset,
        submitRoadReport,
        nextHour,
        sheetSnap,
        setSheetSnap,
      }}
    >
      <div className="relative h-[100dvh] w-screen overflow-hidden bg-[#0b1020] text-slate-100">
        {/* Map stays mounted once across all layout changes */}
        <MapCanvas />

        {/* PHONE PORTRAIT: Compact Top-Left Online/Offline Pill + Draggable 3-Snap Bottom Sheet */}
        {isPhone ? (
          <>
            <div
              style={{ top: 'max(12px, env(safe-area-inset-top))' }}
              className="fixed left-3 z-20 flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-3 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-md"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  state.online ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>{state.online ? 'Online' : 'Offline'}</span>
            </div>

            <motion.div
              animate={{ height: sheetHeight }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
              className="fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden rounded-t-3xl border-t border-slate-700 bg-slate-900/95 text-slate-100 shadow-[0_-8px_30px_rgba(0,0,0,0.4)] backdrop-blur-xl"
            >
              <button
                type="button"
                onClick={() =>
                  setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'))
                }
                onTouchStart={onHandleTouchStart}
                onTouchEnd={onHandleTouchEnd}
                aria-label="Drag or tap to resize sheet"
                className="flex min-h-[44px] w-full shrink-0 flex-col items-center justify-center gap-1 px-4 pt-1.5"
              >
                <span className="h-1.5 w-11 rounded-full bg-slate-500/70" />
                <div className="flex w-full items-center justify-between text-[11px] font-semibold">
                  <span className="truncate">
                    {userAirlift
                      ? '🚨 Area cut off — AIRLIFT'
                      : userRoute && userFloodEta !== null
                      ? `⚠️ Floods in ${Math.ceil(userFloodEta)}m · ${userRoute.time_min.toFixed(1)}m route`
                      : userRoute
                      ? `✓ ${userRoute.time_min.toFixed(1)} min safe route`
                      : 'EvacMaps Ready'}
                  </span>
                  <span className="shrink-0 text-cyan-400">
                    {sheetSnap === 'full' ? 'Collapse ↓' : 'Expand ↑'}
                  </span>
                </div>
              </button>

              {sheetSnap === 'peek' ? (
                <div className="px-3 pb-2">
                  <button
                    type="button"
                    onClick={triggerEvacuateMe}
                    disabled={state.loading}
                    className="min-h-[44px] w-full rounded-xl bg-[#1A73E8] px-4 text-sm font-bold text-white shadow-md transition active:scale-[0.99] disabled:opacity-60"
                  >
                    {state.loading ? 'Computing Safe Route…' : 'Evacuate me'}
                  </button>
                </div>
              ) : (
                <div className="map-scroll flex min-h-0 flex-1 flex-col gap-2.5 px-3 pb-3">
                  <TimelineSheetRow />
                  <Toolbar />
                  <TelemetryPanel isMobileSheet />
                </div>
              )}
            </motion.div>
          </>
        ) : (
          /* DESKTOP (480px), TABLET (340px collapsible), PHONE LANDSCAPE (300px) */
          <div
            style={{
              top: isPhoneLandscape ? '8px' : '16px',
              bottom: isPhoneLandscape ? '8px' : '16px',
              left: isPhoneLandscape ? '8px' : '16px',
            }}
            className={`pointer-events-none fixed z-20 flex max-h-[calc(100dvh-24px)] flex-col gap-2.5 transition-transform duration-300 ${sidebarWidthCls} ${
              isTablet && tabletCollapsed ? '-translate-x-[calc(100%+16px)]' : 'translate-x-0'
            }`}
          >
            {isTablet && (
              <button
                type="button"
                onClick={() => setTabletCollapsed((c) => !c)}
                title={tabletCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                className="pointer-events-auto absolute top-4 -right-12 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900/95 text-sm font-bold text-slate-200 shadow-lg backdrop-blur-md"
              >
                {tabletCollapsed ? '›' : '‹'}
              </button>
            )}
            <Toolbar />
            <div className="flex min-h-0 flex-1 flex-col">
              <TelemetryPanel />
            </div>
          </div>
        )}

        <Timeline />
        <Toasts />
      </div>
    </EvacContext.Provider>
  );
}
