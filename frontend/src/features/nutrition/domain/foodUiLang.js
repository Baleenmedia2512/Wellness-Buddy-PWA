/**
 * Manual Food Log UI + voice language preference.
 * Persists across refresh; English remains the canonical food DB language.
 */

export const FOOD_UI_LANGS = Object.freeze([
  { id: 'en', bcp47: 'en-IN', nativeName: 'English', englishName: 'English' },
  { id: 'hi', bcp47: 'hi-IN', nativeName: 'हिन्दी', englishName: 'Hindi' },
  { id: 'ta', bcp47: 'ta-IN', nativeName: 'தமிழ்', englishName: 'Tamil' },
  // Sourashtra (ISO 639-3: saz). Browsers rarely support saz ASR — use Tamil speech engine.
  { id: 'saz', bcp47: 'ta-IN', nativeName: 'சௌராஷ்டிரம்', englishName: 'Sourashtra' },
  { id: 'ur', bcp47: 'ur-IN', nativeName: 'اردو', englishName: 'Urdu' },
  { id: 'te', bcp47: 'te-IN', nativeName: 'తెలుగు', englishName: 'Telugu' },
  { id: 'ml', bcp47: 'ml-IN', nativeName: 'മലയാളം', englishName: 'Malayalam' },
  { id: 'kn', bcp47: 'kn-IN', nativeName: 'ಕನ್ನಡ', englishName: 'Kannada' },
  { id: 'bn', bcp47: 'bn-IN', nativeName: 'বাংলা', englishName: 'Bengali' },
  { id: 'mr', bcp47: 'mr-IN', nativeName: 'मराठी', englishName: 'Marathi' },
]);

const STORAGE_KEY = 'wv:food-ui-lang';
/** Legacy voice-only key — migrate once. */
const LEGACY_VOICE_KEY = 'wv:voice-speech-lang';
export const FOOD_UI_LANG_CHANGE_EVENT = 'wv:food-ui-lang-change';

/**
 * @param {string|null|undefined} id
 */
export function resolveFoodUiLang(id) {
  const found = FOOD_UI_LANGS.find((item) => item.id === id);
  return found || FOOD_UI_LANGS[0];
}

/**
 * @returns {string}
 */
export function readStoredFoodUiLangId() {
  if (typeof localStorage === 'undefined') return 'en';
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw && FOOD_UI_LANGS.some((l) => l.id === raw)) return raw;
    const legacy = localStorage.getItem(LEGACY_VOICE_KEY);
    if (legacy === 'ta' || legacy === 'en') return legacy;
  } catch {
    /* private mode */
  }
  return 'en';
}

/**
 * @param {string} id
 */
export function storeFoodUiLangId(id) {
  if (typeof localStorage === 'undefined') return;
  const lang = resolveFoodUiLang(id);
  try {
    localStorage.setItem(STORAGE_KEY, lang.id);
    // Keep legacy key in sync for older readers.
    localStorage.setItem(LEGACY_VOICE_KEY, lang.id === 'ta' ? 'ta' : 'en');
  } catch {
    /* quota / private mode */
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(FOOD_UI_LANG_CHANGE_EVENT, { detail: lang.id }));
    } catch {
      /* ignore */
    }
  }
}

export default FOOD_UI_LANGS;
