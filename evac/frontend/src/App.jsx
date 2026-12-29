import { motion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from 'react';
import { checkHealth, fetchBridges, fetchMap, reportFloodedRoad, resetReports, runEvacPlan, runPointToPointRoute, clearPlanCache } from './api';
import { clearPendingReports, enqueueReport, getPendingReports, removePendingReport } from './offlineQueue';
import GlobalHeader from './components/GlobalHeader';
import MapCanvas from './components/MapCanvas';
import SectionNav from './components/SectionNav';
import TelemetryPanel from './components/TelemetryPanel';
import Timeline, { TimelineSheetRow } from './components/Timeline';
import Toasts from './components/Toasts';
import Toolbar from './components/Toolbar';
import { useLayoutMode } from './hooks/useLayoutMode';

const EvacContext = createContext(null);

const EXAM_DEMO_FLOODS = [
  '7th_Cross_Road_&_13th_Main_Road',
  '7th_Cross_Road_&_Outer_Ring_Road',
];
const EXAM_DEMO_ORIGIN = 'node_1091';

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

export function hasActiveFlood(floods, floodTimes, blockedEdges) {
  return (
    (floods && floods.length > 0) ||
    (floodTimes && Object.keys(floodTimes).length > 0) ||
    (blockedEdges && Object.keys(blockedEdges).length > 0)
  );
}

function readSavedTheme() {
  try {
    const saved = localStorage.getItem('evac_theme');
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

const initialState = {
  zones: [],
  roads: [],
  geometry: [],
  mapLoading: true,
  mapError: null,
  mapFromCache: false,
  tilesEnabled: true,   // Default to OSM tiles; auto-falls back when offline
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  backendAvailable: true,
  engineAvailable: true,
  pendingReportsCount: 0,
  lastAdvisoryAt: Date.now(),
  theme: readSavedTheme(),
  activeSection: 'overview', // 'overview' | 'evacuation' | 'forecast' | 'reports' | 'network' | 'dsa'
  layers: { flood: true, routes: true, bridges: true, shelters: true },
  baselineRoute: null,  // Saved route from the initial timeOffset=0 run for status comparison
  demo: {
    active: false,
    stage: 1,
    autoPlay: false,
    paused: false,
    basePlan: null,
    futurePlan: null,
  },
  uiMode: 'evacuee',    // 'evacuee' | 'command'
  mode: 'evac',         // Command Mode map click: 'evac' | 'flood'
  reportMode: false,    // Tap road to report flooded
  instantClose: false,  // false = Consensus (3/3 reports), true = Instant Close (1 tap)
  gpsMode: 'simulated', // 'live' | 'simulated'
  userPos: null,
  fromZone: '',
  destMode: 'shelter',  // 'shelter' | 'custom'
  destZone: '',
  destPos: null,
  pickMode: null,       // null | 'origin' | 'dest'
  originSnapM: null,
  destSnapM: null,
  destInfo: null,       // { is_shelter, destination_type } from POST /route
  selectedRouteIdx: 0,
  showBlockedDirect: true,
  evacActive: false,
  convoyTrigger: 0,
  convoyMode: 'preview', // 'preview' (18s demo) | 'journey' (1x/2x/4x simulated travel time)
  convoySpeed: 1,        // 1 | 2 | 4
  convoyPaused: false,
  previewSweepTrigger: 0,
  activePreset: null,   // 'light' | 'heavy' | 'extreme' | null
  presetCache: {},      // { light: planData, heavy: planData, extreme: planData }
  liveFeed: false,
  feedEvents: [],
  sensorHits: 0,
  reports: {},          // { "u-v": count }
  blockedEdges: {},     // { "u-v": flood_minute }
  closureNotice: null,  // { tone: 'info'|'amber'|'red', text: string } | null
  floods: [],
  evacs: [],
  plan: null,
  bridges: [],
  execTimeUs: null,
  time: 0,
  timeOffset: 0,
  playing: false,
  loading: false,
  resetting: false,
  toasts: [],
  fitTrigger: 0,
};

function reducer(state, action) {
  switch (action.type) {
    case 'SET_MAP': {
      const valid = (action.zones || []).filter((z) => z.lat && z.lng);
      let initialUserPos = state.userPos;
      let initialFromZone = state.fromZone;
      if (!initialUserPos && valid.length > 0) {
        const lats = valid.map((z) => z.lat);
        const lngs = valid.map((z) => z.lng);
        const cLat = (Math.min(...lats) + Math.max(...lats)) / 2;
        const cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
        const candidates = valid.filter((z) => !z.is_shelter);
        const snapped = snapToNearestNode(candidates.length ? candidates : valid, cLat, cLng);
        if (snapped) {
          initialUserPos = [snapped.lat, snapped.lng];
          initialFromZone = snapped.name;
        }
      }
      return {
        ...state,
        zones: action.zones,
        roads: action.roads,
        geometry: action.geometry || [],
        reports: action.reports || {},
        blockedEdges: action.blockedEdges || {},
        lastAdvisoryAt: action.savedAt || Date.now(),
        mapFromCache: Boolean(action.fromCache),
        mapLoading: false,
        mapError: null,
        gpsMode: 'simulated',
        userPos: initialUserPos,
        fromZone: initialFromZone,
        fitTrigger: state.fitTrigger + 1,
      };
    }
    case 'SET_MAP_ERROR':
      return { ...state, mapLoading: false, mapError: action.error };
    case 'SET_ONLINE':
      return { ...state, online: action.online };
    case 'SET_HEALTH':
      return {
        ...state,
        backendAvailable: action.backendAvailable,
        engineAvailable: action.engineAvailable,
      };
    case 'SET_PENDING_REPORTS':
      return { ...state, pendingReportsCount: action.count };
    case 'TOGGLE_TILES':
      return { ...state, tilesEnabled: !state.tilesEnabled };
    case 'TOGGLE_THEME': {
      const nextTheme = state.theme === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('evac_theme', nextTheme);
      } catch {
        // ignore storage errors
      }
      return { ...state, theme: nextTheme };
    }
    case 'SET_SECTION':
      return { ...state, activeSection: action.section };
    case 'TOGGLE_LAYER':
      return {
        ...state,
        layers: { ...state.layers, [action.layer]: !state.layers[action.layer] },
      };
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
    case 'TOGGLE_INSTANT_CLOSE':
      return { ...state, instantClose: !state.instantClose };
    case 'SET_GPS_MODE':
      return { ...state, gpsMode: action.gpsMode };
    case 'SET_USER_POS':
      return {
        ...state,
        userPos: action.pos,
        fromZone: action.nodeName,
        originSnapM: action.snapM ?? null,
        pickMode: state.pickMode === 'origin' ? null : state.pickMode,
      };
    case 'SET_DEST_MODE': {
      if (action.destMode === 'shelter') {
        return {
          ...state,
          destMode: 'shelter',
          destZone: '',
          destPos: null,
          destSnapM: null,
          destInfo: null,
          pickMode: state.pickMode === 'dest' ? null : state.pickMode,
        };
      }
      if (state.destPos && state.destZone) {
        return { ...state, destMode: 'custom' };
      }
      const valid = state.zones.filter((z) => z.lat && z.lng && z.name !== state.fromZone && !z.name.startsWith('node_'));
      const pick = valid[0] || state.zones.find((z) => z.lat && z.lng && z.name !== state.fromZone);
      return {
        ...state,
        destMode: 'custom',
        destZone: pick?.name || '',
        destPos: pick ? [pick.lat, pick.lng] : null,
        destSnapM: 0,
        destInfo: pick ? { is_shelter: Boolean(pick.is_shelter), destination_type: pick.is_shelter ? 'safe_shelter' : 'ordinary_destination' } : null,
      };
    }
    case 'SET_DEST_POS':
      return {
        ...state,
        destMode: 'custom',
        destPos: action.pos,
        destZone: action.nodeName,
        destSnapM: action.snapM ?? null,
        pickMode: state.pickMode === 'dest' ? null : state.pickMode,
      };
    case 'SET_PICK_MODE':
      return { ...state, pickMode: action.pickMode };
    case 'SET_DEST_INFO':
      return { ...state, destInfo: action.destInfo };
    case 'SET_SELECTED_ROUTE':
      return { ...state, selectedRouteIdx: action.idx };
    case 'TOGGLE_BLOCKED_DIRECT':
      return { ...state, showBlockedDirect: !state.showBlockedDirect };
    case 'SET_EVAC_ACTIVE':
      return { ...state, evacActive: action.active };
    case 'TRIGGER_CONVOY':
      return { ...state, convoyTrigger: state.convoyTrigger + 1, convoyPaused: false };
    case 'SET_CONVOY_MODE':
      return {
        ...state,
        convoyMode: action.mode,
        convoyPaused: false,
        convoyTrigger: state.convoyTrigger + 1,
      };
    case 'SET_CONVOY_SPEED':
      return { ...state, convoySpeed: action.speed };
    case 'TOGGLE_CONVOY_PAUSE':
      return { ...state, convoyPaused: !state.convoyPaused };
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
        bridges: [...(action.bridges || [])]
          .filter((b) => b.cut_off_count >= 1)
          .sort((a, b) => b.cut_off_count - a.cut_off_count)
          .slice(0, 10),
        execTimeUs: action.execTimeUs ?? state.execTimeUs,
      };
    case 'SET_PLAN': {
      const nextRoute = action.plan?.routes?.find((r) => r.from === state.fromZone) || action.plan?.routes?.[0] || null;
      const shouldSetBaseline =
        state.timeOffset === 0 ||
        !state.baselineRoute ||
        state.baselineRoute.from !== state.fromZone;
      return {
        ...state,
        plan: action.plan,
        selectedRouteIdx: 0,
        baselineRoute: shouldSetBaseline ? nextRoute : state.baselineRoute,
        reports: action.plan?.reports || state.reports,
        blockedEdges: action.plan?.blocked_edges || state.blockedEdges,
        execTimeUs: action.plan?.exec_time_us ?? state.execTimeUs,
        lastAdvisoryAt: action.plan?._savedAt || Date.now(),
        time: action.resetTimeline ? 0 : state.time,
        playing: false,
        loading: false,
      };
    }
    case 'SET_PRESET_RESULT': {
      const nextRoute = action.plan?.routes?.find((r) => r.from === state.fromZone) || action.plan?.routes?.[0] || null;
      return {
        ...state,
        activePreset: action.preset,
        floods: action.floods,
        presetCache: { ...state.presetCache, [action.preset]: action.plan },
        plan: action.plan,
        selectedRouteIdx: 0,
        baselineRoute: nextRoute,
        execTimeUs: action.plan?.exec_time_us ?? state.execTimeUs,
        lastAdvisoryAt: Date.now(),
        time: 0,
        timeOffset: 0,
        playing: false,
        previewSweepTrigger: 0,
        loading: false,
      };
    }
    case 'SET_REPORTS':
      return {
        ...state,
        reports: action.reports || state.reports,
        blockedEdges: action.blockedEdges || state.blockedEdges,
      };
    case 'SET_CLOSURE_NOTICE':
      return { ...state, closureNotice: action.notice };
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
    case 'ADVANCE_HOUR':
      return {
        ...state,
        timeOffset: state.timeOffset + 60,
        time: 0,
        playing: false,
      };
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
    case 'BEGIN_EXAM_DEMO':
      return {
        ...state,
        uiMode: 'command',
        mode: 'flood',
        reportMode: false,
        gpsMode: 'simulated',
        userPos: action.userPos,
        fromZone: action.fromZone,
        destMode: 'shelter',
        destZone: '',
        destPos: null,
        selectedRouteIdx: 0,
        floods: action.floods,
        evacs: [],
        activePreset: null,
        plan: null,
        baselineRoute: null,
        activeSection: 'overview',
        bridges: [],
        execTimeUs: null,
        time: 0,
        timeOffset: 0,
        playing: false,
        evacActive: true,
        convoyTrigger: 0,
        previewSweepTrigger: 0,
        demo: {
          active: true,
          stage: 1,
          autoPlay: false,
          paused: false,
          basePlan: null,
          futurePlan: null,
        },
        loading: true,
      };
    case 'SET_DEMO_PLANS':
      return {
        ...state,
        demo: {
          ...state.demo,
          basePlan: action.basePlan,
          futurePlan: action.futurePlan,
        },
      };
    case 'SET_DEMO_STAGE': {
      const nextStage = Math.max(1, Math.min(8, action.stage));
      const useFuture = nextStage === 7 && state.demo.futurePlan;
      const nextPlan = useFuture ? state.demo.futurePlan : state.demo.basePlan || state.plan;
      const nextLayers = {
        flood: nextStage >= 2,
        routes: nextStage >= 3,
        bridges: nextStage >= 8 || state.layers.bridges,
        shelters: nextStage >= 6 || nextStage === 1,
      };
      return {
        ...state,
        plan: nextPlan,
        timeOffset: useFuture ? 10 : 0,
        time: 0,
        layers: nextLayers,
        convoyTrigger: nextStage === 5 ? state.convoyTrigger + 1 : state.convoyTrigger,
        demo: {
          ...state.demo,
          stage: nextStage,
        },
      };
    }
    case 'SET_DEMO_AUTO':
      return {
        ...state,
        demo: { ...state.demo, autoPlay: action.autoPlay, paused: false },
      };
    case 'SET_DEMO_PAUSED':
      return {
        ...state,
        demo: { ...state.demo, paused: action.paused },
      };
    case 'EXIT_GUIDED_DEMO':
      return {
        ...state,
        layers: { flood: true, routes: true, bridges: true, shelters: true },
        demo: {
          active: false,
          stage: 1,
          autoPlay: false,
          paused: false,
          basePlan: null,
          futurePlan: null,
        },
      };
    case 'SET_RESETTING':
      return { ...state, resetting: action.resetting };
    case 'RESET': {
      // Preserve static map data (zones, roads, geometry) and UI preferences (theme, tilesEnabled, uiMode)
      const valid = state.zones.filter((z) => z.lat && z.lng);
      let nextUserPos = null;
      let nextFromZone = '';
      if (valid.length > 0) {
        const lats = valid.map((z) => z.lat);
        const lngs = valid.map((z) => z.lng);
        const cLat = (Math.min(...lats) + Math.max(...lats)) / 2;
        const cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
        const candidates = valid.filter((z) => !z.is_shelter);
        const snapped = snapToNearestNode(candidates.length ? candidates : valid, cLat, cLng);
        if (snapped) {
          nextUserPos = [snapped.lat, snapped.lng];
          nextFromZone = snapped.name;
        }
      }
      return {
        ...state,
        gpsMode: 'simulated',
        userPos: nextUserPos,
        fromZone: nextFromZone,
        destMode: 'shelter',
        destZone: '',
        destPos: null,
        selectedRouteIdx: 0,
        showBlockedDirect: true,
        evacActive: false,
        convoyTrigger: 0,
        convoyMode: 'preview',
        convoySpeed: 1,
        convoyPaused: false,
        previewSweepTrigger: 0,
        activePreset: null,
        presetCache: {},
        liveFeed: false,
        feedEvents: [],
        sensorHits: 0,
        reportMode: false,
        reports: {},
        blockedEdges: {},
        closureNotice: null,
        floods: [],
        evacs: [],
        plan: null,
        baselineRoute: null,
        demo: {
          active: false,
          stage: 1,
          autoPlay: false,
          paused: false,
          basePlan: null,
          futurePlan: null,
        },
        bridges: [],
        execTimeUs: null,
        time: 0,
        timeOffset: 0,
        playing: false,
        loading: false,
        resetting: false,
        lastAdvisoryAt: Date.now(),
      };
    }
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
  const mapFetchStartedRef = useRef(false);
  const feedCursorRef = useRef(0);
  const lastPlanKeyRef = useRef('');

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

  // Load map once (guarded against StrictMode double-invoke).
  // Never requests browser GPS automatically; initializes Simulated GPS inside SET_MAP.
  useEffect(() => {
    if (mapFetchStartedRef.current) return;
    mapFetchStartedRef.current = true;

    fetchMap()
      .then((data) => {
        dispatch({
          type: 'SET_MAP',
          zones: data.nodes || [],
          roads: data.edges || [],
          geometry: data.geometry || [],
          reports: data.reports || {},
          blockedEdges: data.blocked_edges || {},
          savedAt: data._savedAt,
          fromCache: data._fromCache,
        });
        if (data._fromCache) {
          dispatch({ type: 'SET_ONLINE', online: false });
        }
        // Silently load Tarjan bridge metadata for road hover tooltips (no visual markers)
        fetchBridges()
          .then((bData) =>
            dispatch({
              type: 'SET_BRIDGES',
              bridges: bData.bridges || [],
              execTimeUs: bData.exec_time_us,
            })
          )
          .catch(() => {});
      })
      .catch((err) => {
        dispatch({ type: 'SET_MAP_ERROR', error: err.message });
        addToast(`Failed to load map: ${err.message}`, 'error');
      });
  }, [addToast]);

  const switchToSimulatedGps = useCallback(() => {
    dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
    const valid = state.zones.filter((z) => z.lat && z.lng);
    if (!valid.length) return;

    if (!state.userPos || !state.fromZone) {
      const lats = valid.map((z) => z.lat);
      const lngs = valid.map((z) => z.lng);
      const cLat = (Math.min(...lats) + Math.max(...lats)) / 2;
      const cLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;
      const candidates = valid.filter((z) => !z.is_shelter);
      const snapped = snapToNearestNode(candidates.length ? candidates : valid, cLat, cLng);
      if (snapped) {
        dispatch({
          type: 'SET_USER_POS',
          pos: [snapped.lat, snapped.lng],
          nodeName: snapped.name,
        });
      }
    }
    addToast('Switched to Simulated GPS (drag marker to move)', 'info');
  }, [state.zones, state.userPos, state.fromZone, addToast]);

  const requestLiveGps = useCallback(() => {
    const valid = state.zones.filter((z) => z.lat && z.lng);
    if (!valid.length || !navigator.geolocation) {
      addToast('Browser geolocation unavailable — retaining Simulated GPS', 'warn');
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
          addToast('Your GPS is outside the Bengaluru study area — retaining Simulated GPS', 'warn');
          dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
        }
      },
      () => {
        addToast('Location permission denied — retaining Simulated GPS', 'warn');
        dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
      },
      { timeout: 6000, enableHighAccuracy: true }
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
      const filteredCount = (data.bridges || []).filter((b) => b.cut_off_count >= 1).length;
      addToast(
        `${Math.min(10, filteredCount)} critical bridge road(s) highlighted (top 10, cuts off ≥1 zone)`,
        'warn'
      );
    } catch (err) {
      addToast(`Bridge scan error: ${err.message}`, 'error');
    }
  }, [addToast]);

  const executePlan = useCallback(
    async (overrideOffset = null, resetTimeline = false, blockedOverride = null) => {
      const evacList = Array.from(
        new Set([...(state.fromZone ? [state.fromZone] : []), ...state.evacs])
      );
      if (state.floods.length === 0 && evacList.length === 0) return null;

      const offset = overrideOffset !== null ? overrideOffset : state.timeOffset;
      const effectiveBlocked = blockedOverride || state.blockedEdges || {};
      const blockedSorted = Object.keys(effectiveBlocked).sort();
      const isCustomDest = state.destMode === 'custom' && Boolean(state.destZone);
      const destArg = isCustomDest ? state.destZone : null;
      lastPlanKeyRef.current = `${state.fromZone}|${destArg || ''}|${state.floods.join(',')}|${state.evacs.join(',')}|${offset}|${blockedSorted.join(',')}`;
      dispatch({ type: 'SET_LOADING', loading: true });
      try {
        if (isCustomDest) {
          const rData = await runPointToPointRoute({
            origin: state.fromZone,
            dest: state.destZone,
            floods: state.floods,
            time: offset,
          });
          dispatch({ type: 'SET_DEST_INFO', destInfo: rData.destination });
          const nextPlan = {
            flood_times: rData.flood_times || {},
            routes: rData.routes || [],
            airlift: [],
            blocked_edges: rData.blocked_edges || effectiveBlocked,
            reports: rData.reports || state.reports,
            exec_time_us: rData.exec_time_us,
            custom_route_found: Boolean(rData.route_found),
            custom_message: rData.message || null,
            _fromCache: false,
          };
          dispatch({ type: 'SET_PLAN', plan: nextPlan, resetTimeline });
          if (!rData.route_found) {
            addToast('NO VALID ROUTE AVAILABLE to selected destination', 'error');
          }
          return nextPlan;
        } else {
          dispatch({ type: 'SET_DEST_INFO', destInfo: null });
          const data = await runEvacPlan({
            floods: state.floods,
            evac: evacList,
            time: offset,
            blocked: blockedSorted,
          });
          dispatch({ type: 'SET_PLAN', plan: data, resetTimeline });
          if (data._fromCache) {
            dispatch({ type: 'SET_ONLINE', online: false });
          }
          for (const z of data.airlift || []) {
            addToast(`${cleanZoneName(z)} is cut off — AIRLIFT REQUESTED`, 'purple');
          }
          return data;
        }
      } catch (err) {
        dispatch({ type: 'SET_LOADING', loading: false });
        addToast(`Routing error: ${err.message}`, 'error');
        return null;
      }
    },
    [state.fromZone, state.destMode, state.destZone, state.evacs, state.floods, state.timeOffset, state.blockedEdges, state.reports, addToast]
  );

  const triggerEvacuateMe = useCallback(async () => {
    if (state.loading || state.resetting) return;
    clearTimeout(debounceRef.current);
    const isCustom = state.destMode === 'custom' && Boolean(state.destZone);
    const targetOrigin = state.fromZone;
    const targetDest = isCustom ? state.destZone : null;

    if (!targetOrigin) {
      addToast('Select a starting location (A) first', 'warn');
      return;
    }

    dispatch({ type: 'SET_EVAC_ACTIVE', active: true });
    setSheetSnap('half');

    // Await the fresh C-engine route BEFORE starting any vehicle animation.
    // Never animate along a stale previous route or overwrite custom destination mode.
    const nextPlan = await executePlan(null, true);
    if (!nextPlan || !nextPlan.routes?.length) {
      return;
    }

    const chosen = nextPlan.routes.find((r) => r.from === targetOrigin) || nextPlan.routes[0];
    const p = chosen?.path || [];
    if (p.length < 1 || p[0] !== targetOrigin) {
      addToast('Route origin mismatch — animation cancelled', 'error');
      return;
    }
    if (isCustom && p[p.length - 1] !== targetDest) {
      addToast('Route destination mismatch — custom destination preserved, animation cancelled', 'error');
      return;
    }

    addToast(
      isCustom
        ? `Route ready to ${cleanZoneName(targetDest)} — starting ${state.convoyMode === 'journey' ? 'simulated journey' : 'preview'}`
        : `Safe shelter route ready to ${cleanZoneName(chosen.to_shelter)} — starting ${state.convoyMode === 'journey' ? 'simulated journey' : 'preview'}`,
      'info'
    );
    dispatch({ type: 'TRIGGER_CONVOY' });
  }, [
    state.loading,
    state.resetting,
    state.destMode,
    state.destZone,
    state.fromZone,
    state.convoyMode,
    executePlan,
    addToast,
  ]);

  const replayConvoy = useCallback(() => {
    dispatch({ type: 'TRIGGER_CONVOY' });
  }, []);

  // Atomic one-click Exam Demo: uses explicit scenario parameters, avoids stale closures & duplicate calls.
  const runExamDemo = useCallback(async () => {
    if (state.loading || state.resetting) return;
    if (!state.zones.length) {
      addToast('Map is still loading — please wait a moment', 'warn');
      return;
    }

    const originNode = state.zones.find((z) => z.name === EXAM_DEMO_ORIGIN);
    const missingFloods = EXAM_DEMO_FLOODS.filter(
      (fname) => !state.zones.some((z) => z.name === fname)
    );
    if (!originNode || missingFloods.length > 0) {
      addToast(
        `Exam demo node(s) missing from loaded dataset: ${[
          !originNode ? EXAM_DEMO_ORIGIN : null,
          ...missingFloods,
        ]
          .filter(Boolean)
          .join(', ')}`,
        'error'
      );
      return;
    }

    clearTimeout(debounceRef.current);
    const explicitKey = `${EXAM_DEMO_ORIGIN}|${EXAM_DEMO_FLOODS.join(',')}||0`;
    lastPlanKeyRef.current = explicitKey;

    dispatch({
      type: 'BEGIN_EXAM_DEMO',
      floods: [...EXAM_DEMO_FLOODS],
      fromZone: EXAM_DEMO_ORIGIN,
      userPos: [originNode.lat, originNode.lng],
    });
    setSheetSnap('half');

    try {
      const [baseData, futureData, bridgeData] = await Promise.all([
        runEvacPlan({
          floods: [...EXAM_DEMO_FLOODS],
          evac: [EXAM_DEMO_ORIGIN],
          time: 0,
        }),
        runEvacPlan({
          floods: [...EXAM_DEMO_FLOODS],
          evac: [EXAM_DEMO_ORIGIN],
          time: 10,
        }).catch(() => null),
        fetchBridges().catch(() => null),
      ]);

      dispatch({ type: 'SET_PLAN', plan: baseData, resetTimeline: true });
      dispatch({ type: 'SET_DEMO_PLANS', basePlan: baseData, futurePlan: futureData });
      if (bridgeData?.bridges) {
        dispatch({
          type: 'SET_BRIDGES',
          bridges: bridgeData.bridges,
          execTimeUs: bridgeData.exec_time_us,
        });
      }

      if (baseData.airlift?.length) {
        for (const z of baseData.airlift) {
          addToast(`${cleanZoneName(z)} is cut off — AIRLIFT REQUESTED`, 'purple');
        }
      } else if (baseData.routes?.length) {
        addToast('Guided Demo ready — use Next / Auto-Play to step through stages', 'info');
      } else {
        addToast('Guided Demo complete: no safe route returned', 'warn');
      }
    } catch (err) {
      dispatch({ type: 'SET_LOADING', loading: false });
      addToast(`Guided Demo failed: ${err.message}`, 'error');
    }
  }, [state.loading, state.resetting, state.zones, addToast]);

  const demoSetStage = useCallback((stage) => {
    dispatch({ type: 'SET_DEMO_STAGE', stage });
  }, []);

  const demoToggleAuto = useCallback(() => {
    dispatch({ type: 'SET_DEMO_AUTO', autoPlay: !state.demo.autoPlay });
  }, [state.demo.autoPlay]);

  const demoTogglePause = useCallback(() => {
    dispatch({ type: 'SET_DEMO_PAUSED', paused: !state.demo.paused });
  }, [state.demo.paused]);

  const demoReplay = useCallback(() => {
    dispatch({ type: 'SET_DEMO_STAGE', stage: 1 });
    dispatch({ type: 'SET_DEMO_AUTO', autoPlay: true });
  }, []);

  const exitGuidedDemo = useCallback(() => {
    dispatch({ type: 'EXIT_GUIDED_DEMO' });
  }, []);

  // Rainfall Presets (Light / Heavy / Extreme):
  // Always resets forecast offset to NOW (0 min), stops autoplay, and preserves origin/destination/route mode.
  const selectPreset = useCallback(
    async (preset) => {
      clearTimeout(debounceRef.current);
      const counts = { light: 1, heavy: 3, extreme: 6 };
      const lowNodes = [...state.zones]
        .filter((z) => !z.is_shelter)
        .sort((a, b) => a.elev - b.elev)
        .slice(0, counts[preset] || 1)
        .map((z) => z.name);

      const blockedKeys = Object.keys(state.blockedEdges || {}).sort();
      const sortedEvacs = [...state.evacs].sort();
      const isCustom = state.destMode === 'custom' && Boolean(state.destZone);
      const destArg = isCustom ? state.destZone : '';
      const cacheKey = `${preset}|${state.fromZone}|${destArg}|${sortedEvacs.join(',')}|0|${blockedKeys.join(',')}`;
      const planKey = `${state.fromZone}|${destArg}|${lowNodes.join(',')}|${state.evacs.join(',')}|0|${blockedKeys.join(',')}`;

      if (state.presetCache[cacheKey]) {
        lastPlanKeyRef.current = planKey;
        dispatch({
          type: 'SET_PRESET_RESULT',
          preset: cacheKey,
          floods: lowNodes,
          plan: state.presetCache[cacheKey],
        });
        addToast(
          `${preset[0].toUpperCase() + preset.slice(1)} rainfall loaded at NOW (+0 min)`,
          'info'
        );
        return;
      }

      const evacList = Array.from(
        new Set([...(state.fromZone ? [state.fromZone] : []), ...state.evacs])
      );
      lastPlanKeyRef.current = planKey;
      dispatch({ type: 'SET_LOADING', loading: true });
      try {
        let data;
        if (isCustom) {
          const rData = await runPointToPointRoute({
            origin: state.fromZone,
            dest: state.destZone,
            floods: lowNodes,
            time: 0,
          });
          dispatch({ type: 'SET_DEST_INFO', destInfo: rData.destination });
          data = {
            flood_times: rData.flood_times || {},
            routes: rData.routes || [],
            airlift: [],
            blocked_edges: rData.blocked_edges || state.blockedEdges || {},
            reports: rData.reports || state.reports,
            exec_time_us: rData.exec_time_us,
            custom_route_found: Boolean(rData.route_found),
            custom_message: rData.message || null,
            _fromCache: false,
          };
        } else {
          data = await runEvacPlan({
            floods: lowNodes,
            evac: evacList,
            time: 0,
            blocked: blockedKeys,
          });
        }
        dispatch({
          type: 'SET_PRESET_RESULT',
          preset: cacheKey,
          floods: lowNodes,
          plan: data,
        });
        dispatch({ type: 'SET_EVAC_ACTIVE', active: true });
        addToast(
          `${preset[0].toUpperCase() + preset.slice(1)} rainfall calculated at NOW (+0 min)`,
          'info'
        );
      } catch (err) {
        dispatch({ type: 'SET_LOADING', loading: false });
        addToast(`Preset error: ${err.message}`, 'error');
      }
    },
    [
      state.zones,
      state.presetCache,
      state.fromZone,
      state.destMode,
      state.destZone,
      state.evacs,
      state.blockedEdges,
      state.reports,
      addToast,
    ]
  );

  // Explicit Forecast Offset Selector (NOW = 0, +30 = 30, +60 = 60).
  // One authoritative forecastOffsetMinutes = state.timeOffset passed once to the C engine; state.time resets to 0.
  const selectForecastOffset = useCallback(
    async (offsetMinutes) => {
      clearTimeout(debounceRef.current);
      const nextOffset = Math.max(0, Number(offsetMinutes) || 0);
      dispatch({ type: 'SET_PLAYING', playing: false });
      dispatch({ type: 'SET_TIME_OFFSET', timeOffset: nextOffset });
      dispatch({ type: 'SET_TIME', time: 0 });
      if (state.floods.length > 0 || state.evacs.length > 0 || state.evacActive || state.fromZone) {
        await executePlan(nextOffset, true);
      }
      addToast(
        nextOffset === 0 ? 'Forecast set to NOW (+0 min)' : `Forecast set to +${nextOffset} min`,
        'info'
      );
    },
    [state.floods.length, state.evacs.length, state.evacActive, state.fromZone, executePlan, addToast]
  );

  const flushQueue = useCallback(async () => {
    const queued = await getPendingReports();
    dispatch({ type: 'SET_PENDING_REPORTS', count: queued.length });
    if (!queued.length) return;

    let synced = 0;
    let anyBlocked = false;
    let latestBlockedEdges = null;
    for (const item of queued) {
      try {
        const res = await reportFloodedRoad({
          u: item.u,
          v: item.v,
          time: item.time,
          client_report_id: item.client_report_id,
        });
        await removePendingReport(item.client_report_id);
        dispatch({
          type: 'SET_REPORTS',
          reports: res.reports,
          blockedEdges: res.blocked_edges,
        });
        if (res.blocked) {
          anyBlocked = true;
          latestBlockedEdges = res.blocked_edges;
        }
        synced++;
      } catch {
        break; // Backend still unreachable; keep remaining reports PENDING
      }
    }
    const remaining = await getPendingReports();
    dispatch({ type: 'SET_PENDING_REPORTS', count: remaining.length });
    if (synced > 0) {
      addToast(`Synced ${synced} queued road report(s) to backend`, 'info');
    }
    if (anyBlocked && latestBlockedEdges) {
      clearPlanCache();
      lastPlanKeyRef.current = '';
      await executePlan(null, false, latestBlockedEdges);
      fetchBridges()
        .then((bData) =>
          dispatch({
            type: 'SET_BRIDGES',
            bridges: bData.bridges || [],
            execTimeUs: bData.exec_time_us,
          })
        )
        .catch(() => {});
    }
  }, [addToast, executePlan]);

  // Independent /health probe (does not rely solely on navigator.onLine)
  useEffect(() => {
    let active = true;
    const probe = async () => {
      try {
        const h = await checkHealth();
        if (!active) return;
        dispatch({
          type: 'SET_HEALTH',
          backendAvailable: Boolean(h?.ok),
          engineAvailable: Boolean(h?.engine_available),
        });
        if (h?.ok) {
          flushQueue();
        }
      } catch {
        if (!active) return;
        dispatch({
          type: 'SET_HEALTH',
          backendAvailable: false,
          engineAvailable: false,
        });
      }
    };
    probe();
    const id = setInterval(probe, 20000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [flushQueue]);

  // Citizen Road Flood Reporting (POST /report with IndexedDB PENDING queue fallback)
  const submitRoadReport = useCallback(
    async (u, v) => {
      const client_report_id = `rpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const minute = state.timeOffset + state.time;
      const instant = state.instantClose;
      try {
        const res = await reportFloodedRoad({ u, v, time: minute, client_report_id, instant });
        dispatch({
          type: 'SET_REPORTS',
          reports: res.reports,
          blockedEdges: res.blocked_edges,
        });
        dispatch({ type: 'SET_HEALTH', backendAvailable: true, engineAvailable: true });
        if (res.blocked) {
          // Strictly invalidate all cached routes whenever a closure changes
          clearPlanCache();
          lastPlanKeyRef.current = '';

          // Check whether the closed edge (u, v) lies on the currently selected route
          const prevRoute = state.plan?.routes?.[state.selectedRouteIdx || 0] || state.plan?.routes?.[0] || null;
          const idByName = {};
          for (const z of state.zones) idByName[z.name] = z.id;
          let wasOnRoute = false;
          if (prevRoute?.path?.length >= 2) {
            for (let i = 0; i + 1 < prevRoute.path.length; i++) {
              const a = idByName[prevRoute.path[i]];
              const b = idByName[prevRoute.path[i + 1]];
              if ((a === u && b === v) || (a === v && b === u)) {
                wasOnRoute = true;
                break;
              }
            }
          }

          addToast(
            instant
              ? `Road (${u}-${v}) flagged flooded immediately — recalculating route…`
              : `Road (${u}-${v}) reached ${res.count} unique reports — COMMUNITY-REPORTED FLOODED! Recalculating route…`,
            'error'
          );

          // Immediately clear the old invalid route from the map while recalculating
          if (wasOnRoute && state.plan) {
            dispatch({
              type: 'SET_PLAN',
              plan: { ...state.plan, routes: [], blocked_edges: res.blocked_edges },
              resetTimeline: false,
            });
          }

          const updatedPlan = await executePlan(null, false, res.blocked_edges);
          if (updatedPlan) {
            if (!updatedPlan.routes?.length) {
              dispatch({
                type: 'SET_CLOSURE_NOTICE',
                notice: {
                  tone: 'red',
                  text: `NO VALID ROUTE AVAILABLE after closing road (${u}–${v}).`,
                },
              });
            } else if (wasOnRoute) {
              dispatch({
                type: 'SET_CLOSURE_NOTICE',
                notice: {
                  tone: 'amber',
                  text: `Route updated to avoid closed road (${u}–${v}).`,
                },
              });
            } else {
              dispatch({
                type: 'SET_CLOSURE_NOTICE',
                notice: {
                  tone: 'info',
                  text: 'The reported road closure does not affect this route.',
                },
              });
            }
          }

          fetchBridges()
            .then((bData) =>
              dispatch({
                type: 'SET_BRIDGES',
                bridges: bData.bridges || [],
                execTimeUs: bData.exec_time_us,
              })
            )
            .catch(() => {});
        } else if (res.duplicate) {
          addToast(`Already reported by this browser — Community reports received: ${res.count}/6`, 'info');
        } else {
          addToast(`Report submitted — Community reports received: ${res.count}/6`, 'warn');
        }
      } catch {
        await enqueueReport({ u, v, time: minute, client_report_id });
        const queued = await getPendingReports();
        dispatch({ type: 'SET_PENDING_REPORTS', count: queued.length });
        dispatch({ type: 'SET_HEALTH', backendAvailable: false, engineAvailable: false });
        addToast(`Backend unavailable — report saved PENDING (${queued.length} queued)`, 'warn');
      }
    },
    [
      state.timeOffset,
      state.time,
      state.instantClose,
      state.plan,
      state.selectedRouteIdx,
      state.zones,
      addToast,
      executePlan,
    ]
  );

  // Deterministic Sensor Feed in Command Mode:
  // Derived from the C engine's flood_times relative to the current timeline minute,
  // or clearly badged as a dry Simulated Sensor Feed baseline when no flood is active.
  useEffect(() => {
    if (!state.liveFeed || !state.zones.length) return;
    const id = setInterval(() => {
      const ft = state.plan?.flood_times;
      const ftEntries = ft ? Object.entries(ft) : [];
      if (ftEntries.length > 0) {
        const sorted = ftEntries.sort((a, b) => a[1] - b[1]);
        const idx = feedCursorRef.current % Math.min(sorted.length, 12);
        feedCursorRef.current += 1;
        const [zoneName, eta] = sorted[idx];
        const delta = state.time - eta;
        const waterCm =
          delta >= 0
            ? Math.min(120, Math.round(15 + delta * 3.5))
            : delta > -10
            ? Math.max(0, Math.round(10 + delta))
            : 0;
        const statusTag = delta >= 0 ? 'flooded' : delta > -10 ? 'rising' : 'dry';
        dispatch({
          type: 'PUSH_FEED_EVENT',
          isSensor: true,
          event: {
            id: `${Date.now()}-${idx}`,
            text: `${cleanZoneName(zoneName)}: ${waterCm} cm (${statusTag}, T=${Math.round(state.time)}m)`,
            source: 'engine',
            time: new Date().toLocaleTimeString(),
          },
        });
      } else {
        dispatch({
          type: 'PUSH_FEED_EVENT',
          isSensor: true,
          event: {
            id: Date.now(),
            text: 'Simulated Sensor Feed: 0 cm (no active flood)',
            source: 'simulated',
            time: new Date().toLocaleTimeString(),
          },
        });
      }
    }, 4000);
    return () => clearInterval(id);
  }, [state.liveFeed, state.zones.length, state.plan, state.time, dispatch]);

  // Debounced (300ms) automatic re-run when user dot is dragged or flood/time changes,
  // skipping duplicate calls when the exact same key was already executed.
  useEffect(() => {
    if (!state.evacActive) return;
    const destArg = state.destMode === 'custom' && state.destZone ? state.destZone : '';
    const key = `${state.fromZone}|${destArg}|${state.floods.join(',')}|${state.evacs.join(',')}|${state.timeOffset}|${Object.keys(state.blockedEdges || {}).sort().join(',')}`;
    if (key === lastPlanKeyRef.current) return;
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      executePlan(null, false);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [state.evacActive, state.fromZone, state.destMode, state.destZone, state.floods, state.evacs, state.timeOffset, state.blockedEdges, executePlan]);

  const handleReset = useCallback(async () => {
    if (state.resetting) return;
    clearTimeout(debounceRef.current);
    dispatch({ type: 'SET_RESETTING', resetting: true });
    try {
      await resetReports();
      clearPlanCache();
      await clearPendingReports();
      dispatch({ type: 'SET_PENDING_REPORTS', count: 0 });
      lastPlanKeyRef.current = '';
      dispatch({ type: 'RESET' });
      // Refresh cached bridge state against the cleared backend graph
      fetchBridges().catch(() => {});
      addToast('Scenario & backend state reset', 'info');
    } catch (err) {
      dispatch({ type: 'SET_RESETTING', resetting: false });
      addToast(`Reset failed: ${err.message}`, 'error');
    }
  }, [state.resetting, addToast]);

  const nextHour = useCallback(() => {
    clearTimeout(debounceRef.current);
    const nextOffset = state.timeOffset + 60;
    dispatch({ type: 'ADVANCE_HOUR' });
    addToast(`Forecast advanced to +${nextOffset} min (timeline reset to +0m relative)`, 'info');
    if (state.floods.length > 0 || state.evacs.length > 0 || state.evacActive) {
      executePlan(nextOffset, true);
    }
  }, [state.timeOffset, state.floods.length, state.evacs.length, state.evacActive, executePlan, addToast]);

  const isPhone = layoutMode === 'phone';
  const isTablet = layoutMode === 'tablet';
  const isPhoneLandscape = layoutMode === 'phone-landscape';

  const sidebarWidthCls =
    layoutMode === 'desktop'
      ? 'w-[360px]'
      : layoutMode === 'tablet'
      ? 'w-[320px]'
      : 'w-[290px]';

  const userAirlift = Boolean(state.fromZone && state.plan?.airlift?.includes(state.fromZone));
  const userRoute = state.fromZone && state.plan?.routes
    ? state.plan.routes.find((r) => r.from === state.fromZone) || state.plan.routes[0]
    : null;
  const userFloodEta =
    state.fromZone && state.plan?.flood_times?.[state.fromZone] !== undefined
      ? Math.max(0, state.plan.flood_times[state.fromZone] - state.time)
      : null;

  const sheetHeight =
    sheetSnap === 'full' ? '88dvh' : sheetSnap === 'half' ? '52dvh' : userRoute || userAirlift ? '176px' : '138px';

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
        switchToSimulatedGps,
        triggerBridges,
        triggerEvacuateMe,
        replayConvoy,
        runExamDemo,
        demoSetStage,
        demoToggleAuto,
        demoTogglePause,
        demoReplay,
        exitGuidedDemo,
        selectPreset,
        selectForecastOffset,
        submitRoadReport,
        handleReset,
        nextHour,
        sheetSnap,
        setSheetSnap,
      }}
    >
      <div
        data-theme={state.theme}
        className={`relative h-[100dvh] w-screen overflow-hidden ${
          state.theme === 'dark' ? 'bg-[#0d1117] text-[#e6edf3]' : 'bg-[#f3f4f6] text-[#1f2328]'
        }`}
      >
        {/* Global Emergency Operations Header */}
        <GlobalHeader />

        {/* Map stays mounted once across all layout changes */}
        <MapCanvas />

        {/* Proper Loading / Error State while map data loads */}
        {(state.mapLoading || state.mapError) && (
          <div className="fixed inset-0 z-[600] flex items-center justify-center bg-[#0b1020]/88 backdrop-blur-sm">
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-700/80 bg-slate-900/95 px-6 py-5 text-center shadow-2xl">
              {state.mapLoading ? (
                <>
                  <span className="h-8 w-8 animate-spin rounded-full border-2 border-cyan-400/30 border-t-cyan-400" />
                  <div className="text-sm font-semibold text-slate-100">
                    Loading Bengaluru road network…
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Silk Board – HSR Layout – Koramangala – Bellandur
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm font-semibold text-red-300">
                    Unable to load map data
                  </div>
                  <div className="max-w-xs text-xs text-slate-400">{state.mapError}</div>
                </>
              )}
            </div>
          </div>
        )}

        {/* PHONE PORTRAIT: Dedicated Mobile Emergency Mode (Full-Screen Map + Bottom Sheet) */}
        {isPhone ? (
          <>
            <motion.div
              animate={{ height: sheetHeight }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
              className={`fixed inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden rounded-t-2xl border-t shadow-[0_-8px_28px_rgba(0,0,0,0.35)] backdrop-blur-xl ${
                state.theme === 'dark'
                  ? 'border-[#30363d] bg-[#161b22]/97 text-[#e6edf3]'
                  : 'border-[#d0d7de] bg-white/98 text-[#1f2328]'
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  setSheetSnap((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'))
                }
                onTouchStart={onHandleTouchStart}
                onTouchEnd={onHandleTouchEnd}
                aria-label="Drag or tap to resize emergency sheet"
                className="flex min-h-[40px] w-full shrink-0 flex-col items-center justify-center gap-1 px-4 pt-1.5"
              >
                <span className="h-1.5 w-11 rounded-full bg-slate-500/60" />
                <div className="flex w-full items-center justify-between gap-2 text-[11px] font-semibold">
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        state.gpsMode === 'live' ? 'bg-emerald-500' : 'bg-teal-500'
                      }`}
                    />
                    <span className="truncate">
                      {state.gpsMode === 'live' ? 'Live GPS' : 'Sim GPS'}:{' '}
                      {state.fromZone ? cleanZoneName(state.fromZone) : 'Locating…'}
                    </span>
                  </span>
                  <span className="shrink-0 text-teal-500">
                    {sheetSnap === 'full' ? 'Collapse ↓' : 'Details ↑'}
                  </span>
                </div>
              </button>

              {sheetSnap === 'peek' ? (
                <div className="space-y-2 px-3 pb-2.5">
                  {userAirlift && (
                    <div className="rounded-lg border border-red-500/50 bg-red-500/15 px-2.5 py-1 text-[11px] font-bold text-red-500">
                      AIRLIFT REQUIRED — No safe shelter reachable
                    </div>
                  )}
                  {!userAirlift && userRoute && (
                    <div className="grid grid-cols-3 gap-1.5 text-center text-[10px]">
                      <div className={`rounded-md border px-1.5 py-1 ${state.theme === 'dark' ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-[#f6f8fa]'}`}>
                        <div className="opacity-70">Shelter</div>
                        <div className="truncate font-bold text-emerald-500">
                          {cleanZoneName(userRoute.to_shelter)}
                        </div>
                      </div>
                      <div className={`rounded-md border px-1.5 py-1 ${state.theme === 'dark' ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-[#f6f8fa]'}`}>
                        <div className="opacity-70">Travel</div>
                        <div className="font-mono font-bold text-teal-500">
                          {userRoute.time_min.toFixed(1)} min
                        </div>
                      </div>
                      <div className={`rounded-md border px-1.5 py-1 ${state.theme === 'dark' ? 'border-[#30363d] bg-[#0d1117]' : 'border-[#d0d7de] bg-[#f6f8fa]'}`}>
                        <div className="opacity-70">Margin</div>
                        <div
                          className={`font-mono font-bold ${
                            userRoute.slack_min === null || userRoute.slack_min >= 5
                              ? 'text-emerald-500'
                              : userRoute.slack_min >= 1
                              ? 'text-amber-500'
                              : 'text-red-500'
                          }`}
                        >
                          {userRoute.slack_min === null
                            ? 'Dry'
                            : userRoute.slack_min < 1
                            ? `${Math.max(0, Math.round(userRoute.slack_min * 60))}s`
                            : `${userRoute.slack_min.toFixed(1)}m`}
                        </div>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={triggerEvacuateMe}
                    disabled={state.loading}
                    className="min-h-[46px] w-full rounded-lg bg-teal-600 px-4 text-sm font-bold text-white transition hover:bg-teal-700 disabled:opacity-60"
                  >
                    {state.loading
                      ? 'Finding Safest Route…'
                      : userFloodEta !== null && userFloodEta < 15
                      ? `Find Safest Route · Flood in ${Math.ceil(userFloodEta)}m`
                      : 'Find Safest Route'}
                  </button>
                </div>
              ) : (
                <div className="map-scroll flex min-h-0 flex-1 flex-col gap-2.5 px-3 pb-3">
                  {/* Independent 6-Dimension Connection Status Strip */}
                  <div
                    className={`grid grid-cols-3 gap-1 rounded-lg border p-2 text-[9.5px] ${
                      state.theme === 'dark'
                        ? 'border-[#30363d] bg-[#0d1117]/80'
                        : 'border-[#d0d7de] bg-[#f6f8fa]'
                    }`}
                  >
                    <div>
                      <div className="opacity-65">Internet</div>
                      <div className={`font-bold ${state.online ? 'text-emerald-500' : 'text-amber-500'}`}>
                        {state.online ? 'ONLINE' : 'OFFLINE'}
                      </div>
                    </div>
                    <div>
                      <div className="opacity-65">Backend</div>
                      <div className={`font-bold ${state.backendAvailable ? 'text-emerald-500' : 'text-red-500'}`}>
                        {state.backendAvailable ? 'OK' : 'DOWN'}
                      </div>
                    </div>
                    <div>
                      <div className="opacity-65">C Engine</div>
                      <div className={`font-bold ${state.engineAvailable ? 'text-emerald-500' : 'text-red-500'}`}>
                        {state.engineAvailable ? 'READY' : 'MISSING'}
                      </div>
                    </div>
                    <div>
                      <div className="opacity-65">GPS</div>
                      <div className="font-bold text-teal-500">
                        {state.gpsMode === 'live' ? 'REAL' : 'SIMULATED'}
                      </div>
                    </div>
                    <div>
                      <div className="opacity-65">Map Tiles</div>
                      <div className="font-bold">
                        {state.tilesEnabled && state.online ? 'OSM LIVE' : 'GRID'}
                      </div>
                    </div>
                    <div>
                      <div className="opacity-65">Sync</div>
                      <div className={`font-bold ${state.pendingReportsCount > 0 ? 'text-amber-500' : 'text-emerald-500'}`}>
                        {state.pendingReportsCount > 0 ? `PEND (${state.pendingReportsCount})` : 'SYNCED'}
                      </div>
                    </div>
                  </div>
                  <SectionNav compact />
                  <TimelineSheetRow />
                  <Toolbar />
                  <TelemetryPanel isMobileSheet />
                </div>
              )}
            </motion.div>
          </>
        ) : (
          /* DESKTOP (360px collapsible), TABLET (320px collapsible), PHONE LANDSCAPE (290px) */
          <div
            style={{
              top: isPhoneLandscape ? '54px' : '58px',
              bottom: isPhoneLandscape ? '8px' : '14px',
              left: isPhoneLandscape ? '8px' : '12px',
            }}
            className={`pointer-events-none fixed z-20 flex max-h-[calc(100dvh-66px)] flex-col gap-2 transition-transform duration-300 ${sidebarWidthCls} ${
              (isTablet || layoutMode === 'desktop') && tabletCollapsed
                ? '-translate-x-[calc(100%+12px)]'
                : 'translate-x-0'
            }`}
          >
            {(isTablet || layoutMode === 'desktop') && (
              <button
                type="button"
                onClick={() => setTabletCollapsed((c) => !c)}
                title={tabletCollapsed ? 'Expand operations panel' : 'Collapse operations panel'}
                aria-label={tabletCollapsed ? 'Expand operations panel' : 'Collapse operations panel'}
                className={`pointer-events-auto absolute top-2 -right-9 flex h-8 w-8 items-center justify-center rounded-md border text-xs font-bold shadow-sm backdrop-blur-md ${
                  state.theme === 'dark'
                    ? 'border-[#30363d] bg-[#161b22]/96 text-[#c9d1d9] hover:bg-[#1f2630]'
                    : 'border-[#d0d7de] bg-white/96 text-[#24292f] hover:bg-[#f3f4f6]'
                }`}
              >
                {tabletCollapsed ? '›' : '‹'}
              </button>
            )}
            <SectionNav />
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
