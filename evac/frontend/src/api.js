const CACHE_MAP_KEY = 'evac_cache_map_v1';
const CACHE_PLAN_KEY = 'evac_cache_plan_v2';
const CACHE_BRIDGES_KEY = 'evac_cache_bridges_v1';

export function buildScenarioKey({ floods = [], evac = [], dest = '', time = 0, blocked = [] }) {
  const f = [...floods].sort().join(',');
  const e = [...evac].sort().join(',');
  const b = [...blocked].sort().join(',');
  return `${f}|${e}|${dest || ''}|${Number(time) || 0}|${b}`;
}

async function requestJson(url, options = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (err) {
    const netErr = new Error(`Unable to reach backend (${url}): ${err.message || 'network error'}`, {
      cause: err,
    });
    netErr.isNetworkError = true;
    throw netErr;
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Invalid JSON response from ${url} (${res.status})`);
  }
  if (!res.ok || data?.error) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

// Offline static map caching (kept strictly separate from evacuation-plan caching)
export async function fetchMap() {
  try {
    const data = await requestJson('/map');
    try {
      localStorage.setItem(CACHE_MAP_KEY, JSON.stringify({ data, savedAt: Date.now() }));
    } catch {
      // ignore quota errors
    }
    return { ...data, _fromCache: false };
  } catch (err) {
    const raw = localStorage.getItem(CACHE_MAP_KEY);
    if (raw) {
      const cached = JSON.parse(raw);
      return { ...cached.data, _fromCache: true, _savedAt: cached.savedAt };
    }
    throw err;
  }
}

export async function fetchBridges() {
  try {
    const data = await requestJson('/bridges');
    try {
      localStorage.setItem(CACHE_BRIDGES_KEY, JSON.stringify({ data, savedAt: Date.now() }));
    } catch {
      // ignore quota errors
    }
    return { ...data, _fromCache: false };
  } catch (err) {
    if (err.isNetworkError) {
      const raw = localStorage.getItem(CACHE_BRIDGES_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        return { ...cached.data, _fromCache: true, _savedAt: cached.savedAt };
      }
    }
    throw err;
  }
}

export function fetchBridgeInfrastructure() {
  return requestJson('/bridges/infrastructure');
}

export function checkHealth() {
  return requestJson('/health');
}

// Cached plans are keyed by scenario parameters and ONLY used as a fallback on network/offline
// failures (never on HTTP 4xx/5xx server errors).
export async function runEvacPlan({ floods = [], evac = [], dest = null, time = 0, blocked = [] }) {
  const scenarioKey = buildScenarioKey({ floods, evac, dest, time, blocked });
  try {
    const body = { floods, evac, time };
    if (dest) body.dest = dest;
    const data = await requestJson('/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      const rawMap = localStorage.getItem(CACHE_PLAN_KEY);
      const cacheMap = rawMap ? JSON.parse(rawMap) : {};
      const nextMap = typeof cacheMap === 'object' && cacheMap !== null ? cacheMap : {};
      nextMap[scenarioKey] = { data, savedAt: Date.now() };
      // Keep cache bounded to the 10 most recent scenarios
      const keys = Object.keys(nextMap);
      if (keys.length > 10) {
        keys
          .sort((a, b) => (nextMap[a]?.savedAt || 0) - (nextMap[b]?.savedAt || 0))
          .slice(0, keys.length - 10)
          .forEach((k) => delete nextMap[k]);
      }
      localStorage.setItem(CACHE_PLAN_KEY, JSON.stringify(nextMap));
    } catch {
      // ignore quota errors
    }
    return { ...data, _fromCache: false, _scenarioKey: scenarioKey };
  } catch (err) {
    if (err.isNetworkError) {
      try {
        const rawMap = localStorage.getItem(CACHE_PLAN_KEY);
        const cacheMap = rawMap ? JSON.parse(rawMap) : {};
        const entry = cacheMap?.[scenarioKey];
        if (entry?.data) {
          return {
            ...entry.data,
            _fromCache: true,
            _savedAt: entry.savedAt,
            _scenarioKey: scenarioKey,
          };
        }
      } catch {
        // ignore corrupt cache
      }
    }
    throw err;
  }
}

export function runPointToPointRoute({
  origin = null,
  origin_latlng = null,
  dest = null,
  dest_latlng = null,
  floods = [],
  time = 0,
  max_snap_m = 250,
}) {
  const body = { floods, time, max_snap_m };
  if (origin) body.origin = origin;
  else if (origin_latlng) body.origin_latlng = origin_latlng;
  if (dest) body.dest = dest;
  else if (dest_latlng) body.dest_latlng = dest_latlng;
  return requestJson('/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function clearPlanCache() {
  try {
    localStorage.removeItem(CACHE_PLAN_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getOrCreateClientId() {
  const key = 'evac_client_id_v1';
  try {
    let cid = localStorage.getItem(key);
    if (!cid) {
      cid = `client-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, cid);
    }
    return cid;
  } catch {
    return `client-anon`;
  }
}

export function reportFloodedRoad({ u, v, time, client_report_id, client_id = null, instant = false }) {
  return requestJson('/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      u,
      v,
      time,
      client_report_id,
      client_id: client_id || getOrCreateClientId(),
      instant,
    }),
  });
}

export function resetReports() {
  return requestJson('/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
}

export function resetBackendState() {
  return resetReports();
}

const CACHE_ALERTS_KEY = 'evac_cache_alerts_v1';

export async function fetchAlerts() {
  try {
    const data = await requestJson('/alerts');
    try {
      localStorage.setItem(CACHE_ALERTS_KEY, JSON.stringify({ data, savedAt: Date.now() }));
    } catch {
      // ignore quota errors
    }
    return { ...data, _fromCache: false, _savedAt: Date.now() };
  } catch (err) {
    if (err.isNetworkError) {
      const raw = localStorage.getItem(CACHE_ALERTS_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        return { ...cached.data, _fromCache: true, _savedAt: cached.savedAt };
      }
    }
    throw err;
  }
}

export function triggerDemoAgaraAlert(applyClosures = true) {
  return requestJson('/alerts/demo/agara', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apply_closures: applyClosures }),
  });
}

export function seedThreeDemoAlerts(applyClosures = true) {
  return requestJson('/alerts/demo/seed-three', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apply_closures: applyClosures }),
  });
}

export function publishOfficialAlert({
  id = null,
  title,
  message,
  severity = 'WARNING',
  scope = 'locality',
  area = 'Bengaluru',
  lat = null,
  lng = null,
  closed_edges = [],
  apply_closures = false,
  expires_minutes = 120,
  authorityToken = 'evac-demo-authority-local-key',
}) {
  const body = {
    issuer_id: 'sim-bbmp-ddma',
    authority_token: authorityToken,
    title,
    message,
    severity,
    scope,
    area,
    lat,
    lng,
    closed_edges,
    apply_closures,
    expires_minutes,
  };
  if (id) body.id = id;
  return requestJson('/alerts/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function updateOfficialAlert({ id, message, severity, title, authorityToken = 'evac-demo-authority-local-key' }) {
  return requestJson('/alerts/update', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      issuer_id: 'sim-bbmp-ddma',
      authority_token: authorityToken,
      title,
      message,
      severity,
    }),
  });
}

export function withdrawOfficialAlert({ id, reason, authorityToken = 'evac-demo-authority-local-key' }) {
  return requestJson('/alerts/withdraw', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id,
      issuer_id: 'sim-bbmp-ddma',
      authority_token: authorityToken,
      reason,
    }),
  });
}
