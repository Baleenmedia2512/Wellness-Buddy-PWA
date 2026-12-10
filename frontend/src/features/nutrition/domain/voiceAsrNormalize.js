/**
 * Fix common Web Speech mishearings for South Indian food phrases.
 * Example: "beans boreal" → "beans poriyal"
 */

const WORD_FIXES = Object.freeze([
  [/\bboreal\b/gi, 'poriyal'],
  [/\bborial\b/gi, 'poriyal'],
  [/\bporial\b/gi, 'poriyal'],
  [/\bporiyalf\b/gi, 'poriyal'],
  [/\bthuvian\b/gi, 'thuvaiyal'],
  [/\bthoovaiyal\b/gi, 'thuvaiyal'],
  [/\bthovial\b/gi, 'thuvaiyal'],
  [/\bthovil\b/gi, 'thuvaiyal'],
  [/\btovil\b/gi, 'thuvaiyal'],
  [/\btovial\b/gi, 'thuvaiyal'],
  [/\bpodina\b/gi, 'pudina'],
  [/\bpoodina\b/gi, 'pudina'],
  [/\bsoundbar\b/gi, 'sambar'],
  [/\bchapathi\b/gi, 'chapati'],
  [/\bchappathi\b/gi, 'chapati'],
  [/\bidly\b/gi, 'idli'],
  [/\bdhosai\b/gi, 'dosa'],
  [/\bdhosha\b/gi, 'dosa'],
  [/\bkulambu\b/gi, 'kuzhambu'],
  [/\bkolambu\b/gi, 'kuzhambu'],
  [/\bkozhambu\b/gi, 'kuzhambu'],
]);

/**
 * Dish-style second words — keep with the vegetable ("Beans Poriyal", "Potato Fry").
 * Do not Title-Case-split these into two foods.
 */
/** Only compound endings (veg + style), not standalone dishes like sambar. */
export const DISH_STYLE_SECONDS = new Set([
  'poriyal',
  'porial',
  'boreal',
  'borial',
  'fry',
  'gravy',
  'curry',
  'chutney',
  'sabzi',
  'thoran',
  'palya',
  'bhaji',
  'varuval',
  'roast',
  'masala',
]);

/**
 * @param {string} match
 * @param {string} replacement
 */
function matchCase(match, replacement) {
  if (!match) return replacement;
  if (match === match.toUpperCase()) return replacement.toUpperCase();
  if (match[0] === match[0].toUpperCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * @param {string} text
 * @returns {string}
 */
export function normalizeVoiceAsrFoodText(text) {
  let out = String(text || '').trim();
  if (!out) return '';
  for (const [pattern, replacement] of WORD_FIXES) {
    out = out.replace(pattern, (match) => matchCase(match, replacement));
  }
  // Collapse spaces/tabs only — keep newlines so multi-line voice splits still work.
  return out.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * @param {string} word
 * @returns {boolean}
 */
export function isDishStyleSecondWord(word) {
  const w = normalizeVoiceAsrFoodText(String(word || '').toLowerCase());
  return DISH_STYLE_SECONDS.has(w);
}

export default normalizeVoiceAsrFoodText;
