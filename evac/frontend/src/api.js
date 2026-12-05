const CACHE_MAP_KEY = 'evac_cache_map_v1';
const CACHE_PLAN_KEY = 'evac_cache_plan_v1';

async function requestJson(url, options = {}) {
  const res = await fetch(url, options);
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

export function fetchBridges() {
  return requestJson('/bridges');
}

export async function runEvacPlan({ floods, evac, time }) {
  try {
    const data = await requestJson('/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ floods, evac, time }),
    });
    try {
      localStorage.setItem(CACHE_PLAN_KEY, JSON.stringify({ data, savedAt: Date.now() }));
    } catch {
      // ignore quota errors
    }
    return { ...data, _fromCache: false };
  } catch (err) {
    const raw = localStorage.getItem(CACHE_PLAN_KEY);
    if (raw) {
      const cached = JSON.parse(raw);
      return { ...cached.data, _fromCache: true, _savedAt: cached.savedAt };
    }
    throw err;
  }
}

export function reportFloodedRoad({ u, v, time }) {
  return requestJson('/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ u, v, time }),
  });
}
