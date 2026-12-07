/**
 * Parse a voice transcript into multiple food names / items.
 * Splits on commas, " and ", newlines; drops filler words; extracts quantities.
 */
import { isPieceCountableFood } from './foodMeasureUnits';

const NOISE = new Set([
  'um',
  'uh',
  'ah',
  'er',
  'like',
  'please',
  'add',
  'also',
  'then',
  'and',
  'with',
  'some',
  'a',
  'an',
  'the',
  'of',
  'to',
  'my',
  'meal',
  'food',
  'items',
  'item',
]);

/** Leading phrases that are not food names. */
const LEADING_PHRASE_RE =
  /^(?:i\s+(?:just\s+)?(?:ate|had|have|want|needed?|will\s+have|would\s+like)|(?:please\s+)?(?:add|log|record)|can\s+i\s+(?:have|get)|give\s+me)\s+/i;

const WORD_NUMBERS = Object.freeze({
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
});

const MEASURE_WORDS = new Set([
  'cup',
  'cups',
  'plate',
  'plates',
  'bowl',
  'bowls',
  'piece',
  'pieces',
  'pcs',
  'serving',
  'servings',
  'scoop',
  'scoops',
  'glass',
  'glasses',
]);

const MAX_NAMES = 8;

/**
 * Light singularization for spoken plurals (idlis → idli).
 * @param {string} word
 * @returns {string}
 */
export function singularizeSpokenFoodWord(word) {
  const raw = String(word || '');
  const lower = raw.toLowerCase();
  if (lower.endsWith('ies') && lower.length > 4) {
    return `${raw.slice(0, -3)}y`;
  }
  if (lower.endsWith('sses') || lower.endsWith('ss')) return raw;
  if (lower.endsWith('s') && !lower.endsWith('us') && lower.length > 3) {
    return raw.slice(0, -1);
  }
  return raw;
}

/**
 * @param {string} text
 * @returns {string}
 */
function stripLeadingPhrase(text) {
  return String(text || '').trim().replace(LEADING_PHRASE_RE, '').trim();
}

/**
 * @param {string} chunk
 * @returns {{ name: string, quantity: number|null, measureHint: string|null }}
 */
export function parseVoiceFoodChunk(chunk) {
  const words = String(chunk || '')
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9]+|[^a-z0-9.]+$/gi, ''))
    .filter(Boolean);

  if (words.length === 0) {
    return { name: '', quantity: null, measureHint: null };
  }

  let quantity = null;
  let measureHint = null;
  let start = 0;

  const first = words[0].toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, first)) {
    quantity = WORD_NUMBERS[first];
    start = 1;
  } else if (/^\d+(?:\.\d+)?$/.test(words[0])) {
    quantity = Number(words[0]);
    start = 1;
  }

  if (start < words.length && MEASURE_WORDS.has(words[start].toLowerCase())) {
    measureHint = words[start].toLowerCase().replace(/s$/, '');
    if (measureHint === 'pc') measureHint = 'pcs';
    if (measureHint === 'piece') measureHint = 'pcs';
    start += 1;
    if (words[start]?.toLowerCase() === 'of') start += 1;
  }

  const nameWords = words
    .slice(start)
    .filter((w) => !NOISE.has(w.toLowerCase().replace(/[^a-z']/gi, '')))
    .map((w, idx, arr) => {
      // Singularize counted piece foods only ("two idlis" → idli), not "rice".
      if (quantity != null && idx === arr.length - 1) {
        const singular = singularizeSpokenFoodWord(w);
        if (isPieceCountableFood(singular) || isPieceCountableFood(w)) {
          return singular;
        }
      }
      return w;
    });

  const name = nameWords.join(' ').trim();
  return {
    name,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : null,
    measureHint,
  };
}

/**
 * Structured parse: food names plus optional spoken quantity / measure hint.
 * @param {string} transcript
 * @param {{ max?: number }} [opts]
 * @returns {Array<{ name: string, quantity: number|null, measureHint: string|null }>}
 */
export function parseVoiceFoodItems(transcript, opts = {}) {
  const max = Number.isFinite(opts.max) ? opts.max : MAX_NAMES;
  const raw = stripLeadingPhrase(transcript);
  if (!raw) return [];

  const chunks = raw
    .split(/,|\band\b|\n+/i)
    .map((part) =>
      part
        .replace(/[.!?;:]+$/g, '')
        .replace(/^[\s.!?;:]+/g, '')
        .trim(),
    )
    .filter(Boolean);

  const items = [];
  const seen = new Set();

  for (const chunk of chunks) {
    const parsed = parseVoiceFoodChunk(chunk);
    if (!parsed.name) continue;
    const key = parsed.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(parsed);
    if (items.length >= max) break;
  }

  return items;
}

/**
 * @param {string} transcript
 * @param {{ max?: number }} [opts]
 * @returns {string[]}
 */
export function parseVoiceFoodNames(transcript, opts = {}) {
  return parseVoiceFoodItems(transcript, opts).map((item) => item.name);
}

export default parseVoiceFoodNames;
