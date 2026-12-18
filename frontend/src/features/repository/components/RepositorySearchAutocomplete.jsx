import React, { useEffect, useRef } from 'react';
import { Loader2, Search } from 'lucide-react';

/**
 * Debounced Library autocomplete for document name or description.
 * Suggestions come from the parent (id + name, optional description).
 */
export default function RepositorySearchAutocomplete({
  value,
  onChange,
  suggestions = [],
  loading = false,
  isOpen = false,
  onOpenChange,
  highlightedIndex = -1,
  onHighlightChange,
  onSelectSuggestion,
  onKeyDown,
  inputRef: inputRefProp,
}) {
  const containerRef = useRef(null);
  const localInputRef = useRef(null);
  const inputRef = inputRefProp || localInputRef;
  const selectingRef = useRef(false);
  const listId = 'repository-search-suggestions';
  const hasQuery = String(value || '').trim().length > 0;
  const showList = isOpen && hasQuery;

  useEffect(() => {
    const onPointerDown = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        onOpenChange?.(false);
        onHighlightChange?.(-1);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [onOpenChange, onHighlightChange]);

  const selectRow = (row) => {
    if (!row || selectingRef.current) return;
    selectingRef.current = true;
    // Dismiss mobile keyboard so the opened document is visible.
    try {
      inputRef.current?.blur();
    } catch {
      /* ignore */
    }
    onOpenChange?.(false);
    onSelectSuggestion?.(row);
    window.setTimeout(() => {
      selectingRef.current = false;
    }, 500);
  };

  return (
    <div ref={containerRef} className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onFocus={() => onOpenChange?.(true)}
        onKeyDown={onKeyDown}
        placeholder="Search name or description"
        autoComplete="off"
        enterKeyHint="search"
        aria-label="Search name or description"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-sm outline-none focus:border-teal-400"
      />
      {loading ? (
        <Loader2
          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-teal-600"
          aria-hidden
        />
      ) : null}

      {showList ? (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          {loading && suggestions.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">Searching…</li>
          ) : null}
          {suggestions.map((row, index) => {
            const active = index === highlightedIndex;
            return (
              <li
                key={row.id}
                role="option"
                aria-selected={active}
              >
                <button
                  type="button"
                  onMouseEnter={() => onHighlightChange?.(index)}
                  onPointerDown={(event) => {
                    // preventDefault keeps focus from fighting the open action on mobile.
                    event.preventDefault();
                    event.stopPropagation();
                    selectRow(row);
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    selectRow(row);
                  }}
                  className={`w-full px-3 py-2.5 text-left text-sm transition-colors ${
                    active ? 'bg-teal-50 text-teal-900' : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <span className="block truncate">{row.originalFileName}</span>
                  {row.description ? (
                    <span className={`mt-0.5 block truncate text-xs ${
                      active ? 'text-teal-700' : 'text-slate-500'
                    }`}
                    >
                      {row.description}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
          {!loading && suggestions.length === 0 ? (
            <li className="px-3 py-2 text-sm text-slate-500">No matching documents</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
