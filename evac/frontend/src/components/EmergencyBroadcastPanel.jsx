import { useMemo, useState } from 'react';
import { publishOfficialAlert } from '../api';
import { cleanZoneName, useEvac } from '../App';

const TEMPLATES = [
  {
    id: 'flood',
    label: 'Flood Warning',
    severity: 'WARNING',
    defaultExpiryMin: 180,
    buildTitle: (area) => `Flood Warning — ${area}`,
    buildMessage: (area) =>
      `Waterlogging and rising water levels expected around ${area}. Avoid low-lying stretches and monitor EvacMaps.`,
  },
  {
    id: 'rain',
    label: 'Heavy Rainfall Warning',
    severity: 'WARNING',
    defaultExpiryMin: 180,
    buildTitle: (area) => `Heavy Rainfall Warning — ${area}`,
    buildMessage: (area) =>
      `Heavy monsoon rainfall forecast across ${area}. Delay non-essential travel and monitor updates.`,
  },
  {
    id: 'avoid_road',
    label: 'Avoid This Road',
    severity: 'WARNING',
    defaultExpiryMin: 60,
    buildTitle: (area) => `Avoid Road — ${area}`,
    buildMessage: (area) =>
      `Hazardous conditions reported along ${area}. Use alternate interior corridors.`,
  },
  {
    id: 'evac',
    label: 'Evacuation Advisory',
    severity: 'CRITICAL',
    defaultExpiryMin: 180,
    buildTitle: (area) => `Evacuation Advisory — ${area}`,
    buildMessage: (area) =>
      `Immediate evacuation advised for low-lying zones in ${area}. Follow designated safe routes to the nearest shelter.`,
  },
  {
    id: 'safety',
    label: 'Public Safety Information',
    severity: 'INFORMATION',
    defaultExpiryMin: 360,
    buildTitle: (area) => `Public Safety Information — ${area}`,
    buildMessage: (area) =>
      `Stay clear of flooded drains and downed cables in ${area}. Keep phones charged.`,
  },
  {
    id: 'helpline',
    label: 'Emergency Helpline Update',
    severity: 'INFORMATION',
    defaultExpiryMin: 360,
    buildTitle: (area) => `Emergency Helpline Update — ${area}`,
    buildMessage: (area) =>
      `Emergency Response: 112 · Disaster Helpline (Demo): 1070. Designated shelters in ${area} remain accessible.`,
  },
];

const AREAS = [
  { id: 'Agara Lake', scope: 'locality', lat: 12.922, lng: 77.649 },
  { id: 'HSR Layout', scope: 'locality', lat: 12.912, lng: 77.641 },
  { id: 'Koramangala', scope: 'locality', lat: 12.931, lng: 77.629 },
  { id: 'Silk Board', scope: 'locality', lat: 12.917, lng: 77.624 },
  { id: 'Bellandur', scope: 'locality', lat: 12.926, lng: 77.654 },
  { id: 'Bengaluru study area', scope: 'city', lat: 12.922, lng: 77.638 },
  { id: 'Selected junction', scope: 'locality', lat: null, lng: null },
];

function notifyAllTabs() {
  window.dispatchEvent(new CustomEvent('evac-alerts-refresh'));
  try {
    const ch = new BroadcastChannel('evac-alerts-sync');
    ch.postMessage({ type: 'alerts-updated', ts: Date.now() });
    ch.close();
  } catch {
    // ignore if BroadcastChannel unavailable
  }
}

export default function EmergencyBroadcastPanel() {
  const { state, addToast } = useEvac();
  const isDark = state.theme === 'dark';

  const [templateId, setTemplateId] = useState('flood');
  const [area, setArea] = useState('Agara Lake');
  const [extraNote, setExtraNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastPublished, setLastPublished] = useState('');

  const template = useMemo(
    () => TEMPLATES.find((t) => t.id === templateId) || TEMPLATES[0],
    [templateId]
  );

  const resolvedAreaLabel =
    area === 'Selected junction' && state.fromZone ? cleanZoneName(state.fromZone) : area;

  const resolveCoords = () => {
    const chosen = AREAS.find((a) => a.id === area) || AREAS[0];
    if (area === 'Selected junction' && state.userPos) {
      return { lat: state.userPos[0], lng: state.userPos[1], scope: 'locality' };
    }
    return { lat: chosen.lat, lng: chosen.lng, scope: chosen.scope };
  };

  const autoTitle = template.buildTitle(resolvedAreaLabel);
  const autoMessage = useMemo(() => {
    const base = template.buildMessage(resolvedAreaLabel);
    return extraNote.trim() ? `${base} ${extraNote.trim()}` : base;
  }, [template, resolvedAreaLabel, extraNote]);

  const handlePublish = async () => {
    setBusy(true);
    try {
      const coords = resolveCoords();
      const res = await publishOfficialAlert({
        title: autoTitle,
        message: autoMessage,
        severity: template.severity,
        scope: coords.scope,
        area: resolvedAreaLabel,
        lat: coords.lat,
        lng: coords.lng,
        closed_edges: [],
        apply_closures: false,
        expires_minutes: template.defaultExpiryMin,
      });
      setExtraNote('');
      setLastPublished(`Published: ${res.alert.title}`);
      notifyAllTabs();
      addToast(`Published ${res.alert.title}`, 'info');
    } catch (err) {
      addToast(`Publish failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cardCls = isDark
    ? 'border-[#30363d] bg-[#0d1117]/65 text-[#e6edf3]'
    : 'border-[#d0d7de] bg-[#f6f8fa] text-[#1f2328]';
  const inputCls = isDark
    ? 'border-[#30363d] bg-[#161b22] text-[#e6edf3]'
    : 'border-[#d0d7de] bg-white text-[#1f2328]';
  const subCls = isDark ? 'text-[#8b949e]' : 'text-[#57606a]';

  return (
    <div className={`space-y-2.5 rounded-xl border p-3 text-[11px] ${cardCls}`}>
      <div className="text-xs font-bold">Broadcast Alert</div>

      <select
        aria-label="Announcement type"
        value={templateId}
        onChange={(e) => setTemplateId(e.target.value)}
        className={`w-full rounded border px-2 py-1.5 text-[11px] font-semibold outline-none ${inputCls}`}
      >
        {TEMPLATES.map((t) => (
          <option key={t.id} value={t.id}>
            {t.label}
          </option>
        ))}
      </select>

      <select
        aria-label="Affected area"
        value={area}
        onChange={(e) => setArea(e.target.value)}
        className={`w-full rounded border px-2 py-1.5 text-[11px] font-medium outline-none ${inputCls}`}
      >
        {AREAS.map((a) => (
          <option key={a.id} value={a.id}>{a.id}</option>
        ))}
      </select>

      <div className={`rounded-md border p-2 text-[10px] leading-snug ${inputCls}`}>
        <div className="flex items-center justify-between gap-2 font-semibold">
          <span className={template.severity === 'CRITICAL' ? 'text-red-400' : template.severity === 'WARNING' ? 'text-amber-400' : 'text-sky-400'}>
            {template.severity}
          </span>
          <span className={subCls}>
            Expires in {template.defaultExpiryMin >= 60 ? `${template.defaultExpiryMin / 60}h` : `${template.defaultExpiryMin}m`}
          </span>
        </div>
        <div className="mt-0.5 font-bold">{autoTitle}</div>
        <div className={`mt-0.5 ${subCls}`}>{autoMessage}</div>
      </div>

      <details className={`text-[10px] ${subCls}`}>
        <summary className="cursor-pointer select-none font-medium">
          Advanced Options
        </summary>
        <input
          type="text"
          value={extraNote}
          onChange={(e) => setExtraNote(e.target.value)}
          placeholder="Optional additional instruction…"
          className={`mt-1.5 w-full rounded border px-2 py-1 text-[10.5px] outline-none ${inputCls}`}
        />
      </details>

      <button
        type="button"
        disabled={busy}
        onClick={handlePublish}
        className="min-h-[36px] w-full rounded-md bg-teal-600 px-3 text-[11px] font-bold text-white transition hover:bg-teal-700 disabled:opacity-50"
      >
        {busy ? 'Publishing…' : 'Publish Demo Alert'}
      </button>

      {lastPublished && (
        <div className="text-[10px] font-semibold text-emerald-500">
          ✓ {lastPublished}
        </div>
      )}
    </div>
  );
}
