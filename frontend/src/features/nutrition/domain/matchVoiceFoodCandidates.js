/**
 * Classify food-search hits for a spoken food name.
 * Exact / strong matches auto-select; generic names stay ambiguous.
 */

/**
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeVoiceFoodKey(name) {
  return String(name ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s.-]/gu, '')
    .replace(/\s+/g, ' ');
}

/**
 * @param {string} name
 * @returns {string[]}
 */
function wordsOf(name) {
  return normalizeVoiceFoodKey(name).split(/\s+/).filter(Boolean);
}

/**
 * Order-insensitive equality ("white rice" ≡ "rice white").
 * @param {string} a
 * @param {string} b
 */
function sameWords(a, b) {
  const wa = wordsOf(a).sort();
  const wb = wordsOf(b).sort();
  if (wa.length === 0 || wa.length !== wb.length) return false;
  return wa.every((w, i) => w === wb[i]);
}

/**
 * Every spoken word appears as a whole word in the candidate name.
 * @param {string} spoken
 * @param {string} candidate
 */
function containsAllSpokenWords(spoken, candidate) {
  const spokenWords = wordsOf(spoken);
  const candidateWords = new Set(wordsOf(candidate));
  if (spokenWords.length === 0) return false;
  return spokenWords.every((w) => candidateWords.has(w));
}

/**
 * @param {object[]} items
 * @returns {object[]}
 */
function dedupeByName(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const key = normalizeVoiceFoodKey(item?.name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Classify search results for one spoken food phrase.
 *
 * @param {string} spokenName
 * @param {object[]} searchResults
 * @returns {{
 *   status: 'matched'|'ambiguous'|'unmatched',
 *   item: object|null,
 *   candidates: object[],
 * }}
 */
export function classifyVoiceFoodMatch(spokenName, searchResults) {
  const spoken = normalizeVoiceFoodKey(spokenName);
  const items = dedupeByName(searchResults);
  if (!spoken) {
    return { status: 'unmatched', item: null, candidates: [] };
  }
  if (items.length === 0) {
    return { status: 'unmatched', item: null, candidates: [] };
  }

  const exact = items.filter((item) => normalizeVoiceFoodKey(item.name) === spoken);
  if (exact.length === 1) {
    return { status: 'matched', item: exact[0], candidates: exact };
  }
  if (exact.length > 1) {
    return { status: 'ambiguous', item: null, candidates: exact.slice(0, 8) };
  }

  const orderInsensitive = items.filter((item) => sameWords(spoken, item.name));
  if (orderInsensitive.length === 1) {
    return { status: 'matched', item: orderInsensitive[0], candidates: orderInsensitive };
  }
  if (orderInsensitive.length > 1) {
    return { status: 'ambiguous', item: null, candidates: orderInsensitive.slice(0, 8) };
  }

  const wordHits = items.filter((item) => containsAllSpokenWords(spoken, item.name));
  const spokenWordCount = wordsOf(spoken).length;

  // Generic one-word names ("chicken") must not auto-pick a specific dish.
  if (spokenWordCount === 1 && wordHits.length > 1) {
    return { status: 'ambiguous', item: null, candidates: wordHits.slice(0, 8) };
  }

  if (wordHits.length === 1) {
    return { status: 'matched', item: wordHits[0], candidates: wordHits };
  }
  if (wordHits.length > 1) {
    // Prefer a candidate whose name is only the spoken words (no extra dish words).
    const tight = wordHits.filter((item) => wordsOf(item.name).length === spokenWordCount);
    if (tight.length === 1) {
      return { status: 'matched', item: tight[0], candidates: tight };
    }
    return { status: 'ambiguous', item: null, candidates: wordHits.slice(0, 8) };
  }

  // Substring overlap only — ignore unrelated search noise with no shared tokens.
  const loose = items.filter((item) => {
    const n = normalizeVoiceFoodKey(item.name);
    return n.includes(spoken) || spoken.includes(n);
  });
  if (loose.length === 1) {
    return { status: 'matched', item: loose[0], candidates: loose };
  }
  if (loose.length > 1) {
    return { status: 'ambiguous', item: null, candidates: loose.slice(0, 8) };
  }
  return { status: 'unmatched', item: null, candidates: [] };
}

/**
 * Build a measure object for tray add from spoken quantity + matched food.
 * Does not invent quantities when none were spoken.
 *
 * @param {object} matchedItem
 * @param {{ quantity?: number|null, measureHint?: string|null }} [spoken]
 * @param {{ defaultMeasureForItem: Function, isPieceCountableFood: Function, availableMeasureUnits: Function }} helpers
 * @returns {{ unit: string, quantity: number }}
 */
export function measureFromVoiceMatch(matchedItem, spoken, helpers) {
  const { defaultMeasureForItem, isPieceCountableFood, availableMeasureUnits } = helpers;
  const defaults = defaultMeasureForItem(matchedItem);
  const qty = Number(spoken?.quantity);
  const hasQty = Number.isFinite(qty) && qty > 0;
  const hint = String(spoken?.measureHint || '').toLowerCase();
  const units = availableMeasureUnits(matchedItem);

  if (!hasQty) {
    return { unit: defaults.unit, quantity: defaults.quantity };
  }

  if (isPieceCountableFood(matchedItem) || units.includes('pcs') || hint === 'pcs' || hint === 'piece') {
    return { unit: 'pcs', quantity: qty };
  }

  if ((hint === 'cup' || hint === 'glass' || hint === 'bowl' || hint === 'ml') && units.includes('ml')) {
    // Spoken cups/glasses → treat as servings of the default liquid amount.
    return { unit: 'ml', quantity: Math.round(defaults.quantity * qty) };
  }

  if (hint === 'plate' || hint === 'serving' || hint === 'scoop') {
    if (units.includes('pcs')) {
      return { unit: 'pcs', quantity: qty };
    }
    return { unit: defaults.unit, quantity: Math.round(defaults.quantity * qty) };
  }

  if (units.includes('g')) {
    return { unit: 'g', quantity: Math.round(defaults.quantity * qty) };
  }
  if (units.includes('ml')) {
    return { unit: 'ml', quantity: Math.round(defaults.quantity * qty) };
  }
  return { unit: defaults.unit, quantity: qty };
}

export default classifyVoiceFoodMatch;
