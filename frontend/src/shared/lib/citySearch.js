/**
 * Live city lookup via OpenStreetMap Nominatim for typable city inputs.
 * Always fails soft (returns []) so users can type and save any city offline.
 */

const CITY_CACHE = new Map();
const MAX_CACHE_ENTRIES = 60;

/**
 * Extract a clean city suggestion from a Nominatim search result.
 * Filters out non-settlement POIs/streets.
 *
 * @param {Record<string, any>} item
 * @param {number} [maxLength=40]
 * @returns {{ name: string, subtitle: string } | null}
 */
export function extractCitySuggestion(item, maxLength = 40) {
  if (!item || typeof item !== 'object') return null;
  const addr = item.address && typeof item.address === 'object' ? item.address : {};
  const hasSettlementAddr = Boolean(
    addr.city || addr.town || addr.village || addr.municipality,
  );
  const isPlaceOrBoundary = item.class === 'place' || item.class === 'boundary';
  if (!hasSettlementAddr && !isPlaceOrBoundary) return null;

  const rawCity = addr.city
    || addr.town
    || addr.village
    || addr.municipality
    || addr.state_district
    || addr.county
    || item.name;

  const name = String(rawCity || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > maxLength) return null;

  const subtitleParts = [addr.state, addr.country]
    .map((part) => String(part || '').trim())
    .filter((part) => part && part.toLowerCase() !== name.toLowerCase());

  return {
    name,
    subtitle: Array.from(new Set(subtitleParts)).join(', '),
  };
}

/**
 * Deduplicate city suggestions, preferring entries that include state/country context.
 *
 * @param {Array<{ name: string, subtitle: string }>} items
 * @param {number} [limit=8]
 * @returns {Array<{ name: string, subtitle: string }>}
 */
export function dedupeCitySuggestions(items, limit = 8) {
  const seen = new Map();
  for (const item of items || []) {
    if (!item?.name) continue;
    const key = `${item.name.toLowerCase()}|${(item.subtitle || '').toLowerCase()}`;
    if (!seen.has(key)) {
      seen.set(key, item);
    }
    if (seen.size >= limit) break;
  }
  return Array.from(seen.values());
}

/**
 * Search matching cities/towns for a typed query.
 *
 * @param {string} query
 * @param {{ signal?: AbortSignal, maxLength?: number, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Array<{ name: string, subtitle: string }>>}
 */
export async function searchCities(
  query,
  { signal, maxLength = 40, fetchImpl = typeof fetch === 'function' ? fetch : null } = {},
) {
  const trimmed = String(query || '').trim().replace(/\s+/g, ' ');
  if (trimmed.length < 2 || !fetchImpl) return [];

  const cacheKey = `${trimmed.toLowerCase()}:${maxLength}`;
  if (CITY_CACHE.has(cacheKey)) {
    return CITY_CACHE.get(cacheKey);
  }

  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=10&accept-language=en&featuretype=settlement&q=${encodeURIComponent(trimmed)}`;

  try {
    const response = await fetchImpl(url, {
      signal,
      headers: {
        'User-Agent': 'WellnessBuddy/1.0',
        Accept: 'application/json',
        'Accept-Language': 'en',
      },
    });
    if (!response?.ok) return [];
    const rows = await response.json();
    if (!Array.isArray(rows)) return [];

    const suggestions = dedupeCitySuggestions(
      rows.map((row) => extractCitySuggestion(row, maxLength)).filter(Boolean),
      8,
    );

    if (CITY_CACHE.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = CITY_CACHE.keys().next().value;
      if (oldestKey !== undefined) CITY_CACHE.delete(oldestKey);
    }
    CITY_CACHE.set(cacheKey, suggestions);
    return suggestions;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return [];
  }
}
