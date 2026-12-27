import { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * Accessible searchable combobox for graph locations.
 * Emits lightweight window events for instant map hover/focus preview without
 * triggering backend calls, route calculations, or parent map re-renders.
 */
export default function LocationCombobox({
  kind = 'origin', // 'origin' | 'dest'
  value = '',
  options = [],
  placeholder = 'Search location…',
  isDark = true,
  onSelect,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);
  const [focusedLabel, setFocusedLabel] = useState('');
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const listId = useId();

  // Precomputed O(1) lookup by node name
  const optionByName = useMemo(() => {
    const map = new Map();
    for (let i = 0; i < options.length; i++) {
      map.set(options[i].name, options[i]);
    }
    return map;
  }, [options]);

  const selectedOption = optionByName.get(value) || null;
  const selectedLabel = selectedOption ? selectedOption.label : focusedLabel || '';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    const out = [];
    for (let i = 0; i < options.length; i++) {
      const opt = options[i];
      if (opt.searchText.includes(q)) out.push(opt);
    }
    return out;
  }, [options, query]);

  const emitPreview = (opt) => {
    if (!opt || !Number.isFinite(opt.lat) || !Number.isFinite(opt.lng)) {
      window.dispatchEvent(new CustomEvent('evac-hover-preview', { detail: null }));
      return;
    }
    window.dispatchEvent(
      new CustomEvent('evac-hover-preview', {
        detail: {
          id: opt.id,
          name: opt.name,
          label: opt.label,
          lat: opt.lat,
          lng: opt.lng,
          kind,
        },
      })
    );
  };

  const clearPreview = () => {
    window.dispatchEvent(new CustomEvent('evac-hover-preview', { detail: null }));
  };

  const locateOnMap = (opt, e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!opt || !Number.isFinite(opt.lat) || !Number.isFinite(opt.lng)) return;
    emitPreview(opt);
    window.dispatchEvent(
      new CustomEvent('evac-locate-node', {
        detail: { lat: opt.lat, lng: opt.lng, label: opt.label, kind },
      })
    );
  };

  // Close when clicking outside
  useEffect(() => {
    if (!open) return;
    const onDocDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setOpen(false);
        setQuery('');
        setActiveIndex(-1);
        clearPreview();
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [open]);

  // Clear preview on unmount
  useEffect(() => {
    return () => clearPreview();
  }, []);

  // Scroll highlighted option into view during keyboard navigation
  useEffect(() => {
    if (!open || activeIndex < 0 || !listRef.current) return;
    const el = listRef.current.querySelector(`[data-idx="${activeIndex}"]`);
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const handleChoose = (opt) => {
    if (!opt) return;
    setFocusedLabel(opt.label);
    setOpen(false);
    setQuery('');
    setActiveIndex(-1);
    clearPreview();
    onSelect?.(opt);
  };

  const handleKeyDown = (e) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter')) {
      e.preventDefault();
      setOpen(true);
      setActiveIndex(0);
      if (filtered[0]) emitPreview(filtered[0]);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!filtered.length) return;
      const next = activeIndex < filtered.length - 1 ? activeIndex + 1 : 0;
      setActiveIndex(next);
      emitPreview(filtered[next]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!filtered.length) return;
      const next = activeIndex > 0 ? activeIndex - 1 : filtered.length - 1;
      setActiveIndex(next);
      emitPreview(filtered[next]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = activeIndex >= 0 ? filtered[activeIndex] : filtered[0];
      if (chosen) handleChoose(chosen);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      setActiveIndex(-1);
      clearPreview();
      inputRef.current?.blur();
    }
  };

  const accentBorder =
    kind === 'origin'
      ? isDark
        ? 'border-blue-500/70 focus-within:border-blue-400'
        : 'border-blue-500/70 focus-within:border-blue-600'
      : isDark
        ? 'border-amber-500/70 focus-within:border-amber-400'
        : 'border-amber-500/70 focus-within:border-amber-600';

  const activeRowBg =
    kind === 'origin'
      ? isDark
        ? 'bg-blue-500/20 text-blue-100'
        : 'bg-blue-50 text-blue-900'
      : isDark
        ? 'bg-amber-500/20 text-amber-100'
        : 'bg-amber-50 text-amber-900';

  return (
    <div
      ref={rootRef}
      className="relative w-full"
      onMouseLeave={() => {
        clearPreview();
      }}
    >
      <div
        className={`flex items-center rounded border px-2 py-1 text-[11px] transition ${
          isDark
            ? 'border-[#30363d] bg-[#161b22] text-[#e6edf3]'
            : 'border-[#d0d7de] bg-white text-[#1f2328]'
        } ${open ? accentBorder : ''}`}
      >
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined}
          placeholder={selectedLabel || placeholder}
          value={open ? query : selectedLabel}
          onFocus={() => {
            setOpen(true);
            const idx = filtered.findIndex((o) => o.name === value);
            if (idx >= 0) {
              setActiveIndex(idx);
              emitPreview(filtered[idx]);
            }
          }}
          onChange={(e) => {
            setOpen(true);
            setQuery(e.target.value);
            setActiveIndex(0);
            const q = e.target.value.trim().toLowerCase();
            const first = q ? options.find((o) => o.searchText.includes(q)) : options[0];
            emitPreview(first || null);
          }}
          onKeyDown={handleKeyDown}
          className="w-full bg-transparent text-[11px] font-medium outline-none placeholder:opacity-65"
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={open ? 'Close location list' : 'Open location list'}
          onClick={() => {
            const next = !open;
            setOpen(next);
            if (!next) {
              setQuery('');
              setActiveIndex(-1);
              clearPreview();
            } else {
              inputRef.current?.focus();
            }
          }}
          className="ml-1 shrink-0 px-0.5 text-[10px] opacity-65 hover:opacity-100"
        >
          {open ? '▴' : '▾'}
        </button>
      </div>

      {open && (
        <ul
          id={listId}
          ref={listRef}
          role="listbox"
          className={`map-scroll absolute right-0 left-0 z-[1200] mt-1 max-h-56 overflow-y-auto rounded-md border py-1 shadow-xl ${
            isDark
              ? 'border-[#30363d] bg-[#161b22] text-[#e6edf3]'
              : 'border-[#d0d7de] bg-white text-[#1f2328]'
          }`}
        >
          {filtered.length === 0 ? (
            <li className="px-2.5 py-2 text-[10.5px] opacity-65">No matching locations</li>
          ) : (
            filtered.slice(0, 120).map((opt, idx) => {
              const isHighlighted = idx === activeIndex;
              const isSelected = opt.name === value;
              return (
                <li
                  key={opt.name}
                  id={`${listId}-opt-${idx}`}
                  data-idx={idx}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => {
                    setActiveIndex(idx);
                    emitPreview(opt);
                  }}
                  onFocus={() => {
                    setActiveIndex(idx);
                    emitPreview(opt);
                  }}
                  onClick={() => handleChoose(opt)}
                  className={`flex cursor-pointer items-center justify-between gap-1.5 px-2 py-1.5 text-[11px] transition ${
                    isHighlighted
                      ? activeRowBg
                      : isDark
                        ? 'hover:bg-[#1f2630]'
                        : 'hover:bg-[#f3f4f6]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className={`truncate ${isSelected ? 'font-bold' : 'font-medium'}`}>
                      {opt.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    title={`Pan map to ${opt.label}`}
                    onClick={(e) => locateOnMap(opt, e)}
                    className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold transition ${
                      kind === 'origin'
                        ? isDark
                          ? 'border-blue-500/40 bg-blue-500/10 text-blue-300 hover:bg-blue-500/25'
                          : 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                        : isDark
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/25'
                          : 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                    }`}
                  >
                    Locate
                  </button>
                </li>
              );
            })
          )}
          {filtered.length > 120 && (
            <li className="border-t border-slate-500/20 px-2.5 py-1 text-[9.5px] opacity-65">
              Showing first 120 of {filtered.length} matches — type to narrow
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
