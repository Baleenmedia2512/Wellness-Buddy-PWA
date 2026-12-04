/**
 * Typable city input with live city suggestions.
 * By default users can pick a found city from search results or keep a typed
 * city name; pass `allowCustom={false}` to require picking from suggestions.
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Loader2, MapPin, X } from 'lucide-react';
import { useDebounce } from '../hooks/useDebounce';
import { searchCities } from '../lib/citySearch';

const SEARCH_DEBOUNCE_MS = 280;

const DEFAULT_INPUT_CLASS =
  'w-full pl-9 pr-9 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-green-500 focus:border-green-500 outline-none bg-white text-gray-900';
const ERROR_INPUT_CLASS =
  'w-full pl-9 pr-9 py-2 border border-rose-400 rounded-lg focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none bg-white text-gray-900';

export default function CityAutocompleteInput({
  id,
  name,
  value,
  onChange,
  onValidityChange,
  allowCustom = true,
  placeholder = 'Type your living city',
  maxLength = 40,
  disabled = false,
  required = false,
  hasError = false,
  className = '',
}) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const listboxId = `${inputId}-listbox`;
  const wrapperRef = useRef(null);
  const lastInternalValueRef = useRef(value);

  const [isOpen, setIsOpen] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [searching, setSearching] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [unconfirmed, setUnconfirmed] = useState(false);

  const trimmed = String(value || '').trim();
  const debouncedQuery = useDebounce(trimmed, SEARCH_DEBOUNCE_MS);

  const setConfirmedState = useCallback((isConfirmed) => {
    setUnconfirmed(!isConfirmed);
    onValidityChange?.(isConfirmed);
  }, [onValidityChange]);

  useEffect(() => {
    if (value !== lastInternalValueRef.current) {
      lastInternalValueRef.current = value;
      setConfirmedState(true);
    }
  }, [value, setConfirmedState]);

  const closeDropdown = useCallback(() => {
    setIsOpen(false);
    setIsTyping(false);
    setHighlightedIndex(-1);
  }, []);

  useEffect(() => {
    const handleOutside = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        closeDropdown();
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [closeDropdown]);

  useEffect(() => {
    if (!isTyping || disabled || debouncedQuery.length < 2) {
      setSuggestions([]);
      setSearching(false);
      return undefined;
    }

    const controller = new AbortController();
    let active = true;
    setSearching(true);

    searchCities(debouncedQuery, { signal: controller.signal, maxLength })
      .then((results) => {
        if (!active) return;
        setSuggestions(results);
        setHighlightedIndex(-1);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError' && active) {
          setSuggestions([]);
        }
      })
      .finally(() => {
        if (active) setSearching(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [debouncedQuery, isTyping, disabled, maxLength]);

  const showDropdown = isOpen && isTyping && trimmed.length >= 2;
  const showUnconfirmedError = !allowCustom && unconfirmed && trimmed.length > 0 && !showDropdown;

  const selectCity = (cityName) => {
    lastInternalValueRef.current = cityName;
    setConfirmedState(true);
    onChange(cityName);
    closeDropdown();
  };

  const handleKeyDown = (event) => {
    if (!showDropdown) return;
    if (event.key === 'ArrowDown') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      if (suggestions.length === 0) return;
      event.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (event.key === 'Enter' && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      event.preventDefault();
      selectCity(suggestions[highlightedIndex].name);
    } else if (event.key === 'Escape') {
      closeDropdown();
    }
  };

  const inputClass = className || (
    hasError || showUnconfirmedError
      ? ERROR_INPUT_CLASS
      : DEFAULT_INPUT_CLASS
  );

  return (
    <div ref={wrapperRef}>
      <div className="relative">
        <MapPin className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={inputId}
          name={name}
          type="text"
          autoComplete="off"
          role="combobox"
          aria-expanded={showDropdown}
          aria-controls={listboxId}
          aria-autocomplete="list"
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          value={value || ''}
          placeholder={placeholder}
          onFocus={() => {
            if (trimmed.length >= 2) {
              setIsOpen(true);
              if (!allowCustom && unconfirmed) setIsTyping(true);
            }
          }}
          onChange={(event) => {
            const next = event.target.value;
            lastInternalValueRef.current = next;
            if (!allowCustom) {
              setConfirmedState(next.trim() === '');
            }
            onChange(next);
            setIsTyping(true);
            setIsOpen(next.trim().length >= 2);
            setHighlightedIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          className={inputClass}
          style={{ fontSize: '16px' }}
        />
        {trimmed && !disabled ? (
          <button
            type="button"
            aria-label="Clear city"
            onClick={() => {
              lastInternalValueRef.current = '';
              setConfirmedState(true);
              onChange('');
              setSuggestions([]);
              closeDropdown();
            }}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-gray-400 hover:text-gray-600"
          >
            <X className="w-4 h-4" />
          </button>
        ) : null}

        {showDropdown ? (
          <div
            id={listboxId}
            role="listbox"
            className="absolute z-50 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-lg"
          >
            {searching && suggestions.length === 0 ? (
              <div className="flex items-center gap-2 px-3 py-2.5 text-xs text-gray-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                Searching cities…
              </div>
            ) : null}

            {suggestions.map((item, idx) => {
              const active = idx === highlightedIndex;
              return (
                <button
                  key={`${item.name}-${item.subtitle}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectCity(item.name)}
                  className={`w-full text-left px-3 py-2.5 border-b border-gray-100 last:border-b-0 flex items-start gap-2 transition-colors ${
                    active ? 'bg-emerald-50 text-emerald-900' : 'hover:bg-gray-50 text-gray-800'
                  }`}
                >
                  <MapPin className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium truncate">{item.name}</span>
                    {item.subtitle ? (
                      <span className="block text-xs text-gray-500 truncate">{item.subtitle}</span>
                    ) : null}
                  </span>
                </button>
              );
            })}

            {!searching && suggestions.length === 0 ? (
              allowCustom ? (
                <button
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={closeDropdown}
                  className="w-full text-left px-3 py-2.5 text-xs text-gray-600 hover:bg-gray-50"
                >
                  Use &ldquo;<span className="font-semibold text-gray-900">{trimmed}</span>&rdquo;
                </button>
              ) : (
                <div className="px-3 py-2.5 text-xs text-gray-500">
                  No matching cities found. Keep typing or choose a city from the list.
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </div>
      {showUnconfirmedError ? (
        <p className="mt-1 text-xs text-rose-600" role="alert">
          Please select a city from the suggestions.
        </p>
      ) : null}
    </div>
  );
}
