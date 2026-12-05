import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { cleanZoneName, snapToNearestNode, useEvac } from '../App';

const userGpsIconDesktop = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;width:26px;height:26px;border-radius:50%;background:rgba(59,130,246,0.35);animation:ping 1.6s cubic-bezier(0,0,0.2,1) infinite;"></span>
    <span style="width:14px;height:14px;border-radius:50%;background:#2563eb;border:2.5px solid #ffffff;box-shadow:0 0 12px #3b82f6;"></span>
  </div>`,
  iconSize: [22, 22],
  iconAnchor: [11, 11],
});

const userGpsIconTouch = L.divIcon({
  className: '',
  html: `<div style="position:relative;width:30px;height:30px;display:flex;align-items:center;justify-content:center;">
    <span style="position:absolute;width:34px;height:34px;border-radius:50%;background:rgba(59,130,246,0.35);animation:ping 1.6s cubic-bezier(0,0,0.2,1) infinite;"></span>
    <span style="width:18px;height:18px;border-radius:50%;background:#2563eb;border:3px solid #ffffff;box-shadow:0 0 14px #3b82f6;"></span>
  </div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});

const DEFAULT_CENTER = [12.9225, 77.639];
const canvasRenderer = L.canvas({ padding: 0.5 });

const MAJOR_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);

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

function roadStyle(rc, zoom) {
  const zScale = Math.max(0.65, Math.min(2.2, 1 + (zoom - 14) * 0.28));
  switch (rc) {
    case 'motorway':
    case 'trunk':
    case 'primary':
      return { weight: 3.8 * zScale, baseOpacity: 0.85 };
    case 'secondary':
    case 'tertiary':
      return { weight: 2.4 * zScale, baseOpacity: 0.65 };
    default:
      return { weight: 1.2 * zScale, baseOpacity: zoom >= 15 ? 0.45 : 0.24 };
  }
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

function MapInteractions({ zones, fitTrigger, mode, onSnapClick, onZoomChange, layoutMode, tabletCollapsed, zoomDeltaSeq }) {
  const map = useMap();

  useEffect(() => {
    map.invalidateSize();
    const id = setTimeout(() => map.invalidateSize(), 260);
    return () => clearTimeout(id);
  }, [layoutMode, tabletCollapsed, map]);

  useEffect(() => {
    if (zoomDeltaSeq.seq === 0) return;
    if (zoomDeltaSeq.delta > 0) map.zoomIn();
    else map.zoomOut();
  }, [zoomDeltaSeq, map]);

  useEffect(() => {
    if (!zones.length) return;
    const latLngs = zones.filter((z) => z.lat && z.lng).map((z) => [z.lat, z.lng]);
    if (latLngs.length) {
      map.fitBounds(L.latLngBounds(latLngs), { padding: [36, 36] });
    }
  }, [fitTrigger, zones.length, map]);

  useMapEvents({
    zoomend() {
      onZoomChange(map.getZoom());
    },
    click(e) {
      window.dispatchEvent(new CustomEvent('evac-map-tap'));
      if (!zones.length) return;
      const { lat, lng } = e.latlng;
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
      if (best) onSnapClick(best, mode);
    },
  });

  return null;
}

function EffectsOverlay({ zoneById, zoneByName, roadPolyMap, routeGeometries, bridgeMap }) {
  const map = useMap();
  const { state, dispatch } = useEvac();
  const canvasRef = useRef(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const routeGeoRef = useRef(routeGeometries);
  routeGeoRef.current = routeGeometries;
  const simTimeRef = useRef(state.time);
  const lastSyncRef = useRef(0);
  const ripplesRef = useRef([]);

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
      for (const bx of placedBoxes) {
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

      if (st.playing && st.plan) {
        simTimeRef.current += dt * 4.0;
        if (simTimeRef.current > 60) simTimeRef.current = 0;
        if (nowMs - lastSyncRef.current > 90) {
          lastSyncRef.current = nowMs;
          dispatch({ type: 'SET_TIME', time: Math.round(simTimeRef.current * 2) / 2 });
        }
      }
      const simTime = simTimeRef.current;
      placedBoxes.length = 0;
      ctx.clearRect(0, 0, size.w, size.h);

      const floodTimes = st.plan?.flood_times || null;
      const airliftSet = new Set(st.plan?.airlift || []);
      const floodSet = new Set(st.floods);

      // 1. Smooth blurred water overlay along flooded roads & nodes
      if (floodTimes) {
        ctx.save();
        ctx.filter = 'blur(10px)';
        let blobs = 0;
        for (const z of st.zones) {
          if (blobs > 180) break;
          if (!z.lat || !z.lng) continue;
          const ft = floodTimes[z.name];
          if (ft === undefined || ft > simTime) continue;
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          if (pt.x < -50 || pt.x > size.w + 50 || pt.y < -50 || pt.y > size.h + 50) continue;
          blobs++;
          const r = 18 + Math.min(26, (simTime - ft) * 1.1);
          const grad = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, r);
          grad.addColorStop(0, 'rgba(239, 68, 68, 0.34)');
          grad.addColorStop(0.55, 'rgba(37, 99, 235, 0.28)');
          grad.addColorStop(1, 'rgba(37, 99, 235, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 2. Flood Source Markers (blue pulsing marker labelled "Flood source")
      for (const fname of st.floods) {
        const z = zoneByName[fname];
        if (!z?.lat || !z?.lng) continue;
        const pt = map.latLngToContainerPoint([z.lat, z.lng]);
        const ph = (t * 0.85) % 1;
        ctx.save();
        ctx.strokeStyle = `rgba(59, 130, 246, ${(1 - ph) * 0.95})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 8 + ph * 24, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#3b82f6';
        ctx.shadowColor = '#3b82f6';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.restore();
        drawPill('Flood source', pt.x, pt.y - 18, 'rgba(30, 64, 175, 0.92)', '#eff6ff', '#60a5fa');
      }

      // 2b. Gold Weak-Link Bridges: ONE numbered badge (rank + "cuts off N") & Closed 'X' Markers
      st.bridges.forEach((b, bIdx) => {
        const key = `${Math.min(b.u, b.v)}-${Math.max(b.u, b.v)}`;
        const poly = roadPolyMap[`${b.u}-${b.v}`] || roadPolyMap[`${b.v}-${b.u}`];
        const nu = zoneById[b.u];
        const nv = zoneById[b.v];
        const mid = poly?.length
          ? poly[Math.floor(poly.length / 2)]
          : nu && nv
          ? [(nu.lat + nv.lat) / 2, (nu.lng + nv.lng) / 2]
          : null;
        if (!mid) return;
        const pt = map.latLngToContainerPoint(mid);
        if (pt.x < -30 || pt.x > size.w + 30 || pt.y < -30 || pt.y > size.h + 30) return;
        drawPill(
          `#${bIdx + 1} · cuts off ${b.cut_off_count}`,
          pt.x,
          pt.y,
          'rgba(255, 212, 0, 0.96)',
          '#111827',
          '#ca8a04',
          true
        );
        void key;
      });

      for (const road of st.geometry) {
        if (!road.polyline?.length) continue;
        const nu = zoneById[road.u];
        const nv = zoneById[road.v];
        if (!nu || !nv) continue;
        const bKey = `${Math.min(road.u, road.v)}-${Math.max(road.u, road.v)}`;
        const observedFlooded = st.blockedEdges?.[bKey] !== undefined;

        let eta = Infinity;
        if (floodTimes) {
          eta = Math.min(floodTimes[nu.name] ?? Infinity, floodTimes[nv.name] ?? Infinity);
        }
        const isClosed = observedFlooded || (floodTimes && eta - simTime <= 0);
        if (isClosed) {
          let dist = 0;
          let nextX = 100;
          for (let i = 0; i + 1 < road.polyline.length; i++) {
            const d = haversineM(road.polyline[i], road.polyline[i + 1]);
            while (dist + d >= nextX && d > 0) {
              const frac = (nextX - dist) / d;
              const lat = road.polyline[i][0] + (road.polyline[i + 1][0] - road.polyline[i][0]) * frac;
              const lng = road.polyline[i][1] + (road.polyline[i + 1][1] - road.polyline[i][1]) * frac;
              const xp = map.latLngToContainerPoint([lat, lng]);
              if (xp.x >= 0 && xp.x <= size.w && xp.y >= 0 && xp.y <= size.h) {
                ctx.save();
                ctx.strokeStyle = '#ffffff';
                ctx.fillStyle = '#dc2626';
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.arc(xp.x, xp.y, 6, 0, Math.PI * 2);
                ctx.fill();
                ctx.beginPath();
                ctx.moveTo(xp.x - 2.8, xp.y - 2.8);
                ctx.lineTo(xp.x + 2.8, xp.y + 2.8);
                ctx.moveTo(xp.x + 2.8, xp.y - 2.8);
                ctx.lineTo(xp.x - 2.8, xp.y + 2.8);
                ctx.stroke();
                ctx.restore();
              }
              nextX += 200;
            }
            dist += d;
          }
        }
      }

      // 3. Shelters (bright green beacon + name) & Airlift radar rings
      for (const z of st.zones) {
        if (!z.lat || !z.lng) continue;
        if (z.is_shelter) {
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          const ph = (t * 0.55 + z.id * 0.1) % 1;
          ctx.save();
          ctx.strokeStyle = `rgba(34, 197, 94, ${(1 - ph) * 0.85})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 8 + ph * 20, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = '#22c55e';
          ctx.shadowColor = '#22c55e';
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y - 7);
          ctx.lineTo(pt.x + 6, pt.y);
          ctx.lineTo(pt.x, pt.y + 7);
          ctx.lineTo(pt.x - 6, pt.y);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          drawPill(`★ ${cleanZoneName(z.name)}`, pt.x, pt.y - 18, 'rgba(6, 78, 59, 0.9)', '#86efac', '#22c55e');
        }

        if (airliftSet.has(z.name)) {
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

      // 4. Zoom >= 16 Detail: junction names, road names, flood-time badges
      if (zoom >= 16) {
        let jCount = 0;
        for (const z of st.zones) {
          if (jCount > 24 || z.is_shelter || floodSet.has(z.name)) continue;
          if (!z.lat || !z.lng) continue;
          const pt = map.latLngToContainerPoint([z.lat, z.lng]);
          if (pt.x < 40 || pt.x > size.w - 40 || pt.y < 40 || pt.y > size.h - 40) continue;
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

        let rLabelCount = 0;
        for (const road of st.geometry) {
          if (rLabelCount > 25 || !road.polyline?.length) continue;
          const nu = zoneById[road.u];
          const nv = zoneById[road.v];
          if (!nu || !nv) continue;
          const mid = road.polyline[Math.floor(road.polyline.length / 2)];
          const pt = map.latLngToContainerPoint(mid);
          if (pt.x < 40 || pt.x > size.w - 40 || pt.y < 40 || pt.y > size.h - 40) continue;

          if (floodTimes) {
            const eta = Math.min(floodTimes[nu.name] ?? Infinity, floodTimes[nv.name] ?? Infinity);
            const rem = eta - simTime;
            if (rem <= 0) {
              drawPill('Flooded', pt.x, pt.y, 'rgba(220, 38, 38, 0.9)', '#ffffff');
              rLabelCount++;
              continue;
            } else if (rem < 10) {
              drawPill(`floods in ${Math.ceil(rem)} min`, pt.x, pt.y, 'rgba(180, 83, 9, 0.92)', '#fef3c7', '#f59e0b');
              rLabelCount++;
              continue;
            }
          }

          if (MAJOR_CLASSES.has(road.road_class)) {
            const street = cleanZoneName(nu.name.split('_&_')[0]);
            if (street && !street.startsWith('node')) {
              ctx.save();
              ctx.font = '500 10px Inter, system-ui, sans-serif';
              ctx.textAlign = 'center';
              ctx.lineWidth = 2.5;
              ctx.strokeStyle = 'rgba(8, 13, 24, 0.85)';
              ctx.strokeText(street, pt.x, pt.y);
              ctx.fillStyle = '#94a3b8';
              ctx.fillText(street, pt.x, pt.y);
              ctx.restore();
              rLabelCount++;
            }
          }
        }
      }

      // 5. Zoom-dependent Route Distance Ticks, Midpoint Badge (once), Unsafe Route Label & Convoys
      for (let rIdx = 0; rIdx < routeGeoRef.current.length; rIdx++) {
        const rg = routeGeoRef.current[rIdx];
        const pts = rg.positions;
        if (pts.length < 2) continue;

        // Total badge at midpoint (always shown once)
        if (rg.midLatLng) {
          const mp = map.latLngToContainerPoint(rg.midLatLng);
          const km = (rg.totalMeters / 1000).toFixed(1);
          drawPill(
            `${km} km · ${rg.route.time_min.toFixed(1)} min`,
            mp.x,
            mp.y - 18,
            'rgba(8, 145, 178, 0.95)',
            '#ffffff',
            '#67e8f9',
            true
          );
        }

        // Zoom-dependent distance ticks with collision skipping
        if (zoom >= 15) {
          const ticks = zoom >= 17 ? rg.ticks250 : rg.ticks1000;
          for (const tk of ticks) {
            const p = map.latLngToContainerPoint(tk.latLng);
            drawPill(
              tk.label,
              p.x,
              p.y,
              'rgba(15, 23, 42, 0.88)',
              '#67e8f9',
              'rgba(34,211,238,0.45)',
              true
            );
          }
        }

        // Unsafe shortest route label
        if (rg.unsafeMid && rg.route.unsafe_flood_min !== undefined) {
          const up = map.latLngToContainerPoint(rg.unsafeMid);
          drawPill(
            `Shortest route: floods at +${Math.round(rg.route.unsafe_flood_min)} min, avoided`,
            up.x,
            up.y + 16,
            'rgba(30, 41, 59, 0.92)',
            '#cbd5e1',
            '#64748b',
            true
          );
        }
      }

      // 6. Click ripples
      ripplesRef.current = ripplesRef.current.filter((rp) => nowMs - rp.start < 650);
      for (const rp of ripplesRef.current) {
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

// Single-shot ease-in-out convoy animation (4-8s), stops at shelter with 2s "Arrived" pulse.
// Does NOT loop and does NOT auto-restart on timeline/replan changes.
function ConvoyAnimator({ routeGeometries, fromZone, convoyTrigger }) {
  const map = useMap();
  const pendingTriggerRef = useRef(0);
  const lastHandledTriggerRef = useRef(0);
  const rafRef = useRef(0);
  const markerRef = useRef(null);
  const pulseRef = useRef(null);

  useEffect(() => {
    if (convoyTrigger > 0 && convoyTrigger !== lastHandledTriggerRef.current) {
      pendingTriggerRef.current = convoyTrigger;
    }
  }, [convoyTrigger]);

  useEffect(() => {
    const cleanup = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      if (pulseRef.current) {
        pulseRef.current.remove();
        pulseRef.current = null;
      }
    };

    cleanup();

    const targetRg =
      routeGeometries.find((rg) => rg.route.from === fromZone) || routeGeometries[0];

    if (
      !targetRg ||
      targetRg.positions.length < 2 ||
      pendingTriggerRef.current === 0
    ) {
      return cleanup;
    }

    lastHandledTriggerRef.current = pendingTriggerRef.current;
    pendingTriggerRef.current = 0;

    const pts = targetRg.positions;
    const durationMs = Math.max(4000, Math.min(8000, 3500 + targetRg.totalMeters * 1.2));
    const startMs = performance.now();
    let arrivedAtMs = null;

    const marker = L.circleMarker(pts[0], {
      renderer: canvasRenderer,
      radius: 6.5,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#22d3ee',
      fillOpacity: 1,
    }).addTo(map);
    markerRef.current = marker;

    const step = (nowMs) => {
      const raw = Math.min(1, (nowMs - startMs) / durationMs);
      const ease = raw < 0.5 ? 2 * raw * raw : 1 - Math.pow(-2 * raw + 2, 2) / 2;

      const fIdx = ease * (pts.length - 1);
      const idx = Math.min(pts.length - 2, Math.floor(fIdx));
      const frac = fIdx - idx;
      const lat = pts[idx][0] + (pts[idx + 1][0] - pts[idx][0]) * frac;
      const lng = pts[idx][1] + (pts[idx + 1][1] - pts[idx][1]) * frac;
      marker.setLatLng([lat, lng]);

      if (raw < 1) {
        rafRef.current = requestAnimationFrame(step);
        return;
      }

      if (arrivedAtMs === null) {
        arrivedAtMs = nowMs;
        marker.bindTooltip('Arrived', { permanent: true, direction: 'top', offset: [0, -8] }).openTooltip();
        pulseRef.current = L.circleMarker(pts[pts.length - 1], {
          renderer: canvasRenderer,
          radius: 10,
          color: '#22c55e',
          weight: 2,
          fillColor: '#22c55e',
          fillOpacity: 0.35,
          opacity: 0.9,
        }).addTo(map);
      }

      const post = nowMs - arrivedAtMs;
      if (post < 2000) {
        const fade = 1 - post / 2000;
        if (pulseRef.current) {
          pulseRef.current.setRadius(10 + (post / 2000) * 18);
          pulseRef.current.setStyle({ opacity: fade * 0.9, fillOpacity: fade * 0.35 });
        }
        rafRef.current = requestAnimationFrame(step);
      } else {
        if (pulseRef.current) {
          pulseRef.current.remove();
          pulseRef.current = null;
        }
        if (markerRef.current) {
          markerRef.current.closeTooltip();
        }
        rafRef.current = 0;
      }
    };

    rafRef.current = requestAnimationFrame(step);
    return cleanup;
  }, [map, routeGeometries, fromZone, convoyTrigger]);

  return null;
}

export default function MapCanvas() {
  const { state, dispatch, layoutMode, isTouch, tabletCollapsed, addToast, submitRoadReport } = useEvac();
  const [zoom, setZoom] = useState(14);
  const [tileErrors, setTileErrors] = useState(0);
  const [zoomDeltaSeq, setZoomDeltaSeq] = useState({ delta: 0, seq: 0 });

  useEffect(() => {
    if (state.online) {
      setTileErrors(0);
    }
  }, [state.online]);

  const showTiles = state.tilesEnabled && state.online && tileErrors < 3;

  const { zoneById, zoneByName } = useMemo(() => {
    const byId = {};
    const byName = {};
    for (const z of state.zones) {
      byId[z.id] = z;
      byName[z.name] = z;
    }
    return { zoneById: byId, zoneByName: byName };
  }, [state.zones]);

  const roadPolyMap = useMemo(() => {
    const map = {};
    for (const g of state.geometry) {
      if (!g.polyline || g.polyline.length < 2) continue;
      map[`${g.u}-${g.v}`] = g.polyline;
      map[`${g.v}-${g.u}`] = [...g.polyline].reverse();
    }
    return map;
  }, [state.geometry]);

  const bridgeMap = useMemo(() => {
    const m = {};
    for (const b of state.bridges) {
      m[`${Math.min(b.u, b.v)}-${Math.max(b.u, b.v)}`] = b;
    }
    return m;
  }, [state.bridges]);

  const stitchPath = (pathNames) => {
    const positions = [];
    for (let i = 0; i + 1 < pathNames.length; i++) {
      const nu = zoneByName[pathNames[i]];
      const nv = zoneByName[pathNames[i + 1]];
      if (!nu || !nv) continue;
      const seg = roadPolyMap[`${nu.id}-${nv.id}`];
      if (seg && seg.length >= 2) {
        positions.push(...seg);
      } else if (nu.lat && nv.lat) {
        positions.push([nu.lat, nu.lng], [nv.lat, nv.lng]);
      }
    }
    return positions;
  };

  // Precompute safe route polylines, 250m & 1km ticks, midpoint badge, and avoided shortest route
  const routeGeometries = useMemo(() => {
    if (!state.plan?.routes) return [];
    return state.plan.routes.map((r) => {
      const positions = stitchPath(r.path || []);
      let totalMeters = 0;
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
      }

      const midLatLng = positions.length ? positions[Math.floor(positions.length / 2)] : null;
      const unsafePositions = r.unsafe_path ? stitchPath(r.unsafe_path) : [];
      const unsafeMid = unsafePositions.length
        ? unsafePositions[Math.floor(unsafePositions.length / 2)]
        : null;

      return {
        route: r,
        positions,
        totalMeters,
        ticks250,
        ticks1000,
        midLatLng,
        unsafePositions,
        unsafeMid,
      };
    });
  }, [state.plan, zoneByName, roadPolyMap]);

  const handleSnapClick = (zone, mode) => {
    if (state.uiMode !== 'command') return;
    window.dispatchEvent(
      new CustomEvent('evac-ripple', {
        detail: {
          lat: zone.lat,
          lng: zone.lng,
          color: mode === 'flood' ? '#3b82f6' : '#22d3ee',
          start: performance.now(),
        },
      })
    );
    dispatch({ type: 'TOGGLE_ZONE', name: zone.name });
    addToast(
      `${mode === 'flood' ? 'Flood source' : 'Extra evac'}: ${cleanZoneName(zone.name)}`,
      'info'
    );
  };

  const zonesRef = useRef(state.zones);
  zonesRef.current = state.zones;

  const handleUserDragEnd = useCallback(
    (e) => {
      const { lat, lng } = e.target.getLatLng();
      const snapped = snapToNearestNode(zonesRef.current, lat, lng);
      if (snapped) {
        dispatch({ type: 'SET_USER_POS', pos: [lat, lng], nodeName: snapped.name });
      }
    },
    [dispatch]
  );

  const markerEventHandlers = useMemo(
    () => ({ dragend: handleUserDragEnd }),
    [handleUserDragEnd]
  );

  const floodTimes = state.plan?.flood_times || null;

  return (
    <div className="fixed inset-0 h-[100dvh] w-screen overflow-hidden bg-[#0b1020]">
      <MapContainer
        center={DEFAULT_CENTER}
        zoom={14}
        zoomControl={false}
        preferCanvas={true}
        renderer={canvasRenderer}
        className={`h-full w-full bg-[#0b1020] ${!showTiles ? 'no-tiles-grid' : ''}`}
      >
        {showTiles && (
          <TileLayer
            url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
            attribution="&copy; OpenStreetMap contributors"
            eventHandlers={{
              tileload: () => {
                setTileErrors(0);
              },
              tileerror: () => {
                setTileErrors((c) => {
                  const next = c + 1;
                  if (next >= 3) {
                    dispatch({ type: 'SET_ONLINE', online: false });
                  }
                  return next;
                });
              },
            }}
          />
        )}

        <ScaleControl />

        <MapInteractions
          zones={state.zones}
          fitTrigger={state.fitTrigger}
          mode={state.mode}
          onSnapClick={handleSnapClick}
          onZoomChange={setZoom}
          layoutMode={layoutMode}
          tabletCollapsed={tabletCollapsed}
          zoomDeltaSeq={zoomDeltaSeq}
        />

        {/* Real Roads from city_geometry.json */}
        {state.geometry.map((road, idx) => {
          const nu = zoneById[road.u];
          const nv = zoneById[road.v];
          if (!nu || !nv || !road.polyline?.length) return null;

          const bKey = `${Math.min(road.u, road.v)}-${Math.max(road.u, road.v)}`;
          const bridge = bridgeMap[bKey];
          const repCount = state.reports?.[bKey] || 0;
          const observedFlooded = state.blockedEdges?.[bKey] !== undefined;
          const isMajor = MAJOR_CLASSES.has(road.road_class);

          let eta = Infinity;
          if (floodTimes) {
            eta = Math.min(floodTimes[nu.name] ?? Infinity, floodTimes[nv.name] ?? Infinity);
          }
          const rem = eta - state.time;
          const isFlooded = observedFlooded || (floodTimes && rem <= 0);
          const isSoon = !isFlooded && floodTimes && rem > 0 && rem < 10;

          // At zoom < 14, hide minor residential roads unless they are bridges, reported, or flooding
          if (zoom < 14 && !isMajor && !bridge && !isFlooded && !isSoon && repCount === 0) {
            return null;
          }

          const stStyle = roadStyle(road.road_class, zoom);
          let color = '#10b981';
          let opacity = stStyle.baseOpacity;
          let weight = stStyle.weight;
          let dashArray = null;

          if (bridge) {
            color = '#FFD400';
            weight = Math.max(4, weight + 1.4);
            opacity = 0.95;
            dashArray = null;
          } else if (isFlooded) {
            color = '#ef4444';
            weight = Math.max(3.5, weight + 2.0);
            opacity = 0.96;
            dashArray = null;
          } else if (isSoon || repCount > 0) {
            color = '#f59e0b';
            weight = Math.max(2.5, weight + 0.8);
            opacity = 0.95;
            dashArray = '6 6';
          }

          const roadLabel = cleanZoneName(nu.name.split('_&_')[0]) || `${cleanZoneName(nu.name)} – ${cleanZoneName(nv.name)}`;
          const statusLabel = isFlooded
            ? 'Closed'
            : isSoon
            ? 'Floods soon'
            : bridge
            ? 'Weak-link bridge'
            : 'Safe';
          const etaText = observedFlooded
            ? `Flooded since ${Math.max(0, Math.round(state.time - (state.blockedEdges?.[bKey] ?? state.time)))} min ago`
            : isFinite(eta)
            ? rem <= 0
              ? `Flooded since ${Math.abs(Math.round(rem))} min ago`
              : `Floods in ${Math.ceil(rem)} min`
            : 'Dry / clear';

          return (
            <Polyline
              key={`r-${road.u}-${road.v}-${idx}`}
              positions={road.polyline}
              renderer={canvasRenderer}
              pathOptions={{ color, weight, dashArray, opacity }}
              eventHandlers={{
                click: (e) => {
                  if (state.reportMode) {
                    L.DomEvent.stopPropagation(e);
                    submitRoadReport(road.u, road.v);
                  }
                },
              }}
            >
              <Tooltip sticky={!isTouch}>
                <div className="text-xs leading-snug">
                  <div className="font-bold text-slate-900">{roadLabel}</div>
                  <div className="text-[11px] text-slate-700">
                    Status: <strong>{statusLabel}</strong> · {etaText}
                  </div>
                  {bridge && (
                    <div className="mt-0.5 font-semibold text-amber-700">
                      ⚠ Single point of failure: cuts off {bridge.cut_off_count} zone(s)
                    </div>
                  )}
                  {repCount > 0 && (
                    <div className="mt-0.5 text-[11px] font-semibold text-red-700">
                      Citizen reports: {repCount}/3
                    </div>
                  )}
                </div>
              </Tooltip>
            </Polyline>
          );
        })}

        {/* Avoided Shortest Route (Dijkstra ignoring flood) as dashed grey line */}
        {routeGeometries.map((rg, idx) =>
          rg.unsafePositions.length >= 2 ? (
            <Polyline
              key={`unsafe-${idx}`}
              positions={rg.unsafePositions}
              renderer={canvasRenderer}
              pathOptions={{
                color: '#94a3b8',
                weight: 3.5,
                dashArray: '8 8',
                opacity: 0.85,
              }}
            >
              <Tooltip sticky={!isTouch}>
                <span>
                  Shortest route: floods at +{Math.round(rg.route.unsafe_flood_min)} min, avoided
                </span>
              </Tooltip>
            </Polyline>
          ) : null
        )}

        {/* Glowing Cyan Safe Evacuation Routes */}
        {routeGeometries.map((rg, idx) =>
          rg.positions.length >= 2 ? (
            <Polyline
              key={`route-${idx}`}
              positions={rg.positions}
              renderer={canvasRenderer}
              pathOptions={{
                color: '#22d3ee',
                weight: 5,
                opacity: 0.98,
              }}
            >
              <Tooltip sticky={!isTouch}>
                <span className="font-semibold">
                  {cleanZoneName(rg.route.from)} → {cleanZoneName(rg.route.to_shelter)} (
                  {(rg.totalMeters / 1000).toFixed(1)} km · {rg.route.time_min.toFixed(1)} min)
                </span>
              </Tooltip>
            </Polyline>
          ) : null
        )}

        <EffectsOverlay
          zoneById={zoneById}
          zoneByName={zoneByName}
          roadPolyMap={roadPolyMap}
          routeGeometries={routeGeometries}
          bridgeMap={bridgeMap}
        />

        <ConvoyAnimator
          routeGeometries={routeGeometries}
          fromZone={state.fromZone}
          convoyTrigger={state.convoyTrigger}
        />

        {/* Blue pulsing "You are here" / draggable "Simulated GPS (drag me)" marker */}
        {state.userPos && (
          <Marker
            position={state.userPos}
            icon={isTouch ? userGpsIconTouch : userGpsIconDesktop}
            draggable={state.gpsMode === 'simulated'}
            eventHandlers={markerEventHandlers}
          >
            <Tooltip permanent direction="top" offset={[0, -12]}>
              <span className="font-semibold text-blue-700">
                {state.gpsMode === 'simulated' ? 'Simulated GPS (drag me)' : 'You are here'}
              </span>
            </Tooltip>
          </Marker>
        )}
      </MapContainer>

      {/* Map Controls: Top-Right on Phone, Bottom-Right on Desktop/Tablet/Landscape (44x44px) */}
      <div
        style={
          layoutMode === 'phone'
            ? { top: 'max(12px, env(safe-area-inset-top))' }
            : undefined
        }
        className={`fixed z-[500] flex flex-col gap-2 ${
          layoutMode === 'phone' ? 'right-3' : 'right-4 bottom-12'
        }`}
      >
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900/90 text-slate-200 shadow-lg backdrop-blur-md">
          <button
            type="button"
            onClick={() => setZoomDeltaSeq((z) => ({ delta: 1, seq: z.seq + 1 }))}
            title="Zoom In"
            className="flex h-11 w-11 items-center justify-center text-base font-bold transition hover:bg-slate-800"
          >
            +
          </button>
          <div className="h-px bg-slate-700" />
          <button
            type="button"
            onClick={() => setZoomDeltaSeq((z) => ({ delta: -1, seq: z.seq + 1 }))}
            title="Zoom Out"
            className="flex h-11 w-11 items-center justify-center text-base font-bold transition hover:bg-slate-800"
          >
            −
          </button>
        </div>
        <button
          type="button"
          onClick={() => dispatch({ type: 'TOGGLE_TILES' })}
          title={state.tilesEnabled ? 'Switch to No-Tiles Offline Mode' : 'Enable OpenStreetMap Tiles'}
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900/90 text-xs font-bold text-cyan-300 shadow-lg backdrop-blur-md transition hover:bg-slate-800"
        >
          {state.tilesEnabled ? '🗺' : '⬛'}
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: 'FIT_VIEW' })}
          title="Recenter Map"
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-700 bg-slate-900/90 text-base text-cyan-300 shadow-lg backdrop-blur-md transition hover:bg-slate-800"
        >
          ⌖
        </button>
      </div>
    </div>
  );
}
