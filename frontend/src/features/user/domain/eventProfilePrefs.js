/**
 * Event registration prefs on Profile — update once, reuse on every register.
 */

export const EVENT_TRANSLATION_OPTIONS = Object.freeze([
  'TAMIL',
  'ENGLISH',
  'MALAYALAM',
  'HINDI',
  'TELUGU',
  'KANNADA',
]);

/** Released roles used by field collection until a screen loads the catalog. */
export const EVENT_LEVEL_OPTIONS = Object.freeze([
  'GUEST',
  'PC',
  'ASSOCIATE',
  'SV',
  'WT',
  'AWT',
  'GET TEAM',
  '2500 GET TEAM',
  'MILL TEAM',
  'PT',
]);

export const EVENT_YOUR_CITY_MAX_LENGTH = 40;

export const EVENT_YOUR_CITY_OPTIONS = Object.freeze([
  'OTHER COUNTRY',
  'OTHER CITY',
  'CHENNAI',
  'COIMBATORE',
  'ERODE',
  'HOSUR',
  'KERALA',
  'KUMBAKONAM',
  'MADURAI',
  'NELLAI',
  'PERAMBALUR',
  'PATTUKOTTAI',
  'PONDY',
  'RAJAPALAYAM',
  'SALEM',
  'TRICHY',
  'VELLORE',
  'VILLUPURAM',
  'MUMBAI',
  'BANGALORE',
]);

function cleanUpper(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function normalizeEventPrefOption(value, options) {
  if (value == null || String(value).trim() === '') return '';
  const next = cleanUpper(value);
  return options.includes(next) ? next : '';
}

export function normalizeEventCity(value) {
  if (value == null || String(value).trim() === '') return '';
  return cleanUpper(value).slice(0, EVENT_YOUR_CITY_MAX_LENGTH);
}

export function pickEventProfilePrefs(data = {}) {
  return {
    eventTranslation: normalizeEventPrefOption(
      data.eventTranslation ?? data.EventTranslation,
      EVENT_TRANSLATION_OPTIONS,
    ),
    eventYourCity: normalizeEventCity(data.eventYourCity ?? data.EventYourCity),
    eventLevel: normalizeStoredCommunityPosition(data.eventLevel ?? data.EventLevel),
  };
}

/** Confirmed profile role. Any catalog code is kept — the list is not hard-coded. */
export function normalizeStoredCommunityPosition(value) {
  if (value == null || String(value).trim() === '') return '';
  return String(value).trim().replace(/\s+/g, ' ').toUpperCase();
}
