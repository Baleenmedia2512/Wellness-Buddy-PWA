/**
 * Gear menu for Manual Food Log language (voice + display).
 * Persists via foodUiLang localStorage — English stays canonical in the DB.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Settings } from 'lucide-react';
import {
  FOOD_UI_LANGS,
  readStoredFoodUiLangId,
  resolveFoodUiLang,
  storeFoodUiLangId,
} from '../../domain/foodUiLang';

/**
 * @param {{
 *   langId?: string,
 *   onChange?: (lang: { id: string, bcp47: string, nativeName: string, englishName: string }) => void,
 * }} props
 */
export default function FoodLanguageSettingsDropdown({ langId, onChange }) {
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState(() => langId || readStoredFoodUiLangId());
  const rootRef = useRef(null);

  useEffect(() => {
    if (langId) setSelectedId(langId);
  }, [langId]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [open]);

  const selected = resolveFoodUiLang(selectedId);

  const handleSelect = (id) => {
    const next = resolveFoodUiLang(id);
    setSelectedId(next.id);
    storeFoodUiLangId(next.id);
    setOpen(false);
    onChange?.(next);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="p-2 rounded-full hover:bg-gray-100 active:bg-gray-200 transition-colors"
        aria-label="Food language settings"
        aria-expanded={open}
        title={`Language: ${selected.nativeName}`}
      >
        <Settings className={`w-5 h-5 text-gray-600 transition-transform ${open ? 'rotate-90' : ''}`} />
        <span className="absolute -top-0.5 -right-0.5 min-w-[1.1rem] h-4 px-0.5 bg-green-600 text-white text-[9px] font-bold rounded-full flex items-center justify-center leading-none">
          {selected.id.toUpperCase().slice(0, 2)}
        </span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[60] bg-black/20 sm:hidden" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            className="absolute right-0 mt-2 w-64 max-h-[70vh] overflow-y-auto rounded-xl border border-gray-200 bg-white shadow-xl z-[70]"
            role="listbox"
            aria-label="Select food language"
          >
            <div className="px-3 py-2.5 border-b border-green-100 bg-green-50 rounded-t-xl">
              <p className="text-xs font-bold text-green-800 uppercase tracking-wide">Food language</p>
              <p className="text-[11px] text-green-700 mt-0.5">
                Voice + labels. Foods still save in English.
              </p>
            </div>
            <ul className="py-1">
              {FOOD_UI_LANGS.map((lang) => {
                const active = lang.id === selected.id;
                return (
                  <li key={lang.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      onClick={() => handleSelect(lang.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left text-sm ${
                        active ? 'bg-green-50 text-green-900' : 'text-gray-800 hover:bg-gray-50'
                      }`}
                    >
                      <span className="font-medium">{lang.nativeName}</span>
                      <span className="text-xs text-gray-400">{lang.englishName}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
