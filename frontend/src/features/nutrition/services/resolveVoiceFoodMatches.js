/**
 * Resolve spoken food phrases against the existing food search API.
 * Multilingual input → English canonical search query → existing food IDs/nutrition.
 * Does not create food records.
 */
import { dedupeSearchBuckets } from '../domain/nutritionFields';
import { classifyVoiceFoodMatch } from '../domain/matchVoiceFoodCandidates';
import {
  formatBilingualFoodName,
  lookupFoodTranslationExact,
  resolveToCanonicalFoodName,
} from '../domain/foodTranslations';
import { filterRegularFoodSearchItems } from '../domain/foodSuggestionRank';
import { toFoodSearchItem } from './foodCorrection/correctionApi';
import { parseVoiceFoodItems } from '../domain/parseVoiceFoodNames';
import { normalizeVoiceAsrFoodText } from '../domain/voiceAsrNormalize';

/**
 * Canonical name for one spoken phrase.
 * Multi-word phrases use exact catalog lookup only — substring matching would
 * collapse "dal ghee half boiled egg" onto just "Dal".
 * @param {string} name
 */
function resolveSpokenCanonical(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return resolveToCanonicalFoodName(name);
  const normalized = normalizeVoiceAsrFoodText(String(name).trim());
  const entry = lookupFoodTranslationExact(normalized)
    || lookupFoodTranslationExact(String(name).trim());
  if (entry) {
    return {
      foodId: entry.foodId,
      canonicalName: entry.canonicalName,
      searchQuery: entry.canonicalName,
      matchedTranslation: true,
    };
  }
  return {
    foodId: null,
    canonicalName: normalized || String(name).trim(),
    searchQuery: normalized || String(name).trim(),
    matchedTranslation: false,
  };
}

/** Longest sub-phrase tried when splitting a run of foods with no separators. */
const MAX_SPLIT_WINDOW_WORDS = 4;
/** Hard cap on extra DB searches per spoken phrase (keeps mobile responsive). */
const MAX_SPLIT_SEARCHES = 12;

/**
 * Strict match for one word window (no loose substring matching).
 * @param {string} text
 * @param {{ apiBaseUrl: string, userId: string|number, catalogMode: boolean, signal?: AbortSignal }} ctx
 */
async function matchSpokenWindow(text, ctx) {
  const exact = lookupFoodTranslationExact(text);
  const query = exact?.canonicalName || text;
  const hits = await searchExistingFoods(ctx.apiBaseUrl, ctx.userId, query, {
    catalogMode: ctx.catalogMode,
    signal: ctx.signal,
  });
  return classifyVoiceFoodMatch(query, hits);
}

/**
 * Split an unmatched multi-word phrase ("dal ghee half boiled egg") into foods.
 * Greedy left-to-right: longest window that matches a DB food wins.
 * Unknown words are kept together as one pending (unmatched) row.
 * Returns null when nothing matched, so the caller keeps the original row.
 *
 * @param {{ name: string }} spoken
 * @param {string} baseId
 * @param {{ apiBaseUrl: string, userId: string|number, catalogMode: boolean, signal?: AbortSignal, langId: string }} ctx
 * @returns {Promise<object[]|null>}
 */
async function splitUnmatchedPhrase(spoken, baseId, ctx) {
  const words = String(spoken?.name || '').split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;

  const rows = [];
  let pending = [];
  let seq = 0;
  let searches = 0;
  let anyMatched = false;

  const flushPending = () => {
    if (pending.length === 0) return;
    const text = pending.join(' ');
    seq += 1;
    rows.push({
      id: `${baseId}-s${seq}`,
      spokenName: text,
      displayName: text,
      foodId: null,
      canonicalName: text,
      quantity: null,
      measureHint: null,
      status: 'unmatched',
      item: null,
      candidates: [],
    });
    pending = [];
  };

  let i = 0;
  while (i < words.length) {
    const maxLen = Math.min(MAX_SPLIT_WINDOW_WORDS, words.length - i);
    const lengths = [];
    for (let len = maxLen; len >= 1 && searches < MAX_SPLIT_SEARCHES; len -= 1) {
      lengths.push(len);
      searches += 1;
    }

    // Probe candidate windows from position i in parallel so new/unmatched
    // multi-word phrases don't stall behind sequential network round-trips.
    const probes = await Promise.all(
      lengths.map(async (len) => {
        const text = words.slice(i, i + len).join(' ');
        const cls = await matchSpokenWindow(text, ctx);
        return { len, text, cls };
      }),
    );

    // Pick the longest window that matched (probes are ordered longest → shortest).
    const took = probes.find(
      ({ len, cls }) => cls.status === 'matched' || (len > 1 && cls.status === 'ambiguous'),
    ) || null;

    if (took) {
      flushPending();
      anyMatched = true;
      const item = withDisplayName(took.cls.item, ctx.langId);
      seq += 1;
      rows.push({
        id: `${baseId}-s${seq}`,
        spokenName: took.text,
        displayName: item?.displayName || took.text,
        foodId: item?.profileId || null,
        canonicalName: item?.canonicalName || took.text,
        quantity: null,
        measureHint: null,
        status: took.cls.status,
        item,
        candidates: (took.cls.candidates || []).map((c) => withDisplayName(c, ctx.langId)),
      });
      i += took.len;
    } else {
      pending.push(words[i]);
      i += 1;
    }
  }
  flushPending();

  return anyMatched ? rows : null;
}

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
 * Attach bilingual display label for UI (nutrition still from English item).
 * @param {object|null} item
 * @param {string} langId
 */
function withDisplayName(item, langId, foodId = null) {
  if (!item) return null;
  const resolvedId = foodId || item.foodId || null;
  const displayName = formatBilingualFoodName(
    { foodId: resolvedId, canonicalName: item.name, name: item.name },
    langId,
  );
  return {
    ...item,
    foodId: resolvedId,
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

  const resolveOne = async (spoken, index) => {
      const id = `voice-${index}-${normalizeId(spoken.name)}`;
      const resolved = resolveSpokenCanonical(spoken.name);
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
            displayName: formatBilingualFoodName(
              { foodId: resolved.foodId, canonicalName: resolved.canonicalName },
              langId,
            ),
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

        const item = withDisplayName(classified.item, langId, resolved.foodId);
        const candidates = (classified.candidates || []).map((c) => withDisplayName(c, langId));
        return {
          id,
          spokenName: spoken.name,
          displayName: item?.displayName
            || formatBilingualFoodName(
              { foodId: resolved.foodId, canonicalName: resolved.canonicalName || spoken.name },
              langId,
            ),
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
          displayName: formatBilingualFoodName(
            { foodId: resolved.foodId, canonicalName: resolved.canonicalName || spoken.name },
            langId,
          ),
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
  };

  const ctx = { apiBaseUrl, userId, catalogMode, signal, langId };
  const perItem = await Promise.all(
    spokenItems.map(async (spoken, index) => {
      const single = await resolveOne(spoken, index);
      const words = String(spoken?.name || '').split(/\s+/).filter(Boolean);
      const translated = resolveSpokenCanonical(spoken.name).matchedTranslation;
      // Only long, unmatched, non-catalog phrases get split (e.g. no-comma speech).
      if (single.status !== 'unmatched' || translated || words.length < 2) {
        return [single];
      }
      const baseId = `voice-${index}-${normalizeId(spoken.name)}`;
      const parts = await splitUnmatchedPhrase(spoken, baseId, ctx);
      return parts ?? [single];
    }),
  );

  return perItem.flat();
}

function normalizeId(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0B80-\u0BFF]+/gi, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

export default resolveVoiceFoodMatches;
