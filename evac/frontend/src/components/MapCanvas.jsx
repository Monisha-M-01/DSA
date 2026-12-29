import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { cleanZoneName, snapToNearestNode, useEvac } from '../App';
import { formatDistanceKm, formatTravelTimeMin, getAuthoritativeDistanceM } from '../routeFormat';

const userGpsIconDesktop = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:26px;height:26px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;inset:0;border-radius:50%;border:2px solid rgba(37,99,235,0.55);animation:ping 2s cubic-bezier(0,0,0.2,1) infinite;"></span>
    <span style="width:20px;height:20px;border-radius:50%;background:#2563eb;color:#ffffff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #ffffff;box-shadow:0 1px 5px rgba(0,0,0,0.4);">A</span>
  </div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

const userGpsIconTouch = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;inset:0;border-radius:50%;border:2.5px solid rgba(37,99,235,0.55);animation:ping 2s cubic-bezier(0,0,0.2,1) infinite;"></span>
    <span style="width:24px;height:24px;border-radius:50%;background:#2563eb;color:#ffffff;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2.5px solid #ffffff;box-shadow:0 1px 5px rgba(0,0,0,0.4);">A</span>
  </div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
});

const floodSourceIcon = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:24px;height:24px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;width:30px;height:30px;border-radius:50%;border:2px solid rgba(220,38,38,0.6);animation:ping 2.2s cubic-bezier(0,0,0.2,1) infinite;"></span>
    <span style="position:absolute;width:22px;height:22px;border-radius:50%;background:rgba(220,38,38,0.25);"></span>
    <span style="width:11px;height:11px;border-radius:50%;background:#dc2626;border:2px solid #fee2e2;box-shadow:0 1px 4px rgba(15,23,42,0.45);"></span>
  </div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

const atRiskIcon = (isFlooded) =>
  L.divIcon({
    className: '',
    html: `<div style="width:16px;height:16px;border-radius:50%;background:${isFlooded ? '#dc2626' : '#f59e0b'};border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.4);"></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });

const shelterCircleIcon = (isAssigned) =>
  L.divIcon({
    className: '',
    html: `<div style="position:relative;width:${isAssigned ? 26 : 22}px;height:${isAssigned ? 26 : 22}px;display:flex;align-items:center;justify-content:center;">
      <span style="position:absolute;inset:0;border-radius:50%;border:2px solid ${isAssigned ? '#22c55e' : 'rgba(22,163,74,0.45)'};background:rgba(22,163,74,0.16);"></span>
      <span style="width:${isAssigned ? 14 : 11}px;height:${isAssigned ? 14 : 11}px;border-radius:50%;background:#16a34a;border:2.5px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.35);"></span>
    </div>`,
    iconSize: [isAssigned ? 26 : 22, isAssigned ? 26 : 22],
    iconAnchor: [isAssigned ? 13 : 11, isAssigned ? 13 : 11],
  });

const destPinIcon = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:26px;height:26px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;inset:0;border-radius:50%;border:2px solid rgba(2,132,199,0.55);background:rgba(2,132,199,0.18);"></span>
    <span style="width:20px;height:20px;border-radius:50%;background:#0284c7;color:#ffffff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;border:2px solid #ffffff;box-shadow:0 1px 5px rgba(0,0,0,0.4);">B</span>
  </div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

const bridgeCircleIcon = (rank) =>
  L.divIcon({
    className: '',
    html: `<div style="width:20px;height:20px;border-radius:50%;background:#eab308;color:#111827;border:2px solid #ffffff;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,0.4);">${rank}</div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });

const DEFAULT_CENTER = [12.922404, 77.639122];
const INITIAL_ZOOM = 14;
const MIN_ALLOWED_ZOOM = 13;
const MAX_ALLOWED_ZOOM = 19;
const MAX_BOUNDS_PAD_RATIO = 0.28;
const canvasRenderer = L.canvas({ padding: 0.5 });

const TIER1_CLASSES = new Set([
  'motorway',
  'motorway_link',
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
]);
const TERTIARY_CLASSES = new Set(['tertiary', 'tertiary_link']);

function getLayoutPadding(layoutMode, tabletCollapsed) {
  if (layoutMode === 'desktop') {
    return { paddingTopLeft: [tabletCollapsed ? 32 : 388, 64], paddingBottomRight: [80, 72] };
  }
  if (layoutMode === 'tablet') {
    return {
      paddingTopLeft: [tabletCollapsed ? 32 : 348, 64],
      paddingBottomRight: [80, 72],
    };
  }
  if (layoutMode === 'phone-landscape') {
    return { paddingTopLeft: [324, 48], paddingBottomRight: [72, 56] };
  }
  return { paddingTopLeft: [24, 76], paddingBottomRight: [56, 152] };
}

function haversineM(a, b) {
  const R = 6371000;
  const dLat = ((b[0] - a[0]) * Math.PI) / 180;
  const dLng = ((b[1] - a[1]) * Math.PI) / 180;
  const lat1 = (a[0] * Math.PI) / 180;
  const lat2 = (b[0] * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function precomputeTicks(polyline, intervalM, startOffsetM = intervalM) {
  const out = [];
  if (!polyline || polyline.length < 2) return out;
  let dist = 0;
  let nextM = startOffsetM;
  for (let i = 0; i + 1 < polyline.length; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const d = haversineM(a, b);
    while (dist + d >= nextM && d > 0) {
      const frac = (nextM - dist) / d;
      out.push([a[0] + (b[0] - a[0]) * frac, a[1] + (b[1] - a[1]) * frac]);
      nextM += intervalM;
    }
    dist += d;
  }
  return out;
}

function roadTier(roadClass, lengthM) {
  if (TIER1_CLASSES.has(roadClass)) return 1; // Zoom 13-14: major roads
  if (TERTIARY_CLASSES.has(roadClass)) return 2; // Zoom 15: tertiary
  if (roadClass === 'residential' && lengthM >= 180) return 2; // Zoom 15: important residential
  return 3; // Zoom 16+: full local network
}

function roadStyleForZoom(tier, roadClass, zoom) {
  const zScale = Math.max(0.65, Math.min(2.0, 1 + (zoom - 14) * 0.24));
  if (tier === 1) {
    const isPrimary = roadClass.startsWith('motorway') || roadClass.startsWith('trunk') || roadClass.startsWith('primary');
    return {
      weight: (isPrimary ? 3.2 : 2.3) * zScale,
      baseOpacity: isPrimary ? 0.62 : 0.48,
      baseColor: '#64748b',
    };
  }
  if (tier === 2) {
    return {
      weight: 1.65 * zScale,
      baseOpacity: zoom >= 15 ? 0.42 : 0.28,
      baseColor: '#475569',
    };
  }
  return {
    weight: 1.0 * zScale,
    baseOpacity: zoom >= 16 ? 0.3 : 0.18,
    baseColor: '#334155',
  };
}

function buildTooltipHtml(rd, statusLabel, etaText, bridge, repCount) {
  const bridgeHtml = bridge
    ? `<div style="margin-top:2px;font-weight:600;color:#b45309">⚠ Single point of failure: cuts off ${bridge.cut_off_count} zone(s)</div>`
    : '';
  const repHtml =
    repCount > 0
      ? `<div style="margin-top:2px;font-size:11px;font-weight:600;color:#b91c1c">Citizen reports: ${repCount}/3</div>`
      : '';
  return `<div style="font-size:12px;line-height:1.35">
    <div style="font-weight:700;color:#0f172a">${rd.label}</div>
    <div style="font-size:11px;color:#334155">Status: <strong>${statusLabel}</strong> · ${etaText}</div>
    ${bridgeHtml}${repHtml}
  </div>`;
}

function ScaleControl() {
  const map = useMap();
  useEffect(() => {
    const ctrl = L.control.scale({ metric: true, imperial: false, position: 'bottomright' });
    ctrl.addTo(map);
    return () => ctrl.remove();
  }, [map]);
  return null;
}

function pointToSegmentMeters(lat, lng, a, b) {
  // Fast local equirectangular projection (accurate to <0.1% across ~3km Bengaluru grid)
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const mPerDegLat = 111132.0;
  const mPerDegLng = 111320.0 * cosLat;
  const ax = (a[1] - lng) * mPerDegLng;
  const ay = (a[0] - lat) * mPerDegLat;
  const bx = (b[1] - lng) * mPerDegLng;
  const by = (b[0] - lat) * mPerDegLat;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) return Math.hypot(ax, ay);
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function findNearestRoad(indexedRoads, lat, lng, maxMeters = 60) {
  let best = null;
  let bestD = maxMeters;
  for (let i = 0; i < indexedRoads.length; i++) {
    const rd = indexedRoads[i];
    const poly = rd.polyline;
    for (let j = 0; j + 1 < poly.length; j++) {
      const d = pointToSegmentMeters(lat, lng, poly[j], poly[j + 1]);
      if (d < bestD) {
        bestD = d;
        best = rd;
      }
    }
  }
  return best;
}

function MapInteractions({
  zones,
  indexedRoads,
  reportMode,
  pickMode,
  onPickPoint,
  onReportRoad,
  onHoverReportRoad,
  networkBounds,
  paddedMaxBounds,
  fitTrigger,
  mode,
  onSnapClick,
  onZoomChange,
  layoutMode,
  tabletCollapsed,
  zoomDeltaSeq,
}) {
  const map = useMap();
  const hasInitialFitRef = useRef(false);
  const lastFitTriggerRef = useRef(fitTrigger);
  const prevLayoutRef = useRef(layoutMode);

  const applyBoundsConstraints = useCallback(() => {
    if (!paddedMaxBounds) return;
    map.setMaxBounds(paddedMaxBounds);
    map.setMaxZoom(MAX_ALLOWED_ZOOM);
    const fitMin = map.getBoundsZoom(paddedMaxBounds, false);
    const minZ = Math.max(MIN_ALLOWED_ZOOM, Math.min(14, fitMin));
    map.setMinZoom(minZ);
    if (map.getZoom() < minZ) {
      map.setZoom(minZ, { animate: false });
    }
  }, [map, paddedMaxBounds]);

  const fitToNetwork = useCallback(
    (animate = true) => {
      if (!networkBounds) return;
      const pad = getLayoutPadding(layoutMode, tabletCollapsed);
      map.fitBounds(networkBounds, {
        ...pad,
        maxZoom: 15,
        animate,
      });
    },
    [map, networkBounds, layoutMode, tabletCollapsed]
  );

  useEffect(() => {
    if (!paddedMaxBounds) return;
    applyBoundsConstraints();
  }, [paddedMaxBounds, applyBoundsConstraints]);

  useEffect(() => {
    if (!networkBounds || hasInitialFitRef.current) return;
    hasInitialFitRef.current = true;
    lastFitTriggerRef.current = fitTrigger;
    map.invalidateSize({ animate: false });
    applyBoundsConstraints();
    fitToNetwork(false);
    onZoomChange(map.getZoom());
  }, [networkBounds, fitTrigger, map, applyBoundsConstraints, fitToNetwork, onZoomChange]);

  useEffect(() => {
    if (!networkBounds || !hasInitialFitRef.current) return;
    if (fitTrigger === lastFitTriggerRef.current) return;
    lastFitTriggerRef.current = fitTrigger;
    fitToNetwork(true);
  }, [fitTrigger, networkBounds, fitToNetwork]);

  useEffect(() => {
    const layoutChanged = prevLayoutRef.current !== layoutMode;
    prevLayoutRef.current = layoutMode;

    map.invalidateSize({ animate: false });
    const id = setTimeout(() => {
      map.invalidateSize({ animate: false });
      applyBoundsConstraints();
      if (layoutChanged && hasInitialFitRef.current && networkBounds) {
        fitToNetwork(true);
      }
    }, 260);
    return () => clearTimeout(id);
  }, [layoutMode, tabletCollapsed, map, applyBoundsConstraints, fitToNetwork, networkBounds]);

  useEffect(() => {
    const onResize = () => {
      map.invalidateSize({ animate: false });
      applyBoundsConstraints();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [map, applyBoundsConstraints]);

  useEffect(() => {
    if (zoomDeltaSeq.seq === 0) return;
    if (zoomDeltaSeq.delta > 0) map.zoomIn();
    else map.zoomOut();
  }, [zoomDeltaSeq, map]);

  useMapEvents({
    zoomend() {
      onZoomChange(map.getZoom());
    },
    mousemove(e) {
      if (!reportMode || !indexedRoads.length) {
        onHoverReportRoad(null);
        return;
      }
      const nearest = findNearestRoad(indexedRoads, e.latlng.lat, e.latlng.lng, 60);
      onHoverReportRoad(nearest);
    },
    click(e) {
      window.dispatchEvent(new CustomEvent('evac-map-tap'));
      const { lat, lng } = e.latlng;
      if (pickMode && zones.length) {
        onPickPoint(pickMode, lat, lng);
        return;
      }
      if (reportMode && indexedRoads.length) {
        const nearest = findNearestRoad(indexedRoads, lat, lng, 60);
        if (nearest) {
          onReportRoad(nearest.u, nearest.v);
        }
        return;
      }
      if (!zones.length) return;
      let best = null;
      let bestD2 = Infinity;
      for (let i = 0; i < zones.length; i++) {
        const z = zones[i];
        if (!z.lat || !z.lng) continue;
        const d2 = (z.lat - lat) ** 2 + (z.lng - lng) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = z;
        }
      }
      if (best) onSnapClick(best, mode);
    },
  });

  return null;
}

// Imperative Leaflet Canvas Road Layer:
// Replaces 2,117 React <Polyline> + 2,117 <Tooltip> components with ONE cached LayerGroup
// and ONE shared tooltip/popup instance. Only updates styles when status or zoom changes.
function RoadNetworkLayer({
  indexedRoads,
  zoom,
  floodTimes,
  timeMinute,
  bridgeMap,
  tooltipBridgeMap,
  reports,
  blockedEdges,
  reportMode,
  isTouch,
  onReportRoad,
}) {
  const map = useMap();
  const groupRef = useRef(null);
  const polyCacheRef = useRef(new Map());
  const sharedTooltipRef = useRef(null);
  const liveRef = useRef({
    floodTimes,
    timeMinute,
    bridgeMap,
    tooltipBridgeMap,
    reports,
    blockedEdges,
    reportMode,
    isTouch,
    onReportRoad,
    zoom,
  });
  useEffect(() => {
    liveRef.current = {
      floodTimes,
      timeMinute,
      bridgeMap,
      tooltipBridgeMap,
      reports,
      blockedEdges,
      reportMode,
      isTouch,
      onReportRoad,
      zoom,
    };
  }, [floodTimes, timeMinute, bridgeMap, tooltipBridgeMap, reports, blockedEdges, reportMode, isTouch, onReportRoad, zoom]);

  // Helper to compute current status & tooltip content on demand (hover/click only)
  const getRoadStatusInfo = useCallback((rd) => {
    const lv = liveRef.current;
    const bridge = lv.tooltipBridgeMap?.[rd.bKey] || lv.bridgeMap[rd.bKey];
    const repCount = lv.reports?.[rd.bKey] || 0;
    const observedFlooded = lv.blockedEdges?.[rd.bKey] !== undefined;

    let eta = Infinity;
    if (lv.floodTimes) {
      const fu = lv.floodTimes[rd.uName];
      const fv = lv.floodTimes[rd.vName];
      eta = Math.min(fu !== undefined ? fu : Infinity, fv !== undefined ? fv : Infinity);
    }
    const rem = eta - lv.timeMinute;
    const isFlooded = observedFlooded || (lv.floodTimes && rem <= 0);
    const isSoon = !isFlooded && lv.floodTimes && rem > 0 && rem < 10;

    const statusLabel = isFlooded
      ? 'Modelled flooded / blocked'
      : isSoon
        ? 'Flood expected (modelled)'
        : bridge
          ? 'Critical graph link (hypothetical)'
          : 'OPEN / NO MODELLED HAZARD';
    const etaText = observedFlooded
      ? `Blocked / community-reported (${repCount} reports)`
      : isFinite(eta)
        ? rem <= 0
          ? `Modelled flooded (estimate: ${Math.abs(Math.round(rem))}m ago)`
          : `Modelled flood estimate: +${Math.ceil(rem)} min`
        : 'OPEN / NO MODELLED HAZARD';

    return { bridge, repCount, isFlooded, isSoon, statusLabel, etaText };
  }, []);

  // Initialize LayerGroup & shared tooltip once
  useEffect(() => {
    const group = L.layerGroup().addTo(map);
    const tip = L.tooltip({ sticky: false, direction: 'top', opacity: 0.96 });
    groupRef.current = group;
    sharedTooltipRef.current = tip;

    const cache = polyCacheRef.current;
    return () => {
      map.closeTooltip(tip);
      group.clearLayers();
      group.remove();
      cache.clear();
      groupRef.current = null;
      sharedTooltipRef.current = null;
    };
  }, [map]);

  // Create cached L.Polyline instances only when indexedRoads changes
  useEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    group.clearLayers();
    polyCacheRef.current.clear();

    for (let i = 0; i < indexedRoads.length; i++) {
      const rd = indexedRoads[i];
      const poly = L.polyline(rd.polyline, {
        renderer: canvasRenderer,
        color: '#64748b',
        weight: 2,
        opacity: 0.48,
        interactive: true,
      });

      poly.on('mouseover', (e) => {
        if (liveRef.current.isTouch || !sharedTooltipRef.current) return;
        const lv = liveRef.current;
        const info = getRoadStatusInfo(rd);
        // Show detailed tooltip for highlighted roads always, or any road at zoom >= 14
        if (
          lv.zoom < 14 &&
          !info.bridge &&
          !info.isFlooded &&
          !info.isSoon &&
          info.repCount === 0
        ) {
          return;
        }
        sharedTooltipRef.current
          .setLatLng(e.latlng)
          .setContent(buildTooltipHtml(rd, info.statusLabel, info.etaText, info.bridge, info.repCount));
        sharedTooltipRef.current.addTo(map);
      });

      poly.on('mousemove', (e) => {
        if (liveRef.current.isTouch || !sharedTooltipRef.current) return;
        if (map.hasLayer(sharedTooltipRef.current)) {
          sharedTooltipRef.current.setLatLng(e.latlng);
        }
      });

      poly.on('mouseout', () => {
        if (sharedTooltipRef.current && map.hasLayer(sharedTooltipRef.current)) {
          sharedTooltipRef.current.remove();
        }
      });

      poly.on('click', (e) => {
        const lv = liveRef.current;
        if (lv.reportMode) {
          L.DomEvent.stopPropagation(e);
          lv.onReportRoad(rd.u, rd.v);
          return;
        }
        if (lv.isTouch && sharedTooltipRef.current) {
          L.DomEvent.stopPropagation(e);
          const info = getRoadStatusInfo(rd);
          sharedTooltipRef.current
            .setLatLng(e.latlng)
            .setContent(buildTooltipHtml(rd, info.statusLabel, info.etaText, info.bridge, info.repCount));
          sharedTooltipRef.current.addTo(map);
        }
      });

      const haloPoly = L.polyline(rd.polyline, {
        renderer: canvasRenderer,
        color: '#2563eb',
        weight: 12,
        opacity: 0.28,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      });

      polyCacheRef.current.set(rd.bKey, { poly, haloPoly, attached: false, haloAttached: false, sig: '' });
    }
  }, [indexedRoads, map, getRoadStatusInfo]);

  // Fast incremental visibility & style update (zoom tier + flood status)
  useEffect(() => {
    const group = groupRef.current;
    if (!group || !indexedRoads.length) return;

    const maxTier = zoom >= 16 ? 3 : zoom >= 15 ? 2 : 1;

    for (let i = 0; i < indexedRoads.length; i++) {
      const rd = indexedRoads[i];
      const entry = polyCacheRef.current.get(rd.bKey);
      if (!entry) continue;

      const bridge = bridgeMap[rd.bKey];
      const repCount = reports?.[rd.bKey] || 0;
      const observedFlooded = blockedEdges?.[rd.bKey] !== undefined;

      let eta = Infinity;
      if (floodTimes) {
        const fu = floodTimes[rd.uName];
        const fv = floodTimes[rd.vName];
        eta = Math.min(fu !== undefined ? fu : Infinity, fv !== undefined ? fv : Infinity);
      }
      const rem = eta - timeMinute;
      const isFlooded = observedFlooded || (floodTimes && rem <= 0);
      const isSoon = !isFlooded && floodTimes && rem > 0 && rem < 15;

      const alwaysShow = Boolean(bridge || isFlooded || isSoon || repCount > 0);
      const visible = alwaysShow || rd.tier <= maxTier;

      if (!visible) {
        if (entry.attached) {
          group.removeLayer(entry.poly);
          entry.attached = false;
        }
        if (entry.haloAttached) {
          group.removeLayer(entry.haloPoly);
          entry.haloAttached = false;
        }
        continue;
      }

      if (!entry.attached) {
        group.addLayer(entry.poly);
        entry.attached = true;
      }

      // Compute compact style signature to skip unchanged setStyle calls
      const statusCode = bridge ? 3 : isFlooded ? 2 : isSoon || repCount > 0 ? 1 : 0;
      const showHalo = statusCode === 2;
      if (showHalo && !entry.haloAttached) {
        group.addLayer(entry.haloPoly);
        entry.haloAttached = true;
        entry.haloPoly.bringToBack();
      } else if (!showHalo && entry.haloAttached) {
        group.removeLayer(entry.haloPoly);
        entry.haloAttached = false;
      }

      const sig = `${statusCode}|${zoom}`;
      if (entry.sig === sig) continue;
      entry.sig = sig;

      const base = roadStyleForZoom(rd.tier, rd.roadClass, zoom);
      if (statusCode === 3) {
        entry.poly.setStyle({
          color: '#eab308',
          weight: Math.max(4, base.weight + 1.4),
          opacity: 0.95,
          dashArray: null,
        });
      } else if (statusCode === 2) {
        entry.poly.setStyle({
          color: '#ef4444',
          weight: Math.max(4, base.weight + 2.2),
          opacity: 0.92,
          dashArray: null,
        });
        entry.haloPoly.setStyle({
          color: '#dc2626',
          weight: Math.max(10, base.weight + 8.5),
          opacity: 0.28,
        });
      } else if (statusCode === 1) {
        entry.poly.setStyle({
          color: '#f59e0b',
          weight: Math.max(2.4, base.weight + 0.6),
          opacity: 0.62,
          dashArray: '6 7',
        });
      } else {
        entry.poly.setStyle({
          color: base.baseColor,
          weight: base.weight,
          opacity: base.baseOpacity,
          dashArray: null,
        });
      }
    }
  }, [indexedRoads, zoom, floodTimes, timeMinute, bridgeMap, reports, blockedEdges]);

  return null;
}

function EffectsOverlay({ indexedRoads, zoneById, zoneByName, roadPolyMap, routeGeometries, bridgeMap }) {
  const map = useMap();
  const { state, dispatch } = useEvac();
  const canvasRef = useRef(null);
  const stateRef = useRef(state);
  const routeGeoRef = useRef(routeGeometries);
  const roadsRef = useRef(indexedRoads);
  const simTimeRef = useRef(state.time);
  const lastSyncRef = useRef(0);
  const ripplesRef = useRef([]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    routeGeoRef.current = routeGeometries;
  }, [routeGeometries]);

  useEffect(() => {
    roadsRef.current = indexedRoads;
  }, [indexedRoads]);

  useEffect(() => {
    simTimeRef.current = state.time;
  }, [state.time]);

  useEffect(() => {
    const handler = (e) => ripplesRef.current.push(e.detail);
    window.addEventListener('evac-ripple', handler);
    return () => window.removeEventListener('evac-ripple', handler);
  }, []);

  useEffect(() => {
    const container = map.getContainer();
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    let size = { w: container.clientWidth, h: container.clientHeight };

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      size = { w: container.clientWidth, h: container.clientHeight };
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const placedBoxes = [];
    const collides = (x, y, w, h) => {
      const l = x - w / 2 - 4;
      const r = x + w / 2 + 4;
      const t = y - h / 2 - 4;
      const b = y + h / 2 + 4;
      for (let i = 0; i < placedBoxes.length; i++) {
        const bx = placedBoxes[i];
        if (l < bx.r && r > bx.l && t < bx.b && b > bx.t) return true;
      }
      placedBoxes.push({ l, r, t, b });
      return false;
    };

    const drawPill = (text, x, y, bg, fg, border = null, checkCollision = false) => {
      ctx.save();
      ctx.font = '600 10.5px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(text).width + 10;
      if (checkCollision && collides(x, y, tw, 18)) {
        ctx.restore();
        return false;
      }
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect(x - tw / 2, y - 9, tw, 18, 6);
      ctx.fill();
      if (border) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x, y);
      ctx.restore();
      return true;
    };

    let rafId = 0;
    let lastMs = performance.now();

    const frame = (nowMs) => {
      const dt = Math.min(0.05, (nowMs - lastMs) * 0.001);
      lastMs = nowMs;
      const t = nowMs * 0.001;
      const st = stateRef.current;
      const zoom = map.getZoom();

      // Throttled React sync (~5 Hz) while Canvas stays smooth at 60fps
      if (st.playing && st.plan) {
        simTimeRef.current += dt * 4.0;
        if (simTimeRef.current > 60) simTimeRef.current = 0;
        if (nowMs - lastSyncRef.current > 180) {
          lastSyncRef.current = nowMs;
          dispatch({ type: 'SET_TIME', time: Math.round(simTimeRef.current * 2) / 2 });
        }
      }
      const simTime = simTimeRef.current;
      placedBoxes.length = 0;
      ctx.clearRect(0, 0, size.w, size.h);

      const rawFt = st.plan?.flood_times;
      const floodTimes = rawFt && Object.keys(rawFt).length > 0 ? rawFt : null;
      const airliftSet = st.plan?.airlift?.length ? new Set(st.plan.airlift) : null;
      const floodSet = st.floods.length ? new Set(st.floods) : null;

      // 1. No invented expanding flood-extent circles: physical flood spread is only indicated
      //    strictly at actual graph road segments and junction markers with engine-computed ETAs.

      // 2. Flood Source Markers now use subtle expanding water-blue ripple halos (no blocky red label)

      // 2b. Gold Weak-Link Bridges: hidden on normal map (only shown inside Guided Demo if active)
      if (st.demo.active && st.layers.bridges) {
        for (let bIdx = 0; bIdx < st.bridges.length; bIdx++) {
          const b = st.bridges[bIdx];
          const poly = roadPolyMap[`${b.u}-${b.v}`] || roadPolyMap[`${b.v}-${b.u}`];
          const nu = zoneById[b.u];
          const nv = zoneById[b.v];
          const mid = poly?.length
            ? poly[Math.floor(poly.length / 2)]
            : nu && nv
              ? [(nu.lat + nv.lat) / 2, (nu.lng + nv.lng) / 2]
              : null;
          if (!mid) continue;
          const pt = map.latLngToContainerPoint(mid);
          if (pt.x < -30 || pt.x > size.w + 30 || pt.y < -30 || pt.y > size.h + 30) continue;
          drawPill(
            `#${bIdx + 1} · cuts off ${b.cut_off_count}`,
            pt.x,
            pt.y,
            'rgba(255, 212, 0, 0.96)',
            '#111827',
            '#ca8a04',
            true
          );
        }
      }

      // 2c. Clean road-closure badges ONLY on citizen-reported blocked roads + up to 4 arterial choke points
      if (floodTimes || Object.keys(st.blockedEdges || {}).length > 0) {
        const roads = roadsRef.current;
        let arterialBadges = 0;
        for (let i = 0; i < roads.length; i++) {
          const rd = roads[i];
          const observedFlooded = st.blockedEdges?.[rd.bKey] !== undefined;
          let isClosed = observedFlooded;
          if (!isClosed && floodTimes) {
            const fu = floodTimes[rd.uName];
            const fv = floodTimes[rd.vName];
            const eta = Math.min(fu !== undefined ? fu : Infinity, fv !== undefined ? fv : Infinity);
            isClosed = eta - simTime <= 0;
          }
          if (!isClosed) continue;
          if (!observedFlooded) {
            if (rd.tier !== 1 || arterialBadges >= 4) continue;
            arterialBadges++;
          }
          const pt = map.latLngToContainerPoint(rd.midPoint);
          if (pt.x < 16 || pt.x > size.w - 16 || pt.y < 16 || pt.y > size.h - 16) continue;
          drawPill(
            observedFlooded ? 'CLOSED (REPORTED)' : 'CLOSED',
            pt.x,
            pt.y,
            observedFlooded ? 'rgba(153, 27, 27, 0.92)' : 'rgba(30, 58, 138, 0.92)',
            '#f8fafc',
            observedFlooded ? '#f87171' : '#60a5fa',
            true
          );
        }
      }

      // 2d. Pending Citizen Report Badges (1/3 or 2/3) in amber on unblocked reported roads
      if (st.reports) {
        const rEntries = Object.entries(st.reports);
        for (let i = 0; i < rEntries.length; i++) {
          const [bKey, count] = rEntries[i];
          if (!count || count >= 3 || st.blockedEdges?.[bKey] !== undefined) continue;
          const [uStr, vStr] = bKey.split('-');
          const poly = roadPolyMap[`${uStr}-${vStr}`] || roadPolyMap[`${vStr}-${uStr}`];
          if (!poly?.length) continue;
          const mid = poly[Math.floor(poly.length / 2)];
          const pt = map.latLngToContainerPoint(mid);
          if (pt.x < 10 || pt.x > size.w - 10 || pt.y < 10 || pt.y > size.h - 10) continue;
          drawPill(`${count}/3`, pt.x, pt.y - 10, 'rgba(217, 119, 6, 0.96)', '#ffffff', '#fde68a', true);
        }
      }

      // 3. Safe Shelter labels & Airlift radar rings (interactive circular markers rendered via Leaflet)
      for (let i = 0; i < st.zones.length; i++) {
        const z = st.zones[i];
        if (!z.lat || !z.lng) continue;
        if (z.is_shelter && st.layers.shelters) {
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          drawPill('SAFE SHELTER', pt.x, pt.y - 22, 'rgba(6, 78, 59, 0.92)', '#dcfce7', '#16a34a', false);
        }

        if (airliftSet && airliftSet.has(z.name)) {
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          for (let k = 0; k < 2; k++) {
            const ph = (t * 0.85 + k * 0.5) % 1;
            ctx.save();
            ctx.strokeStyle = `rgba(192, 132, 252, ${(1 - ph) * 0.95})`;
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 8 + ph * 28, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          drawPill('ISOLATED - AIRLIFT PRIORITY', pt.x, pt.y + 20, 'rgba(126, 34, 206, 0.92)', '#ffffff');
        }
      }

      // 4. Zoom >= 16 Detail: junction names, road names, flood-time badges (with collision skipping)
      if (zoom >= 16) {
        let jCount = 0;
        for (let i = 0; i < st.zones.length && jCount < 20; i++) {
          const z = st.zones[i];
          if (z.is_shelter || (floodSet && floodSet.has(z.name))) continue;
          if (!z.lat || !z.lng) continue;
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          if (pt.x < 40 || pt.x > size.w - 40 || pt.y < 40 || pt.y > size.h - 40) continue;
          if (collides(pt.x, pt.y - 8, 84, 16)) continue;
          jCount++;
          ctx.save();
          ctx.font = '500 10.5px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(8, 13, 24, 0.9)';
          const lbl = cleanZoneName(z.name);
          ctx.strokeText(lbl, pt.x, pt.y - 8);
          ctx.fillStyle = '#cbd5e1';
          ctx.fillText(lbl, pt.x, pt.y - 8);
          ctx.restore();
        }

        const roads = roadsRef.current;
        let rLabelCount = 0;
        for (let i = 0; i < roads.length && rLabelCount < 24; i++) {
          const rd = roads[i];
          const pt = map.latLngToContainerPoint(rd.midPoint);
          if (pt.x < 40 || pt.x > size.w - 40 || pt.y < 40 || pt.y > size.h - 40) continue;

          if (floodTimes) {
            const fu = floodTimes[rd.uName];
            const fv = floodTimes[rd.vName];
            const eta = Math.min(fu !== undefined ? fu : Infinity, fv !== undefined ? fv : Infinity);
            const rem = eta - simTime;
            if (rem <= 0) {
              if (drawPill('Flooded', pt.x, pt.y, 'rgba(220, 38, 38, 0.9)', '#ffffff', null, true)) {
                rLabelCount++;
              }
              continue;
            } else if (rem < 10) {
              if (drawPill(`floods in ${Math.ceil(rem)} min`, pt.x, pt.y, 'rgba(180, 83, 9, 0.92)', '#fef3c7', '#f59e0b', true)) {
                rLabelCount++;
              }
              continue;
            }
          }

          if (rd.tier === 1 && rd.streetLabel) {
            if (collides(pt.x, pt.y, 76, 14)) continue;
            ctx.save();
            ctx.font = '500 10px Inter, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.lineWidth = 2.5;
            ctx.strokeStyle = 'rgba(8, 13, 24, 0.85)';
            ctx.strokeText(rd.streetLabel, pt.x, pt.y);
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(rd.streetLabel, pt.x, pt.y);
            ctx.restore();
            rLabelCount++;
          }
        }
      }

      // 5. Directional Route Chevrons, Numbered Checkpoints (max 5), Distance Ticks & Midpoint Badge
      //    ONLY for the currently selected route so alternate routes never overlap arrows or checkpoints!
      if (st.layers.routes && routeGeoRef.current.length > 0) {
        const activeIdx = Math.min(st.selectedRouteIdx || 0, routeGeoRef.current.length - 1);
        for (let rIdx = 0; rIdx < routeGeoRef.current.length; rIdx++) {
          const rg = routeGeoRef.current[rIdx];
          if (rg.positions.length < 2) continue;
          const isSelected = rIdx === activeIdx;

          if (isSelected) {
            // Subtle directional chevron arrows strictly following origin -> destination sequence
            const chevCount = Math.min(8, Math.max(2, Math.floor(rg.totalMeters / 350)));
            for (let c = 1; c <= chevCount; c++) {
              const d = (rg.totalMeters * c) / (chevCount + 1);
              const pA = interpolateByDistance(rg.positions, rg.cumDist, rg.totalMeters, Math.max(0, d - 12));
              const pB = interpolateByDistance(rg.positions, rg.cumDist, rg.totalMeters, Math.min(rg.totalMeters, d + 12));
              if (!pA || !pB) continue;
              const cA = map.latLngToContainerPoint(pA);
              const cB = map.latLngToContainerPoint(pB);
              const ang = Math.atan2(cB.y - cA.y, cB.x - cA.x);
              ctx.save();
              ctx.translate((cA.x + cB.x) / 2, (cA.y + cB.y) / 2);
              ctx.rotate(ang);
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.beginPath();
              ctx.moveTo(-4, -4);
              ctx.lineTo(2, 0);
              ctx.lineTo(-4, 4);
              ctx.stroke();
              ctx.restore();
            }

            // Numbered circular checkpoints ONLY for selected route (max 5 intermediate junctions)
            const pathNames = rg.route.path || [];
            if (pathNames.length >= 4) {
              const cpMax = Math.min(5, pathNames.length - 2);
              const step = (pathNames.length - 2) / cpMax;
              for (let k = 0; k < cpMax; k++) {
                const jIdx = Math.min(pathNames.length - 2, Math.max(1, Math.round(1 + k * step)));
                const jNode = zoneByName[pathNames[jIdx]];
                if (!jNode?.lat || !jNode?.lng) continue;
                const jp = map.latLngToContainerPoint([jNode.lat, jNode.lng]);
                if (jp.x < 16 || jp.x > size.w - 16 || jp.y < 16 || jp.y > size.h - 16) continue;
                ctx.save();
                ctx.fillStyle = '#0f766e';
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.8;
                ctx.beginPath();
                ctx.arc(jp.x, jp.y, 8, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = '#ffffff';
                ctx.font = '700 9.5px Inter, system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(k + 1), jp.x, jp.y + 0.5);
                ctx.restore();
              }
            }

            if (rg.midLatLng) {
              const mp = map.latLngToContainerPoint(rg.midLatLng);
              const authM = getAuthoritativeDistanceM(rg.route, rg.totalMeters);
              const lbl = rg.route.label || 'Safest';
              drawPill(
                `${formatDistanceKm(authM)} • ${formatTravelTimeMin(rg.route.time_min)} • ${lbl}`,
                mp.x,
                mp.y - 18,
                'rgba(15, 118, 110, 0.96)',
                '#ffffff',
                '#5eead4',
                true
              );
            }

          if (zoom >= 14) {
            const ticks = rg.milestones500 || [];
            for (let k = 0; k < ticks.length; k++) {
              const p = map.latLngToContainerPoint(ticks[k].latLng);
              if (p.x < 24 || p.x > size.w - 24 || p.y < 24 || p.y > size.h - 24) continue;
              drawPill(
                ticks[k].label,
                p.x,
                p.y,
                'rgba(15, 23, 42, 0.88)',
                '#99f6e4',
                'rgba(20,184,166,0.55)',
                true
              );
            }
          }
          }

          if (st.showBlockedDirect && rg.unsafeMid && rg.route.unsafe_flood_min !== undefined) {
            const up = map.latLngToContainerPoint(rg.unsafeMid);
            drawPill(
              `Blocked direct: floods at +${Math.round(rg.route.unsafe_flood_min)} min`,
              up.x,
              up.y + 16,
              'rgba(127, 29, 29, 0.9)',
              '#fecaca',
              '#f87171',
              true
            );
          }
        }
      }

      // 6. Click ripples
      if (ripplesRef.current.length > 0) {
        ripplesRef.current = ripplesRef.current.filter((rp) => nowMs - rp.start < 650);
        for (let i = 0; i < ripplesRef.current.length; i++) {
          const rp = ripplesRef.current[i];
          const pt = map.latLngToContainerPoint([rp.lat, rp.lng]);
          const prog = (nowMs - rp.start) / 650;
          ctx.save();
          ctx.strokeStyle = rp.color;
          ctx.globalAlpha = 1 - prog;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 6 + prog * 28, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [map, dispatch, zoneById, zoneByName, roadPolyMap, bridgeMap]);

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none fixed inset-0 z-[450] h-full w-full"
    />
  );
}

function interpolateByDistance(positions, cumDist, totalMeters, targetDist) {
  if (!positions || positions.length === 0) return null;
  if (positions.length === 1 || totalMeters <= 0 || targetDist <= 0) {
    return positions[0];
  }
  if (targetDist >= totalMeters) {
    return positions[positions.length - 1];
  }
  let lo = 0;
  let hi = cumDist.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDist[mid] <= targetDist) lo = mid;
    else hi = mid;
  }
  const segLen = cumDist[hi] - cumDist[lo];
  const frac = segLen > 0 ? (targetDist - cumDist[lo]) / segLen : 0;
  return [
    positions[lo][0] + (positions[hi][0] - positions[lo][0]) * frac,
    positions[lo][1] + (positions[hi][1] - positions[lo][1]) * frac,
  ];
}

const evacuationVehicleIcon = L.divIcon({
  className: '',
  html: `<div class="evac-amb-wrap" style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center;transition:transform 120ms linear;">
    <span style="position:absolute;top:-3px;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:7px solid #ffffff;filter:drop-shadow(0 1px 1px rgba(0,0,0,0.45));"></span>
    <div style="width:24px;height:24px;border-radius:50%;background:#0f766e;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none">
        <rect x="4" y="7" width="16" height="10" rx="2" fill="#ffffff"/>
        <rect x="11" y="9" width="2" height="6" fill="#dc2626"/>
        <rect x="9" y="11" width="6" height="2" fill="#dc2626"/>
      </svg>
    </div>
  </div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

const PREVIEW_DURATION_MS = 18000; // 18s demonstration preview (15-20s range)
const REAL_GPS_ARRIVAL_M = 35;     // Destination proximity threshold for real GPS

// Controlled ambulance/evacuation vehicle animator with 3 strictly separate modes:
//   - 'preview' (DEMONSTRATION PREVIEW): 18s playback -> ends at 'ROUTE PREVIEW COMPLETE' (never 'ARRIVED')
//   - 'journey' (SIMULATED JOURNEY): runs at 1x/2x/4x modelled travel time -> ends at 'ARRIVED'
//   - gpsMode === 'live' (REAL GPS): no timer animation; arrival strictly by <=35m proximity to endpoint
function ConvoyAnimator({
  routeGeometries,
  fromZone,
  selectedRouteIdx,
  convoyTrigger,
  convoyMode,
  convoySpeed,
  convoyPaused,
  gpsMode,
  userPos,
}) {
  const map = useMap();
  const pendingTriggerRef = useRef(0);
  const lastHandledTriggerRef = useRef(0);
  const rafRef = useRef(0);
  const markerRef = useRef(null);
  const pulseRef = useRef(null);
  const pausedRef = useRef(convoyPaused);
  const speedRef = useRef(convoySpeed || 1);
  const elapsedRef = useRef(0);
  const lastFrameMsRef = useRef(0);
  const targetRgRef = useRef(null);

  useEffect(() => {
    speedRef.current = convoySpeed || 1;
  }, [convoySpeed]);

  useEffect(() => {
    pausedRef.current = convoyPaused;
    if (!convoyPaused) {
      lastFrameMsRef.current = performance.now();
    }
  }, [convoyPaused]);

  const targetRg = useMemo(() => {
    if (!routeGeometries.length) return null;
    if (routeGeometries[selectedRouteIdx]) return routeGeometries[selectedRouteIdx];
    return routeGeometries.find((rg) => rg.route.from === fromZone) || routeGeometries[0];
  }, [routeGeometries, fromZone, selectedRouteIdx]);

  useEffect(() => {
    targetRgRef.current = targetRg;
  }, [targetRg]);
  const activeRouteKey = targetRg?.routeKey || '';

  // Real GPS proximity check (no timer simulation)
  useEffect(() => {
    if (gpsMode !== 'live' || !targetRg || !userPos || targetRg.positions.length < 2) return;
    const end = targetRg.positions[targetRg.positions.length - 1];
    const distToEnd = haversineM(userPos, end);
    const total = targetRg.totalMeters;
    const rem = Math.min(total, distToEnd);
    const travelled = Math.max(0, total - rem);
    const arrived = distToEnd <= REAL_GPS_ARRIVAL_M;
    window.dispatchEvent(
      new CustomEvent('evac-convoy-progress', {
        detail: {
          mode: 'live_gps',
          status: arrived ? 'arrived' : 'tracking',
          pct: total > 0 ? Math.round((travelled / total) * 100) : 0,
          totalMeters: total,
          travelledMeters: travelled,
          remainingMeters: rem,
          elapsedSec: 0,
          durationSec: Math.round((targetRg.route.time_min || 0) * 60),
          from: targetRg.route.from || '',
          toShelter: targetRg.route.to_shelter || '',
          routeKey: targetRg.routeKey || '',
        },
      })
    );
  }, [gpsMode, userPos, targetRg]);

  // Key animation lifecycle strictly on route identity (activeRouteKey), explicit trigger, mode, and GPS mode.
  // Never depend on targetRg object identity so unrelated React re-renders cannot reset a completed or running vehicle.
  useEffect(() => {
    const cleanup = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (pulseRef.current) {
        pulseRef.current.remove();
        pulseRef.current = null;
      }
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
    };

    const rgNow = targetRgRef.current;
    const durationMs =
      convoyMode === 'journey' && rgNow?.route?.time_min > 0
        ? rgNow.route.time_min * 60 * 1000
        : PREVIEW_DURATION_MS;

    const emitProgress = (status, travelledPolyM, elapsedMs, rg) => {
      const polyTotal = rg ? rg.totalMeters : 0;
      const authTotal = rg ? getAuthoritativeDistanceM(rg.route, polyTotal) : 0;
      const ratio =
        polyTotal > 0
          ? Math.max(0, Math.min(1, travelledPolyM / polyTotal))
          : status === 'arrived' || status === 'preview_complete'
            ? 1
            : 0;
      const travelledAuth = authTotal * ratio;
      const remainingAuth = Math.max(0, authTotal - travelledAuth);
      const pct = Math.round(ratio * 100);
      window.dispatchEvent(
        new CustomEvent('evac-convoy-progress', {
          detail: {
            mode: convoyMode,
            status,
            pct,
            totalMeters: authTotal,
            travelledMeters: travelledAuth,
            remainingMeters: remainingAuth,
            elapsedSec: elapsedMs / 1000,
            durationSec: durationMs / 1000,
            from: rg?.route.from || '',
            toShelter: rg?.route.to_shelter || '',
            routeKey: rg?.routeKey || '',
          },
        })
      );
    };

    cleanup();
    elapsedRef.current = 0;

    if (!rgNow || !activeRouteKey || rgNow.positions.length < 2) {
      pendingTriggerRef.current = 0;
      emitProgress('idle', 0, 0, null);
      return cleanup;
    }

    const pts = rgNow.positions;
    const cumDist = rgNow.cumDist;
    const totalMeters = rgNow.totalMeters;

    // Place marker at actual origin
    const marker = L.marker(pts[0], {
      icon: evacuationVehicleIcon,
      zIndexOffset: 900,
    }).addTo(map);
    markerRef.current = marker;

    // In Real GPS mode, never run timer-driven movement
    if (gpsMode === 'live') {
      return cleanup;
    }

    const hasNewTrigger = convoyTrigger > 0 && convoyTrigger !== lastHandledTriggerRef.current;
    if (!hasNewTrigger && pendingTriggerRef.current === 0) {
      emitProgress('idle', 0, 0, rgNow);
      return cleanup;
    }

    lastHandledTriggerRef.current = hasNewTrigger ? convoyTrigger : pendingTriggerRef.current;
    pendingTriggerRef.current = 0;

    lastFrameMsRef.current = performance.now();
    let lastProgressEmit = 0;

    emitProgress('moving', 0, 0, rgNow);

    const step = (nowMs) => {
      const dtMs = Math.min(200, Math.max(0, nowMs - lastFrameMsRef.current));
      lastFrameMsRef.current = nowMs;

      if (!pausedRef.current) {
        const mult = convoyMode === 'journey' ? speedRef.current : 1;
        elapsedRef.current = Math.min(durationMs, elapsedRef.current + dtMs * mult);
      }

      const raw = durationMs > 0 ? Math.min(1, elapsedRef.current / durationMs) : 1;
      const ease =
        convoyMode === 'journey'
          ? raw // Linear simulated travel pace scaled by 1x/2x/4x
          : raw < 0.5
            ? 2 * raw * raw
            : 1 - Math.pow(-2 * raw + 2, 2) / 2;
      const travelledMeters = ease * totalMeters;

      const latLng = interpolateByDistance(pts, cumDist, totalMeters, travelledMeters);
      if (latLng) {
        marker.setLatLng(latLng);
        // Subtle directional bearing applied strictly to inner child div (never .leaflet-marker-icon)
        const ahead = interpolateByDistance(pts, cumDist, totalMeters, Math.min(totalMeters, travelledMeters + 15));
        if (ahead) {
          const pA = map.latLngToContainerPoint(latLng);
          const pB = map.latLngToContainerPoint(ahead);
          const dx = pB.x - pA.x;
          const dy = pB.y - pA.y;
          if (dx * dx + dy * dy > 1) {
            const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
            const el = marker.getElement()?.querySelector('.evac-amb-wrap');
            if (el) el.style.transform = `rotate(${deg.toFixed(1)}deg)`;
          }
        }
      }

      if (raw >= 1) {
        marker.setLatLng(pts[pts.length - 1]);
        const doneStatus = convoyMode === 'journey' ? 'arrived' : 'preview_complete';
        const doneLabel = convoyMode === 'journey' ? 'ARRIVED' : 'ROUTE PREVIEW COMPLETE';
        marker.bindTooltip(doneLabel, { permanent: true, direction: 'top', offset: [0, -14] }).openTooltip();
        emitProgress(doneStatus, totalMeters, elapsedRef.current, rgNow);
        rafRef.current = 0;
        return; // Marker stays permanently at destination; never auto-resets or disappears
      }

      if (nowMs - lastProgressEmit > 150) {
        lastProgressEmit = nowMs;
        emitProgress(pausedRef.current ? 'paused' : 'moving', travelledMeters, elapsedRef.current, rgNow);
      }

      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return cleanup;
  }, [map, activeRouteKey, convoyTrigger, convoyMode, gpsMode]);

  return null;
}

function makePreviewIcon(kind) {
  const isOrigin = kind === 'origin';
  const fill = isOrigin ? '#2563eb' : '#f59e0b';
  const ring = isOrigin ? 'rgba(59,130,246,0.45)' : 'rgba(245,158,11,0.45)';
  const glow = isOrigin ? '0 0 12px rgba(59,130,246,0.85)' : '0 0 12px rgba(245,158,11,0.85)';
  return L.divIcon({
    className: '',
    html: `<div style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      <div style="position:absolute;inset:2px;border-radius:9999px;background:${ring};animation:ping 1.4s cubic-bezier(0,0,0.2,1) infinite;"></div>
      <div style="width:14px;height:14px;border-radius:9999px;background:${fill};border:2.5px solid #ffffff;box-shadow:${glow};"></div>
    </div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

// Single reusable Leaflet marker for instant location-dropdown hover/keyboard preview.
// Driven by lightweight window events so moving across options never re-renders the road network.
function HoverPreviewLayer({ onOutOfViewChange }) {
  const map = useMap();
  const markerRef = useRef(null);
  const currentKindRef = useRef('');

  useEffect(() => {
    const previewOriginIcon = makePreviewIcon('origin');
    const previewDestIcon = makePreviewIcon('dest');

    const clearMarker = () => {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      currentKindRef.current = '';
      onOutOfViewChange?.(null);
    };

    const onPreview = (e) => {
      const detail = e.detail;
      if (!detail || !Number.isFinite(detail.lat) || !Number.isFinite(detail.lng)) {
        clearMarker();
        return;
      }

      const latLng = [detail.lat, detail.lng];
      const icon = detail.kind === 'origin' ? previewOriginIcon : previewDestIcon;
      const tipColor = detail.kind === 'origin' ? '#1d4ed8' : '#b45309';
      const prefix = detail.kind === 'origin' ? 'Preview A: ' : 'Preview B: ';
      const safeLabel = String(detail.label || detail.name || '').replace(/[<>&"]/g, '');

      if (!markerRef.current) {
        const mk = L.marker(latLng, {
          icon,
          zIndexOffset: 1000,
          interactive: false,
        }).addTo(map);
        mk.bindTooltip(
          `<span style="font-weight:700;color:${tipColor}">${prefix}${safeLabel}</span>`,
          { permanent: true, direction: 'top', offset: [0, -14] }
        );
        markerRef.current = mk;
        currentKindRef.current = detail.kind;
      } else {
        markerRef.current.setLatLng(latLng);
        if (currentKindRef.current !== detail.kind) {
          markerRef.current.setIcon(icon);
          currentKindRef.current = detail.kind;
        }
        markerRef.current.setTooltipContent(
          `<span style="font-weight:700;color:${tipColor}">${prefix}${safeLabel}</span>`
        );
      }

      const bounds = map.getBounds();
      if (!bounds.contains(latLng)) {
        onOutOfViewChange?.({
          lat: detail.lat,
          lng: detail.lng,
          label: detail.label || detail.name,
          kind: detail.kind,
        });
      } else {
        onOutOfViewChange?.(null);
      }
    };

    const onLocate = (e) => {
      const detail = e.detail;
      if (!detail || !Number.isFinite(detail.lat) || !Number.isFinite(detail.lng)) return;
      map.flyTo([detail.lat, detail.lng], Math.max(map.getZoom(), 16), { duration: 0.6 });
      onOutOfViewChange?.(null);
    };

    window.addEventListener('evac-hover-preview', onPreview);
    window.addEventListener('evac-locate-node', onLocate);
    return () => {
      window.removeEventListener('evac-hover-preview', onPreview);
      window.removeEventListener('evac-locate-node', onLocate);
      clearMarker();
    };
  }, [map, onOutOfViewChange]);

  return null;
}

// Lightweight overlay for active verified official emergency announcements.
// Displays an alert marker and highlights officially affected road segments without altering graph routing.
function OfficialAlertLayer({ roadPolyMap }) {
  const map = useMap();
  const groupRef = useRef(null);
  const roadPolyRef = useRef(roadPolyMap);

  useEffect(() => {
    roadPolyRef.current = roadPolyMap;
  }, [roadPolyMap]);

  useEffect(() => {
    const group = L.layerGroup().addTo(map);
    groupRef.current = group;

    const renderAlerts = (alerts) => {
      group.clearLayers();
      for (const a of alerts || []) {
        if (a.effective_status !== 'active') continue;
        if (Number.isFinite(a.lat) && Number.isFinite(a.lng)) {
          const isCrit = a.severity === 'CRITICAL';
          const color = isCrit ? '#ef4444' : a.severity === 'WARNING' ? '#f59e0b' : '#0ea5e9';
          const icon = L.divIcon({
            className: '',
            html: `<div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
              <div style="position:absolute;inset:1px;border-radius:9999px;background:${color}44;animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></div>
              <div style="width:18px;height:18px;border-radius:9999px;background:${color};border:2px solid #ffffff;color:#fff;font-size:11px;font-weight:900;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.45);">!</div>
            </div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          });
          const safeTitle = String(a.title || a.area || '').replace(/[<>&"]/g, '');
          const safeLabel = String(a.official_label || 'DEMONSTRATION ONLY').replace(/[<>&"]/g, '');
          L.marker([a.lat, a.lng], { icon, zIndexOffset: 950 })
            .bindPopup(
              `<div style="font-size:11.5px;line-height:1.35">
                <div style="font-weight:800;color:${color}">${a.severity} · ${safeLabel}</div>
                <div style="font-weight:700;margin-top:2px">${safeTitle}</div>
                <div style="color:#475569;margin-top:2px">${String(a.area || '').replace(/[<>&"]/g, '')} (Rev ${a.revision})</div>
              </div>`
            )
            .addTo(group);
        }

        // Highlight officially closed road edges
        for (const edge of a.closed_edges || []) {
          if (!Array.isArray(edge) || edge.length !== 2) continue;
          const poly =
            roadPolyRef.current[`${edge[0]}-${edge[1]}`] ||
            roadPolyRef.current[`${edge[1]}-${edge[0]}`];
          if (poly && poly.length >= 2) {
            L.polyline(poly, {
              renderer: canvasRenderer,
              color: a.severity === 'CRITICAL' ? '#dc2626' : '#f59e0b',
              weight: 6.5,
              opacity: 0.88,
              dashArray: '8 5',
              interactive: false,
            }).addTo(group);
          }
        }
      }
    };

    const onAlerts = (e) => renderAlerts(e.detail || []);
    window.addEventListener('evac-official-alerts', onAlerts);
    return () => {
      window.removeEventListener('evac-official-alerts', onAlerts);
      group.clearLayers();
      group.remove();
    };
  }, [map]);

  return null;
}

export default function MapCanvas() {
  const { state, dispatch, layoutMode, isTouch, tabletCollapsed, addToast, submitRoadReport } = useEvac();
  const [zoom, setZoom] = useState(INITIAL_ZOOM);
  const [tileErrors, setTileErrors] = useState(0);
  const [prevOnline, setPrevOnline] = useState(state.online);
  const [zoomDeltaSeq, setZoomDeltaSeq] = useState({ delta: 0, seq: 0 });
  const [layersOpen, setLayersOpen] = useState(false);
  const [hoverReportRoad, setHoverReportRoad] = useState(null);
  const [pendingReportRoad, setPendingReportRoad] = useState(null);
  const [outOfViewPreview, setOutOfViewPreview] = useState(null);
  const isDark = state.theme === 'dark';

  if (prevOnline !== state.online) {
    setPrevOnline(state.online);
    if (state.online) setTileErrors(0);
  }

  const showTiles = state.tilesEnabled && state.online && tileErrors < 3;

  const { zoneById, zoneByName } = useMemo(() => {
    const byId = {};
    const byName = {};
    for (let i = 0; i < state.zones.length; i++) {
      const z = state.zones[i];
      byId[z.id] = z;
      byName[z.name] = z;
    }
    return { zoneById: byId, zoneByName: byName };
  }, [state.zones]);

  // Precompute road lookup indexes, zoom tiers, clean labels, midpoints, and closed 'X' tick coords
  const { indexedRoads, roadPolyMap, networkBounds, paddedMaxBounds } = useMemo(() => {
    const roads = [];
    const polyMap = {};
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (let i = 0; i < state.geometry.length; i++) {
      const g = state.geometry[i];
      const poly = g.polyline;
      if (!poly || poly.length < 2) continue;

      for (let j = 0; j < poly.length; j++) {
        const lat = poly[j][0];
        const lng = poly[j][1];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }

      polyMap[`${g.u}-${g.v}`] = poly;
      polyMap[`${g.v}-${g.u}`] = [...poly].reverse();

      const nu = zoneById[g.u];
      const nv = zoneById[g.v];
      if (!nu || !nv) continue;

      const uClean = cleanZoneName(nu.name);
      const vClean = cleanZoneName(nv.name);
      const streetPart = cleanZoneName(nu.name.split('_&_')[0]);
      const label = streetPart || `${uClean} – ${vClean}`;

      roads.push({
        u: g.u,
        v: g.v,
        uName: nu.name,
        vName: nv.name,
        bKey: `${Math.min(g.u, g.v)}-${Math.max(g.u, g.v)}`,
        roadClass: g.road_class || 'residential',
        tier: roadTier(g.road_class || 'residential', g.length_m || 0),
        polyline: poly,
        midPoint: poly[Math.floor(poly.length / 2)],
        closedTicks: precomputeTicks(poly, 200, 100),
        label,
        streetLabel: streetPart && !streetPart.startsWith('node') ? streetPart : '',
      });
    }

    if (!isFinite(minLat)) {
      for (let i = 0; i < state.zones.length; i++) {
        const z = state.zones[i];
        if (!z.lat || !z.lng) continue;
        if (z.lat < minLat) minLat = z.lat;
        if (z.lat > maxLat) maxLat = z.lat;
        if (z.lng < minLng) minLng = z.lng;
        if (z.lng > maxLng) maxLng = z.lng;
      }
    }

    const raw = isFinite(minLat) ? L.latLngBounds([minLat, minLng], [maxLat, maxLng]) : null;
    const padded = raw ? raw.pad(MAX_BOUNDS_PAD_RATIO) : null;

    return {
      indexedRoads: roads,
      roadPolyMap: polyMap,
      networkBounds: raw,
      paddedMaxBounds: padded,
    };
  }, [state.geometry, state.zones, zoneById]);

  const bridgeMap = useMemo(() => {
    const m = {};
    for (let i = 0; i < state.bridges.length; i++) {
      const b = state.bridges[i];
      m[`${Math.min(b.u, b.v)}-${Math.max(b.u, b.v)}`] = b;
    }
    return m;
  }, [state.bridges]);

  const routeGeometries = useMemo(() => {
    if (!state.plan?.routes) return [];
    const stitchPath = (pathNames) => {
      const positions = [];
      const appendPt = (pt) => {
        const prev = positions[positions.length - 1];
        if (!prev || Math.abs(prev[0] - pt[0]) > 1e-9 || Math.abs(prev[1] - pt[1]) > 1e-9) {
          positions.push(pt);
        }
      };
      for (let i = 0; i + 1 < pathNames.length; i++) {
        const nu = zoneByName[pathNames[i]];
        const nv = zoneByName[pathNames[i + 1]];
        if (!nu || !nv) continue;
        const seg = roadPolyMap[`${nu.id}-${nv.id}`];
        if (seg && seg.length >= 2) {
          // Orient each polyline segment to strictly match node nu -> nv (never reversed!)
          const dStartToU = haversineM(seg[0], [nu.lat, nu.lng]);
          const dEndToU = haversineM(seg[seg.length - 1], [nu.lat, nu.lng]);
          const ordered = dEndToU < dStartToU ? [...seg].reverse() : seg;
          for (let k = 0; k < ordered.length; k++) appendPt(ordered[k]);
        } else if (nu.lat && nv.lat) {
          appendPt([nu.lat, nu.lng]);
          appendPt([nv.lat, nv.lng]);
        }
      }
      return positions;
    };

    return state.plan.routes.map((r) => {
      const positions = stitchPath(r.path || []);
      let totalMeters = 0;
      const cumDist = [0];
      const ticks250 = [];
      const ticks1000 = [];
      let next250 = 250;
      let next1000 = 1000;

      for (let i = 0; i + 1 < positions.length; i++) {
        const d = haversineM(positions[i], positions[i + 1]);
        while (totalMeters + d >= next250 && d > 0) {
          const frac = (next250 - totalMeters) / d;
          const lat = positions[i][0] + (positions[i + 1][0] - positions[i][0]) * frac;
          const lng = positions[i][1] + (positions[i + 1][1] - positions[i][1]) * frac;
          const lbl =
            next250 >= 1000
              ? `${(next250 / 1000).toFixed(2).replace(/\.?0+$/, '')} km`
              : `${next250} m`;
          ticks250.push({ latLng: [lat, lng], label: lbl });
          next250 += 250;
        }
        while (totalMeters + d >= next1000 && d > 0) {
          const frac = (next1000 - totalMeters) / d;
          const lat = positions[i][0] + (positions[i + 1][0] - positions[i][0]) * frac;
          const lng = positions[i][1] + (positions[i + 1][1] - positions[i][1]) * frac;
          ticks1000.push({ latLng: [lat, lng], label: `${Math.round(next1000 / 1000)} km` });
          next1000 += 1000;
        }
        totalMeters += d;
        cumDist.push(totalMeters);
      }

      const midLatLng = interpolateByDistance(positions, cumDist, totalMeters, totalMeters * 0.5);
      // Cumulative actual road-edge distance milestones every 500 m (500 m, 1 km, 1.5 km, 2 km...)
      const authTotalM = getAuthoritativeDistanceM(r, totalMeters);
      const milestones500 = [];
      if (totalMeters > 0 && authTotalM >= 600) {
        for (let m = 500; m < authTotalM - 180; m += 500) {
          const polyDist = (m / authTotalM) * totalMeters;
          const pt = interpolateByDistance(positions, cumDist, totalMeters, polyDist);
          if (pt) {
            const label = m >= 1000 ? `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)} km` : `${m} m`;
            milestones500.push({ latLng: pt, label });
          }
        }
      }
      const unsafePositions = r.unsafe_path ? stitchPath(r.unsafe_path) : [];
      const unsafeMid = unsafePositions.length
        ? unsafePositions[Math.floor(unsafePositions.length / 2)]
        : null;
      const routeKey = `${r.from}|${r.to_shelter}|${(r.path || []).join(',')}`;

      return {
        routeKey,
        route: r,
        positions,
        cumDist,
        totalMeters,
        milestones500,
        ticks250,
        ticks1000,
        midLatLng,
        unsafePositions,
        unsafeMid,
      };
    });
  }, [state.plan, zoneByName, roadPolyMap]);

  const handleSnapClick = useCallback(
    (zone, mode) => {
      if (state.uiMode !== 'command') return;
      window.dispatchEvent(
        new CustomEvent('evac-ripple', {
          detail: {
            lat: zone.lat,
            lng: zone.lng,
            color: mode === 'flood' ? '#ef4444' : '#22d3ee',
            start: performance.now(),
          },
        })
      );
      dispatch({ type: 'TOGGLE_ZONE', name: zone.name });
      addToast(
        `${mode === 'flood' ? 'Flood source' : 'Extra evac'}: ${cleanZoneName(zone.name)}`,
        'info'
      );
    },
    [state.uiMode, dispatch, addToast]
  );

  const zonesRef = useRef(state.zones);
  useEffect(() => {
    zonesRef.current = state.zones;
  }, [state.zones]);

  const handlePickPoint = useCallback(
    (kind, lat, lng) => {
      const snapped = snapToNearestNode(zonesRef.current, lat, lng);
      if (!snapped) return;
      const snapM = Math.round(haversineM([lat, lng], [snapped.lat, snapped.lng]) * 10) / 10;
      if (kind === 'origin') {
        dispatch({ type: 'SET_GPS_MODE', gpsMode: 'simulated' });
        dispatch({ type: 'SET_USER_POS', pos: [lat, lng], nodeName: snapped.name, snapM });
        addToast(`Origin A set: ${cleanZoneName(snapped.name)} (snap ${snapM.toFixed(1)} m)`, 'info');
      } else {
        dispatch({ type: 'SET_DEST_POS', pos: [lat, lng], nodeName: snapped.name, snapM });
        dispatch({
          type: 'SET_DEST_INFO',
          destInfo: {
            is_shelter: Boolean(snapped.is_shelter),
            destination_type: snapped.is_shelter ? 'safe_shelter' : 'ordinary_destination',
          },
        });
        addToast(`Destination B set: ${cleanZoneName(snapped.name)} (snap ${snapM.toFixed(1)} m)`, 'info');
      }
    },
    [dispatch, addToast]
  );

  const handleUserDragEnd = useCallback(
    (e) => {
      const { lat, lng } = e.target.getLatLng();
      const snapped = snapToNearestNode(zonesRef.current, lat, lng);
      if (snapped) {
        const snapM = Math.round(haversineM([lat, lng], [snapped.lat, snapped.lng]) * 10) / 10;
        dispatch({ type: 'SET_USER_POS', pos: [lat, lng], nodeName: snapped.name, snapM });
      }
    },
    [dispatch]
  );

  const handleDestDragEnd = useCallback(
    (e) => {
      const { lat, lng } = e.target.getLatLng();
      const snapped = snapToNearestNode(zonesRef.current, lat, lng);
      if (snapped) {
        const snapM = Math.round(haversineM([lat, lng], [snapped.lat, snapped.lng]) * 10) / 10;
        dispatch({ type: 'SET_DEST_POS', pos: [lat, lng], nodeName: snapped.name, snapM });
      }
    },
    [dispatch]
  );

  const destEventHandlers = useMemo(
    () => ({ dragend: handleDestDragEnd }),
    [handleDestDragEnd]
  );

  const markerEventHandlers = useMemo(
    () => ({ dragend: handleUserDragEnd }),
    [handleUserDragEnd]
  );

  const tileEventHandlers = useMemo(
    () => ({
      tileload: () => setTileErrors(0),
      tileerror: () => {
        setTileErrors((c) => {
          const next = c + 1;
          if (next >= 3) {
            dispatch({ type: 'SET_ONLINE', online: false });
          }
          return next;
        });
      },
    }),
    [dispatch]
  );

  return (
    <div className="fixed inset-0 h-[100dvh] w-screen overflow-hidden bg-[#0b1020]">
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={INITIAL_ZOOM}
        minZoom={MIN_ALLOWED_ZOOM}
        maxZoom={MAX_ALLOWED_ZOOM}
        maxBoundsViscosity={0.85}
        zoomControl={false}
        preferCanvas={true}
        renderer={canvasRenderer}
        className={`h-full w-full bg-[#0b1020] ${!showTiles ? 'no-tiles-grid' : ''}`}
      >
        {showTiles && (
          <TileLayer
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
            eventHandlers={tileEventHandlers}
          />
        )}

        <ScaleControl />

        <MapInteractions
          zones={state.zones}
          indexedRoads={indexedRoads}
          reportMode={state.reportMode}
          pickMode={state.pickMode}
          onPickPoint={handlePickPoint}
          onReportRoad={(u, v) => {
            const bKey = `${Math.min(u, v)}-${Math.max(u, v)}`;
            const rd = indexedRoads.find((r) => r.bKey === bKey);
            setPendingReportRoad(
              rd || { u, v, bKey, label: `Road ${u}–${v}`, polyline: [] }
            );
          }}
          onHoverReportRoad={setHoverReportRoad}
          networkBounds={networkBounds}
          paddedMaxBounds={paddedMaxBounds}
          fitTrigger={state.fitTrigger}
          mode={state.mode}
          onSnapClick={handleSnapClick}
          onZoomChange={setZoom}
          layoutMode={layoutMode}
          tabletCollapsed={tabletCollapsed}
          zoomDeltaSeq={zoomDeltaSeq}
        />

        {/* Subtle hover preview while Report Flooded Road mode is active */}
        {state.reportMode && hoverReportRoad?.polyline?.length >= 2 && (
          <Polyline
            positions={hoverReportRoad.polyline}
            renderer={canvasRenderer}
            interactive={false}
            pathOptions={{
              color: '#fbbf24',
              weight: 7,
              opacity: 0.72,
              dashArray: '6 4',
            }}
          />
        )}

        {/* Imperative progressive-LOD Leaflet Canvas road layer (1 shared tooltip) */}
        <RoadNetworkLayer
          indexedRoads={indexedRoads}
          zoom={zoom}
          floodTimes={
            state.layers.flood &&
              state.plan?.flood_times &&
              Object.keys(state.plan.flood_times).length > 0
              ? state.plan.flood_times
              : null
          }
          timeMinute={state.time}
          bridgeMap={state.demo.active && state.layers.bridges ? bridgeMap : {}}
          tooltipBridgeMap={bridgeMap}
          reports={state.reports}
          blockedEdges={state.blockedEdges}
          reportMode={state.reportMode}
          isTouch={isTouch}
          onReportRoad={(u, v) => {
            const bKey = `${Math.min(u, v)}-${Math.max(u, v)}`;
            const rd = indexedRoads.find((r) => r.bKey === bKey);
            setPendingReportRoad(
              rd || { u, v, bKey, label: `Road ${u}–${v}`, polyline: [] }
            );
          }}
        />

        {/* Optional Blocked Direct Route (faded dotted red when toggled on) */}
        {state.layers.routes && state.showBlockedDirect && routeGeometries.map((rg, idx) =>
          rg.unsafePositions.length >= 2 ? (
            <Polyline
              key={`unsafe-${idx}`}
              positions={rg.unsafePositions}
              renderer={canvasRenderer}
              pathOptions={{
                color: '#dc2626',
                weight: 3.5,
                dashArray: '4 8',
                opacity: 0.55,
              }}
            >
              <Tooltip sticky={!isTouch}>
                <span>
                  Blocked direct route: floods at +{Math.round(rg.route.unsafe_flood_min)} min
                </span>
              </Tooltip>
            </Polyline>
          ) : null
        )}

        {/* Unselected Alternate Routes (distinct dashed indigo underneath selected route, click to activate) */}
        {state.layers.routes && routeGeometries.map((rg, idx) =>
          rg.positions.length >= 2 && idx !== state.selectedRouteIdx ? (
            <Polyline
              key={`route-alt-${idx}`}
              positions={rg.positions}
              renderer={canvasRenderer}
              eventHandlers={{
                click: () => dispatch({ type: 'SET_SELECTED_ROUTE', idx }),
              }}
              pathOptions={{
                color: isDark ? '#818cf8' : '#4f46e5',
                weight: 3.5,
                dashArray: '8 7',
                opacity: 0.78,
              }}
            >
              <Tooltip sticky={!isTouch}>
                <span>
                  Click to select {rg.route.label || 'Alternate'}:{' '}
                  {formatDistanceKm(getAuthoritativeDistanceM(rg.route, rg.totalMeters))} •{' '}
                  {formatTravelTimeMin(rg.route.time_min)}
                </span>
              </Tooltip>
            </Polyline>
          ) : null
        )}

        {/* Selected Active Route (bold bright cyan/teal with dark casing) */}
        {state.layers.routes && routeGeometries[state.selectedRouteIdx]?.positions?.length >= 2 && (
          <>
            <Polyline
              positions={routeGeometries[state.selectedRouteIdx].positions}
              renderer={canvasRenderer}
              interactive={false}
              pathOptions={{
                color: '#083344',
                weight: 9.5,
                opacity: 0.85,
              }}
            />
            <Polyline
              positions={routeGeometries[state.selectedRouteIdx].positions}
              renderer={canvasRenderer}
              pathOptions={{
                color: isDark ? '#14b8a6' : '#0284c7',
                weight: 5.5,
                opacity: 1,
              }}
            >
              <Tooltip sticky={!isTouch}>
                <span className="font-semibold">
                  {routeGeometries[state.selectedRouteIdx].route.label || 'Safest'}:{' '}
                  {formatDistanceKm(
                    getAuthoritativeDistanceM(
                      routeGeometries[state.selectedRouteIdx].route,
                      routeGeometries[state.selectedRouteIdx].totalMeters
                    )
                  )}{' '}
                  • {formatTravelTimeMin(routeGeometries[state.selectedRouteIdx].route.time_min)}
                </span>
              </Tooltip>
            </Polyline>
          </>
        )}

        <EffectsOverlay
          indexedRoads={indexedRoads}
          zoneById={zoneById}
          zoneByName={zoneByName}
          roadPolyMap={roadPolyMap}
          routeGeometries={routeGeometries}
          bridgeMap={bridgeMap}
        />

        <ConvoyAnimator
          routeGeometries={routeGeometries}
          fromZone={state.fromZone}
          selectedRouteIdx={state.selectedRouteIdx}
          convoyTrigger={state.convoyTrigger}
          convoyMode={state.convoyMode}
          convoySpeed={state.convoySpeed}
          convoyPaused={state.convoyPaused}
          gpsMode={state.gpsMode}
          userPos={state.userPos}
        />

        <HoverPreviewLayer onOutOfViewChange={setOutOfViewPreview} />

        <OfficialAlertLayer roadPolyMap={roadPolyMap} />

        {/* Draggable Custom DEST pin */}
        {state.destMode === 'custom' && state.destPos && (
          <Marker
            position={state.destPos}
            icon={destPinIcon}
            draggable={true}
            eventHandlers={destEventHandlers}
          >
            <Tooltip permanent direction="top" offset={[0, -14]}>
              <span className="font-bold text-sky-700">DEST (drag)</span>
            </Tooltip>
          </Marker>
        )}

        {/* Interactive Circular Markers with Popups (actual graph coordinates & C engine ETAs) */}
        {state.layers.shelters &&
          state.zones
            .filter((z) => z.is_shelter && z.lat && z.lng)
            .map((z) => {
              const isAssigned = Boolean(
                state.plan?.routes?.some((r) => r.to_shelter === z.name)
              );
              return (
                <Marker
                  key={`shelter-${z.id}`}
                  position={[z.lat, z.lng]}
                  icon={shelterCircleIcon(isAssigned)}
                >
                  <Popup>
                    <div className="text-xs leading-snug">
                      <div className="font-bold text-emerald-700">
                        {isAssigned ? 'SAFE SHELTER (Assigned)' : 'SAFE SHELTER'}
                      </div>
                      <div className="font-semibold text-slate-900">{cleanZoneName(z.name)}</div>
                      <div className="text-slate-600">Elevation: {Math.round(z.elev)} m</div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

        {state.layers.flood &&
          state.floods.map((fName) => {
            const z = zoneByName[fName];
            if (!z?.lat || !z?.lng) return null;
            const eta = state.plan?.flood_times?.[fName];
            const rem = eta !== undefined ? Math.max(0, eta - state.time) : 0;
            return (
              <Marker key={`flood-src-${fName}`} position={[z.lat, z.lng]} icon={floodSourceIcon}>
                <Popup>
                  <div className="text-xs leading-snug">
                    <div className="font-bold text-red-700">FLOOD SOURCE</div>
                    <div className="font-semibold text-slate-900">{cleanZoneName(z.name)}</div>
                    <div className="text-slate-600">Elevation: {Math.round(z.elev)} m</div>
                    <div className="mt-0.5 font-medium text-red-600">
                      {rem <= 0
                        ? 'Active flood origin (T+0 min)'
                        : `Predicted arrival: +${Math.ceil(rem)} min`}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {state.layers.flood &&
          state.plan?.flood_times &&
          Object.entries(state.plan.flood_times)
            .filter(([name]) => !state.floods.includes(name))
            .map(([name, eta]) => ({
              name,
              z: zoneByName[name],
              rem: eta - state.time,
              onRoute: Boolean(state.plan?.routes?.some((r) => r.path?.includes(name))),
            }))
            .filter((item) => item.z?.lat && item.z?.lng && item.rem < 20)
            .sort((a, b) => Number(b.onRoute) - Number(a.onRoute) || a.rem - b.rem)
            .slice(0, 6)
            .map(({ name, z, rem, onRoute }) => {
              const isFlooded = rem <= 0;
              const sev = isFlooded ? 'FLOODED' : rem < 5 ? 'CRITICAL' : 'AT RISK';
              return (
                <Marker key={`risk-${name}`} position={[z.lat, z.lng]} icon={atRiskIcon(isFlooded)}>
                  <Popup>
                    <div className="text-xs leading-snug">
                      <div className={`font-bold ${isFlooded ? 'text-red-700' : 'text-amber-700'}`}>
                        {sev} JUNCTION {onRoute ? '(Near Route)' : ''}
                      </div>
                      <div className="font-semibold text-slate-900">{cleanZoneName(name)}</div>
                      <div className="text-slate-600">Elevation: {Math.round(z.elev)} m</div>
                      <div className="mt-0.5 font-medium">
                        {isFlooded
                          ? 'Predicted flooded now'
                          : `Predicted flood in +${Math.ceil(rem)} min`}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              );
            })}

        {state.demo.active &&
          state.layers.bridges &&
          state.bridges.map((b, bIdx) => {
            const poly = roadPolyMap[`${b.u}-${b.v}`] || roadPolyMap[`${b.v}-${b.u}`];
            const nu = zoneById[b.u];
            const nv = zoneById[b.v];
            const mid = poly?.length
              ? poly[Math.floor(poly.length / 2)]
              : nu && nv
                ? [(nu.lat + nv.lat) / 2, (nu.lng + nv.lng) / 2]
                : null;
            if (!mid) return null;
            return (
              <Marker
                key={`bridge-mk-${b.u}-${b.v}`}
                position={mid}
                icon={bridgeCircleIcon(bIdx + 1)}
              >
                <Popup>
                  <div className="text-xs leading-snug">
                    <div className="font-bold text-amber-700">CRITICAL BRIDGE #{bIdx + 1}</div>
                    <div className="font-semibold text-slate-900">
                      {cleanZoneName(nu?.name || `Node ${b.u}`)} –{' '}
                      {cleanZoneName(nv?.name || `Node ${b.v}`)}
                    </div>
                    <div className="mt-0.5 text-slate-700">
                      If closed, cuts off <strong>{b.cut_off_count}</strong> zone(s) from all shelters.
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {state.userPos && (
          <Marker
            position={state.userPos}
            icon={isTouch ? userGpsIconTouch : userGpsIconDesktop}
            draggable={state.gpsMode === 'simulated'}
            eventHandlers={markerEventHandlers}
          >
            <Tooltip permanent direction="top" offset={[0, -14]}>
              <span className="font-bold text-teal-700">
                START{state.gpsMode === 'simulated' ? ' (drag)' : ''}
              </span>
            </Tooltip>
          </Marker>
        )}
      </MapContainer>

      {/* Subtle "Locate on Map" chip when a hovered dropdown location is outside the viewport */}
      {outOfViewPreview && (
        <button
          type="button"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('evac-locate-node', { detail: outOfViewPreview })
            )
          }
          className={`fixed top-[62px] left-1/2 z-[520] flex -translate-x-1/2 items-center gap-2 rounded-full border px-3.5 py-1.5 text-[11px] font-semibold shadow-lg backdrop-blur-md transition ${
            outOfViewPreview.kind === 'origin'
              ? 'border-blue-500/70 bg-blue-950/90 text-blue-100 hover:bg-blue-900'
              : 'border-amber-500/70 bg-amber-950/90 text-amber-100 hover:bg-amber-900'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              outOfViewPreview.kind === 'origin' ? 'bg-blue-400' : 'bg-amber-400'
            }`}
          />
          <span className="max-w-[200px] truncate">{outOfViewPreview.label}</span>
          <span className="underline">Locate on Map</span>
        </button>
      )}

      {/* Compact Citizen Flood Report Confirmation Card */}
      {pendingReportRoad && (() => {
        const cnt = state.reports?.[pendingReportRoad.bKey] || 0;
        const isCommunityFlooded =
          state.blockedEdges?.[pendingReportRoad.bKey] !== undefined || cnt >= 6;
        return (
          <div
            className={`fixed bottom-16 left-1/2 z-[560] w-[min(320px,calc(100vw-24px))] -translate-x-1/2 rounded-xl border p-3 text-xs shadow-2xl backdrop-blur-md ${
              isDark
                ? 'border-amber-500/60 bg-slate-900/95 text-slate-100'
                : 'border-amber-400 bg-white/97 text-slate-900'
            }`}
          >
            <div className="font-bold">Report Flooded Road</div>
            <div className="mt-0.5 truncate font-medium opacity-90">
              {pendingReportRoad.label}
            </div>
            <div
              className={`mt-1 text-[10.5px] font-semibold ${
                isCommunityFlooded ? 'text-red-400' : 'text-amber-400'
              }`}
            >
              {isCommunityFlooded
                ? `COMMUNITY-REPORTED FLOODED (${cnt} reports)`
                : `Community reports: ${cnt}/6`}
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  await submitRoadReport(pendingReportRoad.u, pendingReportRoad.v);
                  setPendingReportRoad(null);
                  dispatch({ type: 'TOGGLE_REPORT_MODE' });
                }}
                className="flex-1 rounded-md bg-red-600 py-1.5 text-[11px] font-bold text-white hover:bg-red-700"
              >
                SUBMIT FLOOD REPORT
              </button>
              <button
                type="button"
                onClick={() => setPendingReportRoad(null)}
                className={`rounded-md border px-2.5 py-1.5 text-[11px] font-semibold ${
                  isDark ? 'border-slate-700 text-slate-300' : 'border-slate-300 text-slate-700'
                }`}
              >
                Cancel
              </button>
            </div>
          </div>
        );
      })()}

      {/* Persistent Compact On-Map Legend (Desktop & Tablet) */}
      {(layoutMode === 'desktop' || layoutMode === 'tablet') && (
        <div
          className={`pointer-events-none fixed top-[60px] right-4 z-[480] flex flex-col gap-1 rounded-xl border px-3 py-2 text-[10px] font-medium shadow-sm backdrop-blur-md ${isDark
            ? 'border-slate-700/70 bg-slate-900/82 text-slate-300'
            : 'border-slate-300/90 bg-white/90 text-slate-700'
            }`}
        >
          <div className="flex items-center gap-2">
            <span className="h-[2.5px] w-4 rounded-full bg-[#22d3ee]" />
            <span>Recommended route</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-[2px] w-4 rounded-full bg-[#64748b]" />
            <span>Open / no modelled hazard</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-[2px] w-4 border-t-2 border-dashed border-[#f59e0b]" />
            <span>Flood expected (modelled)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-[3.5px] w-4 rounded-full bg-[#ef4444]" />
            <span>Modelled flooded / blocked</span>
          </div>
          <div className="mt-0.5 flex items-center gap-2.5 border-t border-slate-500/30 pt-1">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#16a34a]" /> Shelter*
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#dc2626]" /> Flood src
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-[#2563eb]" /> You
            </span>
          </div>
        </div>
      )}

      {/* Map Controls + Compact Layer Toggle Popover */}
      <div
        style={
          layoutMode === 'phone'
            ? { top: 'max(60px, calc(env(safe-area-inset-top) + 56px))' }
            : undefined
        }
        className={`fixed z-[500] flex flex-col items-end gap-2 ${layoutMode === 'phone' ? 'evac-map-controls-phone right-3' : 'right-4 bottom-12'
          }`}
      >
        {layersOpen && (
          <div
            className={`w-44 rounded-xl border p-2.5 text-[11px] shadow-xl backdrop-blur-md ${isDark
              ? 'border-slate-700 bg-slate-900/95 text-slate-200'
              : 'border-slate-300 bg-white/95 text-slate-800'
              }`}
          >
            <div className="mb-1.5 text-[10px] font-bold tracking-wider uppercase opacity-70">
              Map Layers
            </div>
            {[
              { key: 'flood', label: 'Flood & Sources' },
              { key: 'routes', label: 'Evac & Avoided Routes' },
              { key: 'bridges', label: 'Weak-Link Bridges' },
              { key: 'shelters', label: 'Safe Shelters' },
            ].map((item) => (
              <label key={item.key} className="flex cursor-pointer items-center justify-between py-1">
                <span>{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(state.layers[item.key])}
                  onChange={() => dispatch({ type: 'TOGGLE_LAYER', layer: item.key })}
                  className="accent-[#1A73E8]"
                />
              </label>
            ))}
            <label className="mt-1 flex cursor-pointer items-center justify-between border-t border-slate-500/25 pt-1.5">
              <span>OSM Basemap</span>
              <input
                type="checkbox"
                checked={state.tilesEnabled}
                onChange={() => dispatch({ type: 'TOGGLE_TILES' })}
                className="accent-[#1A73E8]"
              />
            </label>
          </div>
        )}

        <div
          className={`flex flex-col overflow-hidden rounded-xl border shadow-lg backdrop-blur-md ${isDark
            ? 'border-slate-700 bg-slate-900/90 text-slate-200'
            : 'border-slate-300 bg-white/95 text-slate-800'
            }`}
        >
          <button
            type="button"
            onClick={() => setZoomDeltaSeq((z) => ({ delta: 1, seq: z.seq + 1 }))}
            title="Zoom In"
            className="flex h-11 w-11 items-center justify-center text-base font-bold transition hover:bg-blue-500/10"
          >
            +
          </button>
          <div className="h-px bg-slate-500/25" />
          <button
            type="button"
            onClick={() => setZoomDeltaSeq((z) => ({ delta: -1, seq: z.seq + 1 }))}
            title="Zoom Out"
            className="flex h-11 w-11 items-center justify-center text-base font-bold transition hover:bg-blue-500/10"
          >
            −
          </button>
        </div>
        <button
          type="button"
          onClick={() => setLayersOpen((o) => !o)}
          title="Toggle Map Layers"
          className={`flex h-11 w-11 items-center justify-center rounded-xl border text-sm font-bold shadow-lg backdrop-blur-md transition ${layersOpen
            ? 'border-[#1A73E8] bg-[#1A73E8] text-white'
            : isDark
              ? 'border-slate-700 bg-slate-900/90 text-cyan-300 hover:bg-slate-800'
              : 'border-slate-300 bg-white/95 text-blue-700 hover:bg-slate-100'
            }`}
        >
          ☰
        </button>
        <button
          type="button"
          onClick={() => {
            dispatch({ type: 'TOGGLE_REPORT_MODE' });
            if (!state.reportMode) {
              addToast('Tap any road on the map to report flooding', 'warn');
            } else {
              setPendingReportRoad(null);
            }
          }}
          title="Report Flooded Road"
          aria-label="Report Flooded Road"
          className={`flex h-11 w-11 items-center justify-center rounded-xl border text-base font-bold shadow-lg backdrop-blur-md transition ${
            state.reportMode
              ? 'border-red-500 bg-red-600 text-white'
              : isDark
              ? 'border-slate-700 bg-slate-900/90 text-amber-400 hover:bg-slate-800'
              : 'border-slate-300 bg-white/95 text-amber-600 hover:bg-slate-100'
          }`}
        >
          ⚠
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'FIT_VIEW' })}
          title="Recenter Map"
          className={`flex h-11 w-11 items-center justify-center rounded-xl border text-base shadow-lg backdrop-blur-md transition ${isDark
            ? 'border-slate-700 bg-slate-900/90 text-cyan-300 hover:bg-slate-800'
            : 'border-slate-300 bg-white/95 text-blue-700 hover:bg-slate-100'
            }`}
        >
          ⌖
        </button>
      </div>
    </div>
  );
}
