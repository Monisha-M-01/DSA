// Single source of truth for displaying route distance, travel time, and safety margin
// identically across the map label, route selector list, decision panel, and guided demo.

export function getAuthoritativeDistanceM(route, fallbackMeters = 0) {
  if (route && typeof route.distance_m === 'number' && Number.isFinite(route.distance_m) && route.distance_m >= 0) {
    return route.distance_m;
  }
  return Number.isFinite(fallbackMeters) && fallbackMeters >= 0 ? fallbackMeters : 0;
}

export function formatDistanceKm(distanceM) {
  const m = Number.isFinite(distanceM) && distanceM >= 0 ? distanceM : 0;
  return `${(m / 1000).toFixed(2)} km`;
}

export function formatTravelTimeMin(timeMin) {
  const t = Number.isFinite(timeMin) && timeMin >= 0 ? timeMin : 0;
  return `${t.toFixed(1)} min`;
}

export function formatSafetyMargin(slackMin, hasActiveFlood) {
  if (!hasActiveFlood || slackMin === null || slackMin === undefined) {
    return hasActiveFlood ? 'Clear (no conflict)' : 'DRY CONDITIONS';
  }
  if (slackMin <= 0) return '0 sec';
  if (slackMin < 1) return `${Math.round(slackMin * 60)} sec`;
  return `${slackMin.toFixed(1)} min`;
}
