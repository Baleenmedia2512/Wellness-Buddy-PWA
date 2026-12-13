/**
 * Parse a voice transcript into multiple food names / items.
 * Supports English, Tanglish (romanized Tamil), and Tamil script.
 * Splits on commas / and / மற்றும் / newlines; drops filler; extracts quantities.
 */
import { isPieceCountableFood } from './foodMeasureUnits';
import {
  isDishStyleSecondWord,
  normalizeVoiceAsrFoodText,
} from './voiceAsrNormalize';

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
  // Tanglish / Tamil fillers
  'please',
  'seri',
  'okay',
  'ok',
  'umma',
  'ande',
]);

/** Tamil filler / connector tokens (normalized). */
const TAMIL_NOISE = new Set([
  'உம்',
  'மும்',
  'யும்',
  'கொஞ்சம்',
  'சிறிது',
  'தயவுசெய்து',
  'போடு',
  'சேர்',
  'சேர்த்து',
]);

/** Leading phrases that are not food names (English + common Tamil). */
const LEADING_PHRASE_RE =
  /^(?:i\s+(?:just\s+)?(?:ate|had|have|want|needed?|will\s+have|would\s+like)|(?:please\s+)?(?:add|log|record)|can\s+i\s+(?:have|get)|give\s+me|நான்\s+(?:சாப்பிட்டேன்|சாப்பிட்டேன்|சாப்பிட்ட|வாங்கினேன்|வேண்டும்)|(?:தயவுசெய்து\s+)?(?:சேர்|போடு|ஆட்)|எனக்கு\s+)\s*/iu;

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
  // Tanglish
  rendu: 2,
  rondu: 2,
  onnu: 1,
  moonu: 3,
  naalu: 4,
  anju: 5,
  // Tamil
  ஒன்று: 1,
  ஒரு: 1,
  இரண்டு: 2,
  ரெண்டு: 2,
  மூன்று: 3,
  மூணு: 3,
  நான்கு: 4,
  நாலு: 4,
  ஐந்து: 5,
  அஞ்சு: 5,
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
  // Tanglish / Tamil
  'plateu',
  'plateku',
  'கிளாஸ்',
  'கப்',
  'பிளேட்',
  'தட்டு',
  'கிண்ணம்',
]);

/** Split multi-food utterances across English + Indian languages. */
const SPLIT_RE = /,|(?:^|\s)(?:and|plus)(?:\s|$)|மற்றும்|மேலும்|கூட|और|तथा|మరియు|మరి|ಮತ್ತು|ഒപ്പം|ഉം|এবং|आणि|\n+/iu;

const MAX_NAMES = 8;

/**
 * Light singularization for spoken plurals (idlis → idli).
 * @param {string} word
 * @returns {string}
 */
export function singularizeSpokenFoodWord(word) {
  const raw = String(word || '');
  const lower = raw.toLowerCase();
  if (/[\u0B80-\u0BFF]/.test(raw)) return raw;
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
 * Trim punctuation but keep Latin + Tamil letters/digits + combining marks (virama).
 * @param {string} word
 * @returns {string}
 */
function cleanSpokenToken(word) {
  return String(word || '')
    .replace(/^[^\p{L}\p{N}\p{M}.]+|[^\p{L}\p{N}\p{M}.]+$/gu, '')
    .trim();
}

/**
 * @param {string} word
 * @returns {boolean}
 */
function isNoiseToken(word) {
  const raw = String(word || '').trim();
  if (!raw) return true;
  if (TAMIL_NOISE.has(raw)) return true;
  const latin = raw.toLowerCase().replace(/[^\p{L}']/gu, '');
  return Boolean(latin) && NOISE.has(latin);
}

/**
 * @param {string} chunk
 * @returns {{ name: string, quantity: number|null, measureHint: string|null }}
 */
export function parseVoiceFoodChunk(chunk) {
  const words = String(chunk || '')
    .split(/\s+/)
    .map(cleanSpokenToken)
    .filter(Boolean);

  if (words.length === 0) {
    return { name: '', quantity: null, measureHint: null };
  }

  let quantity = null;
  let measureHint = null;
  let start = 0;

  const first = words[0];
  const firstKey = first.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(WORD_NUMBERS, first)
    || Object.prototype.hasOwnProperty.call(WORD_NUMBERS, firstKey)) {
    quantity = WORD_NUMBERS[first] ?? WORD_NUMBERS[firstKey];
    start = 1;
  } else if (/^\d+(?:\.\d+)?$/.test(words[0])) {
    quantity = Number(words[0]);
    start = 1;
  }

  if (start < words.length) {
    const measureRaw = words[start];
    const measureKey = measureRaw.toLowerCase();
    if (MEASURE_WORDS.has(measureRaw) || MEASURE_WORDS.has(measureKey)) {
      measureHint = measureKey.replace(/s$/, '');
      if (measureHint === 'pc') measureHint = 'pcs';
      if (measureHint === 'piece') measureHint = 'pcs';
      if (measureRaw === 'தட்டு' || measureRaw === 'பிளேட்') measureHint = 'plate';
      if (measureRaw === 'கப்' || measureRaw === 'கிளாஸ்') measureHint = 'cup';
      start += 1;
      if (words[start]?.toLowerCase() === 'of' || words[start] === 'இன்') start += 1;
    }
  }

  const nameWords = words
    .slice(start)
    .filter((w) => !isNoiseToken(w))
    .map((w, idx, arr) => {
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
 * Split a phrase that has no "and"/comma but Title-Case food boundaries
 * e.g. "Tomato rice Soundbar Potato fry" → ["Tomato rice", "Soundbar", "Potato fry"]
 * Keeps "Beans Poriyal" / "Potato Fry" as one dish.
 * @param {string} text
 * @returns {string[]}
 */
export function splitTitleCaseFoodPhrases(text) {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const parts = raw
    .replace(/([a-z0-9\u0B80-\u0BFF])\s+([A-Z])/g, '$1\n$2')
    .split(/\n+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return [raw];

  // Re-join vegetable + dish style ("Beans" + "Poriyal" / "Boreal" → one item).
  const merged = [];
  for (let i = 0; i < parts.length; i += 1) {
    const cur = parts[i];
    const next = parts[i + 1];
    if (next && isDishStyleSecondWord(next)) {
      merged.push(`${cur} ${normalizeVoiceAsrFoodText(next)}`);
      i += 1;
      continue;
    }
    // Also join when current ends with a veg word and next is dish-style lowercase.
    merged.push(cur);
  }
  return merged.length > 0 ? merged : [raw];
}

/**
 * Structured parse: food names plus optional spoken quantity / measure hint.
 * @param {string} transcript
 * @param {{ max?: number }} [opts]
 * @returns {Array<{ name: string, quantity: number|null, measureHint: string|null }>}
 */
export function parseVoiceFoodItems(transcript, opts = {}) {
  const max = Number.isFinite(opts.max) ? opts.max : MAX_NAMES;
  // Fix ASR typos first ("Beans Boreal" → "Beans poriyal").
  const raw = normalizeVoiceAsrFoodText(stripLeadingPhrase(transcript));
  if (!raw) return [];

  let chunks = raw
    .split(SPLIT_RE)
    .map((part) =>
      part
        .replace(/[.!?;:]+$/gu, '')
        .replace(/^[\s.!?;:]+/gu, '')
        .trim(),
    )
    .filter(Boolean);

  // Continuous speech often omits "and" — split Title-Case food boundaries.
  if (chunks.length === 1) {
    chunks = splitTitleCaseFoodPhrases(chunks[0]);
  }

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
