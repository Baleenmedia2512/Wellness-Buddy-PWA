/**
 * Resolve spoken food phrases against the existing food search API.
 * Does not create food records — only reuses search hits / IDs.
 */
import { dedupeSearchBuckets } from '../domain/nutritionFields';
import { classifyVoiceFoodMatch } from '../domain/matchVoiceFoodCandidates';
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
 * @param {{
 *   transcript?: string,
 *   items?: Array<{ name: string, quantity?: number|null, measureHint?: string|null }>,
 *   userId: string|number,
 *   apiBaseUrl: string,
 *   catalogMode?: boolean,
 *   signal?: AbortSignal,
 * }} params
 * @returns {Promise<Array<{
 *   id: string,
 *   spokenName: string,
 *   quantity: number|null,
 *   measureHint: string|null,
 *   status: 'matched'|'ambiguous'|'unmatched'|'error',
 *   item: object|null,
 *   candidates: object[],
 *   error?: string,
 * }>>}
 */
export async function resolveVoiceFoodMatches(params) {
  const {
    transcript = '',
    items: rawItems,
    userId,
    apiBaseUrl,
    catalogMode = false,
    signal,
  } = params || {};

  const spokenItems = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : parseVoiceFoodItems(transcript);

  const results = await Promise.all(
    spokenItems.map(async (spoken, index) => {
      const id = `voice-${index}-${normalizeId(spoken.name)}`;
      try {
        const hits = await searchExistingFoods(
          apiBaseUrl,
          userId,
          spoken.name,
          { catalogMode, signal },
        );
        const classified = classifyVoiceFoodMatch(spoken.name, hits);
        return {
          id,
          spokenName: spoken.name,
          quantity: spoken.quantity ?? null,
          measureHint: spoken.measureHint ?? null,
          status: classified.status,
          item: classified.item,
          candidates: classified.candidates,
        };
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        return {
          id,
          spokenName: spoken.name,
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
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

export default resolveVoiceFoodMatches;
