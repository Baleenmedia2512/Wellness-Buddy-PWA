/**
 * Backward-compatible voice speech helpers.
 * Prefer foodUiLang.js for Manual Food Log language settings.
 */
import {
  FOOD_UI_LANGS,
  readStoredFoodUiLangId,
  resolveFoodUiLang,
  storeFoodUiLangId,
} from './foodUiLang';

/** @deprecated use FOOD_UI_LANGS */
export const VOICE_SPEECH_LANGS = FOOD_UI_LANGS.map((lang) => ({
  id: lang.id,
  bcp47: lang.bcp47,
  label: lang.id === 'en' ? 'EN' : lang.nativeName.slice(0, 2),
  title: `${lang.englishName} (${lang.nativeName})`,
}));

export function resolveVoiceSpeechLang(id) {
  const lang = resolveFoodUiLang(id);
  return {
    id: lang.id,
    bcp47: lang.bcp47,
    label: lang.id === 'en' ? 'EN' : lang.nativeName.slice(0, 2),
    title: `${lang.englishName} (${lang.nativeName})`,
  };
}

export function readStoredVoiceSpeechLangId() {
  return readStoredFoodUiLangId();
}

export function storeVoiceSpeechLangId(id) {
  storeFoodUiLangId(id);
}
