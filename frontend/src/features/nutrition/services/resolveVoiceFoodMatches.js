/**
 * Resolve spoken food phrases against the existing food search API.
 * Multilingual input → English canonical search query → existing food IDs/nutrition.
 * Does not create food records.
 */
import { dedupeSearchBuckets } from '../domain/nutritionFields';
import { classifyVoiceFoodMatch } from '../domain/matchVoiceFoodCandidates';
import {
  getLocalizedFoodName,
  resolveToCanonicalFoodName,
} from '../domain/foodTranslations';
import { filterRegularFoodSearchItems } from '../domain/foodSuggestionRank';
import { toFoodSearchItem } from './foodCorrection/correctionApi';
import { parseVoiceFoodItems } from '../domain/parseVoiceFoodNames';

/**
 * @param {string} apiBaseUrl
 * @param {string|number} userId
 * @param {string} query
 * @param {{ catalogMode?: boolean, signal?: AbortSignal }} [opts]
 */
async function searchExistingFoods(apiBaseUrl, userId, query, opts = {}) {
  const trimmed = String(query || '').trim();
  if (!trimmed || !apiBaseUrl) return [];

  const searchUrl = opts.catalogMode
    ? `${apiBaseUrl}/api/dry-salad/search?query=${encodeURIComponent(trimmed)}`
    : `${apiBaseUrl}/api/food-corrections/search?userId=${encodeURIComponent(userId || '')}&query=${encodeURIComponent(trimmed)}`;

  const res = await fetch(searchUrl, { signal: opts.signal });
  if (!res.ok) throw new Error(`Food search failed (${res.status})`);
  const data = await res.json();
  if (!data?.success) return [];

  const buckets = dedupeSearchBuckets({
    masterItems: data.masterItems || [],
    myItems: data.myItems || [],
    communityItems: data.communityItems || [],
  }, trimmed);

  const all = [
    ...buckets.masterItems,
    ...buckets.myItems,
    ...buckets.communityItems,
  ];
  const filtered = opts.catalogMode ? all : filterRegularFoodSearchItems(all);
  return filtered.map((item) => toFoodSearchItem(item));
}

/**
 * Prefer classifying against the English canonical name when translation matched.
 * @param {string} spokenName
 * @param {string} searchQuery
 * @param {object[]} hits
 */
function classifyWithCanonical(spokenName, searchQuery, hits) {
  const byCanonical = classifyVoiceFoodMatch(searchQuery, hits);
  if (byCanonical.status === 'matched') return byCanonical;
  const bySpoken = classifyVoiceFoodMatch(spokenName, hits);
  if (bySpoken.status === 'matched') return bySpoken;
  if (byCanonical.status !== 'unmatched') return byCanonical;
  return bySpoken;
}

/**
 * Attach localized display label for UI (nutrition still from English item).
 * @param {object|null} item
 * @param {string} langId
 */
function withDisplayName(item, langId) {
  if (!item) return null;
  const displayName = getLocalizedFoodName(item.name, langId);
  return {
    ...item,
    displayName,
    canonicalName: item.name,
  };
}

/**
 * @param {{
 *   transcript?: string,
 *   items?: Array<{ name: string, quantity?: number|null, measureHint?: string|null }>,
 *   userId: string|number,
 *   apiBaseUrl: string,
 *   catalogMode?: boolean,
 *   langId?: string,
 *   signal?: AbortSignal,
 * }} params
 */
export async function resolveVoiceFoodMatches(params) {
  const {
    transcript = '',
    items: rawItems,
    userId,
    apiBaseUrl,
    catalogMode = false,
    langId = 'en',
    signal,
  } = params || {};

  const spokenItems = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : parseVoiceFoodItems(transcript);

  const results = await Promise.all(
    spokenItems.map(async (spoken, index) => {
      const id = `voice-${index}-${normalizeId(spoken.name)}`;
      const resolved = resolveToCanonicalFoodName(spoken.name);
      const searchQuery = resolved.searchQuery || spoken.name;
      try {
        const hits = await searchExistingFoods(
          apiBaseUrl,
          userId,
          searchQuery,
          { catalogMode, signal },
        );
        // If translation mapped but search missed, try original spoken text once.
        let classified = classifyWithCanonical(spoken.name, searchQuery, hits);
        if (classified.status === 'unmatched' && searchQuery !== spoken.name) {
          const fallbackHits = await searchExistingFoods(
            apiBaseUrl,
            userId,
            spoken.name,
            { catalogMode, signal },
          );
          classified = classifyVoiceFoodMatch(spoken.name, fallbackHits);
        }

        // Translation hit with no DB row yet — still surface canonical English for manual flow.
        if (
          classified.status === 'unmatched'
          && resolved.matchedTranslation
          && resolved.canonicalName
        ) {
          return {
            id,
            spokenName: spoken.name,
            displayName: getLocalizedFoodName(resolved.canonicalName, langId),
            foodId: resolved.foodId,
            canonicalName: resolved.canonicalName,
            quantity: spoken.quantity ?? null,
            measureHint: spoken.measureHint ?? null,
            status: 'unmatched',
            item: null,
            candidates: [],
            error: undefined,
          };
        }

        const item = withDisplayName(classified.item, langId);
        const candidates = (classified.candidates || []).map((c) => withDisplayName(c, langId));
        return {
          id,
          spokenName: spoken.name,
          displayName: item?.displayName
            || getLocalizedFoodName(resolved.canonicalName || spoken.name, langId),
          foodId: resolved.foodId || item?.profileId || null,
          canonicalName: item?.canonicalName || resolved.canonicalName || spoken.name,
          quantity: spoken.quantity ?? null,
          measureHint: spoken.measureHint ?? null,
          status: classified.status,
          item,
          candidates,
        };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        return {
          id,
          spokenName: spoken.name,
          displayName: getLocalizedFoodName(spoken.name, langId),
          foodId: resolved.foodId,
          canonicalName: resolved.canonicalName || spoken.name,
          quantity: spoken.quantity ?? null,
          measureHint: spoken.measureHint ?? null,
          status: 'error',
          item: null,
          candidates: [],
          error: err?.message || 'Search failed',
        };
      }
    }),
  );

  return results;
}

function normalizeId(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0B80-\u0BFF]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

export default resolveVoiceFoodMatches;
