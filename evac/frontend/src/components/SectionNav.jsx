import { useEvac } from '../App';

const EVACUEE_SECTIONS = [
  {
    id: 'overview',
    label: 'Overview',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    id: 'evacuation',
    label: 'Evacuation',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M5 12h14M13 5l7 7-7 7" />
      </svg>
    ),
  },
  {
    id: 'forecast',
    label: 'Flood Forecast',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
      </svg>
    ),
  },
  {
    id: 'reports',
    label: 'Report Flood',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    ),
  },
  {
    id: 'alerts',
    label: 'Emergency Alerts',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    ),
  },
];

const COMMAND_SECTIONS = [
  EVACUEE_SECTIONS[0], // Overview
  EVACUEE_SECTIONS[2], // Flood Forecast
  EVACUEE_SECTIONS[4], // Emergency Alerts
];

export default function SectionNav({ compact = false }) {
  const { state, dispatch } = useEvac();
  const isDark = state.theme === 'dark';
  const visibleSections =
    state.uiMode === 'command' ? COMMAND_SECTIONS : EVACUEE_SECTIONS;

  const containerCls = isDark
    ? 'border-[#30363d] bg-[#161b22]/96'
    : 'border-[#d0d7de] bg-white/97';

  return (
    <nav
      aria-label="Dashboard sections"
      className={`evac-section-nav pointer-events-auto flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-lg border p-1 shadow-sm backdrop-blur-md no-scrollbar ${containerCls}`}
    >
      {visibleSections.map((sec) => {
        const active = state.activeSection === sec.id;
        return (
          <button
            key={sec.id}
            type="button"
            onClick={() => dispatch({ type: 'SET_SECTION', section: sec.id })}
            title={sec.label}
            className={`flex shrink-0 items-center gap-1.5 rounded-md px-2 text-[10.5px] font-semibold transition ${
              compact ? 'min-h-[36px]' : 'min-h-[30px]'
            } ${
              active
                ? isDark
                  ? 'bg-teal-600/25 text-teal-200 ring-1 ring-teal-500/50'
                  : 'bg-teal-50 text-teal-800 ring-1 ring-teal-600/35'
                : isDark
                ? 'text-[#8b949e] hover:bg-[#1f2630] hover:text-[#e6edf3]'
                : 'text-[#57606a] hover:bg-[#f3f4f6] hover:text-[#1f2328]'
            }`}
          >
            {sec.icon}
            <span className="whitespace-nowrap">{sec.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
