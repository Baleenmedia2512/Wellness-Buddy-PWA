/**
 * Reactive hook for the logged-in viewer's independent food display language.
 * Never reads a downline user's language — strictly bound to the current viewer.
 */
import { useEffect, useState } from 'react';
import {
  FOOD_UI_LANG_CHANGE_EVENT,
  readStoredFoodUiLangId,
  resolveFoodUiLang,
} from '../domain/foodUiLang';

export default function useViewerFoodLang() {
  const [langId, setLangId] = useState(() => readStoredFoodUiLangId());

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const sync = (event) => {
      const next = event?.detail || readStoredFoodUiLangId();
      setLangId(resolveFoodUiLang(next).id);
    };
    window.addEventListener(FOOD_UI_LANG_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(FOOD_UI_LANG_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return langId;
}
