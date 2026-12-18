/**
 * Client helpers for food suggestions ranking / filter.
 */

/**
 * Non-meal items excluded from regular Add Food Latest / search suggestions:
 * water & beverages, Herbalife / Target Nutrition catalog, and common supplement brands.
 */
const REGULAR_FOOD_EXCLUDED_NAME_PATTERNS = [
  // Water (Plain Water, Lemon Water, etc. — not "watermelon")
  /\bwater\b/,
  // Herbalife / Target Nutrition
  /herbalife/,
  /herbal\s*life/,
  /herballife/,
  /herbalifeline/,
  /\bafresh\b/,
  /a\s+fresh\b/,
  /formula\s*[12]\b/,
  /formula[12]\b/,
  /multivitamin/,
  /fish\s*oil/,
  /\bsupplement\b/,
  /cell\s*activator/,
  /nightworks/,
  /niteworks/,
  /xtra[- ]?cal/,
  /shakemate/,
  /personalized\s*protein/,
  // Third-party supplements / wellness products (not meals)
  /\bvriti\s*life\b/,
  /\bdino\s*shake\b/,
  /\bdinoshake\b/,
  /\bhn\s*-/,
  /skin\s*booster/,
  /\bjoint\s*support\b/,
  /\bherbal\b/,
  /\blift\s*off\b/,
  /\bh\s*24\b/,
];

function normalizeSuggestionNameForCatalogCheck(name) {
  return String(name || '').trim().replace(/^\*+\s*/, '').toLowerCase();
}

/** Regular Add Food must not surface water, supplements, or Herbalife / Target Nutrition catalog items. */
export function isHerbalifeProductSuggestionName(name) {
  const normalized = normalizeSuggestionNameForCatalogCheck(name);
  if (!normalized) return false;
  if (REGULAR_FOOD_EXCLUDED_NAME_PATTERNS.some((re) => re.test(normalized))) return true;
  if (/\btablet/i.test(normalized)
      && /herbal|vitamin|mineral|omega|calcium|probiotic|supplement|multivitamin|fish/.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * Search / Latest rows must have positive calories (hide "? kcal" / 0 kcal stubs).
 * @param {object|null|undefined} item
 * @returns {boolean}
 */
export function hasUsableSearchNutrition(item) {
  const raw = item?.calories ?? item?.nutrition?.calories;
  if (raw == null || raw === '') return false;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0;
}

export function filterRegularFoodSearchItems(items = []) {
  return (items || []).filter(
    (item) => !isHerbalifeProductSuggestionName(item?.name) && hasUsableSearchNutrition(item),
  );
}

export function filterSuggestionsAgainstSelected(suggestions = [], selectedItems = []) {
  const selected = new Set(
    selectedItems.map((s) => String(s?.name || '').trim().toLowerCase()).filter(Boolean),
  );
  return (suggestions || []).filter((item) => {
    const key = String(item?.name || '').trim().toLowerCase();
    return key && !selected.has(key);
  });
}

export function suggestionSectionTitle(hasSelection) {
  return hasSelection ? 'Often added with' : 'Latest';
}

const DRY_SALAD_SLOT_LABELS = Object.freeze({
  morning: 'morning',
  afternoon: 'afternoon',
  evening: 'evening',
  night: 'night',
});

/**
 * @param {string|null|undefined} slot
 * @returns {string}
 */
export function drySaladUsualComboTitle(slot) {
  const label = DRY_SALAD_SLOT_LABELS[slot];
  return label ? `Your usual ${label} combo` : 'Your usual combo';
}

/**
 * @param {string|null|undefined} slot
 * @returns {string}
 */
export function drySaladOftenTitle(slot) {
  const label = DRY_SALAD_SLOT_LABELS[slot];
  return label ? `Often at this ${label}` : 'Often at this time';
}

/**
 * Slot from the device clock (same bands as the backend).
 * morning 05–11 · afternoon 12–15 · evening 16–19 · night 20–04
 * @param {Date} [now]
 * @returns {'morning'|'afternoon'|'evening'|'night'}
 */
export function drySaladSlotFromDeviceNow(now = new Date()) {
  const hour = now instanceof Date ? now.getHours() : Number.NaN;
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return 'morning';
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 16) return 'afternoon';
  if (hour >= 16 && hour < 20) return 'evening';
  return 'night';
}
