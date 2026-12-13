/**
 * Multilingual food name catalog.
 * English `canonicalName` is the only value used for DB search / logging.
 * Translations are for voice/text matching and display — never create duplicate foods.
 *
 * `saz` = Sourashtra (சௌராஷ்டிரம்). Labels use community Tamil-script /
 * Gujarati-related forms common among TN Sourashtra speakers.
 */
import { normalizeVoiceAsrFoodText } from './voiceAsrNormalize';

/**
 * @typedef {{
 *   foodId: string,
 *   canonicalName: string,
 *   translations: Record<string, string>,
 *   aliases?: string[],
 * }} FoodTranslationEntry
 */

/** @type {FoodTranslationEntry[]} */
export const FOOD_TRANSLATION_CATALOG = Object.freeze([
  {
    foodId: 'sambar',
    canonicalName: 'Sambar',
    aliases: ['soundbar', 'sambaar'],
    translations: {
      en: 'Sambar', ta: 'சாம்பார்', hi: 'सांभर', kn: 'ಸಾಂಬಾರ್',
      te: 'సాంబార్', ml: 'സാമ്പാർ', ur: 'سامبر', bn: 'সাম্বার', mr: 'सांभार',
      saz: 'சாம்பார்',
    },
  },
  {
    foodId: 'beans-poriyal',
    canonicalName: 'Beans Poriyal',
    aliases: [
      'beans boreal',
      'beans borial',
      'beans porial',
      'bean poriyal',
      'beans poriyal',
      'beans fry',
      'bean fry',
    ],
    translations: {
      en: 'Beans Poriyal',
      ta: 'பீன்ஸ் பொரியல்',
      hi: 'बीन्स पोरियल',
      kn: 'ಬೀನ್ಸ್ ಪಲ್ಯ',
      te: 'బీన్స్ వేపుడు',
      ml: 'ബീൻസ് തോരൻ',
      ur: 'بینز پوریال',
      bn: 'বিন্স ভাজা',
      mr: 'बीन्स भाजी',
      saz: 'பீன்ஸ் பொரியல்',
    },
  },
  {
    foodId: 'carrot-poriyal',
    canonicalName: 'Carrot Poriyal',
    aliases: ['carrot boreal', 'carrot porial', 'carrot fry'],
    translations: {
      en: 'Carrot Poriyal',
      ta: 'கேரட் பொரியல்',
      hi: 'गाजर पोरियल',
      kn: 'ಕ್ಯಾರೆಟ್ ಪಲ್ಯ',
      te: 'క్యారెట్ వేపుడు',
      ml: 'ക്യാരറ്റ് തോരൻ',
      ur: 'گاجر پوریال',
      bn: 'গাজর ভাজা',
      mr: 'गाजर भाजी',
      saz: 'கேரட் பொரியல்',
    },
  },
  {
    foodId: 'cabbage-poriyal',
    canonicalName: 'Cabbage Poriyal',
    aliases: ['cabbage boreal', 'cabbage porial', 'cabbage fry'],
    translations: {
      en: 'Cabbage Poriyal',
      ta: 'முட்டைகோஸ் பொரியல்',
      hi: 'पत्ता गोभी पोरियल',
      kn: 'ಎಲೆಕೋಸು ಪಲ್ಯ',
      te: 'క్యాబేజీ వేపుడు',
      ml: 'കാബേജ് തോരൻ',
      ur: 'بند گوبھی پوریال',
      bn: 'বাঁধাকপি ভাজা',
      mr: 'कोबी भाजी',
      saz: 'முட்டைகோஸ் பொரியல்',
    },
  },
  {
    foodId: 'white-rice',
    canonicalName: 'White Rice',
    aliases: ['white rice', 'plain white rice'],
    translations: {
      en: 'White Rice', ta: 'வெள்ளை சாதம்', hi: 'सफेद चावल', kn: 'ಬಿಳಿ ಅನ್ನ',
      te: 'తెల్లని అన్నం', ml: 'വെള്ള ചോറ്', ur: 'سفید چاول', bn: 'সাদা ভাত', mr: 'पांढरा भात',
      saz: 'வெள்ளை அன்னம்',
    },
  },
  {
    foodId: 'plain-rice',
    canonicalName: 'Plain Rice',
    aliases: ['plain rice', 'plain white rice', 'steamed rice', 'saatham', 'sadam'],
    translations: {
      en: 'Plain Rice', ta: 'சாதம்', hi: 'सादा चावल', kn: 'ಸಾದಾ ಅನ್ನ',
      te: 'సాదా అన్నం', ml: 'സാധാ ചോറ്', ur: 'سادہ چاول', bn: 'সাদা ভাত', mr: 'साधा भात',
      saz: 'அன்னம்',
    },
  },
  {
    foodId: 'rice',
    canonicalName: 'Rice',
    translations: {
      en: 'Rice', ta: 'சாதம்', hi: 'चावल', kn: 'ಅನ್ನ',
      te: 'అన్నం', ml: 'ചോറ്', ur: 'چاول', bn: 'ভাত', mr: 'भात',
      saz: 'அன்னம்',
    },
  },
  {
    foodId: 'kara-kuzhambu',
    canonicalName: 'Kara Kuzhambu',
    aliases: [
      'kara kulambu',
      'kara kozhambu',
      'kara kolambu',
      'karakuzhambu',
      'spicy kuzhambu',
    ],
    translations: {
      en: 'Kara Kuzhambu',
      ta: 'கார குழம்பு',
      hi: 'कारा कुज़ाम्बु',
      kn: 'ಕಾರ ಕುಳಂಬು',
      te: 'కార కుళంబు',
      ml: 'കാര കുഴമ്പ്',
      ur: 'کارا کژمبو',
      bn: 'কারা কুজাম্বু',
      mr: 'कारा कुळंबू',
      saz: 'கார குழம்பு',
    },
  },
  {
    foodId: 'idli',
    canonicalName: 'Idli',
    translations: {
      en: 'Idli', ta: 'இட்லி', hi: 'इडली', kn: 'ಇಡ್ಲಿ',
      te: 'ఇడ్లీ', ml: 'ഇഡ്ഡലി', ur: 'ڈلی', bn: 'ইডলি', mr: 'इडली',
      saz: 'இட்லி',
    },
  },
  {
    foodId: 'dosa',
    canonicalName: 'Dosa',
    translations: {
      en: 'Dosa', ta: 'தோசை', hi: 'डोसा', kn: 'ದೋಸೆ',
      te: 'దోస', ml: 'ദോശ', ur: 'ڈوسا', bn: 'ডোসা', mr: 'डोसा',
      saz: 'தோசை',
    },
  },
  {
    foodId: 'coconut-chutney',
    canonicalName: 'Coconut Chutney',
    translations: {
      en: 'Coconut Chutney', ta: 'தேங்காய் சட்னி', hi: 'नारियल चटनी', kn: 'ತೆಂಗಿನಕಾಯಿ ಚಟ್ನಿ',
      te: 'కొబ్బరి చట్నీ', ml: 'തേങ്ങാ ചട്നി', ur: 'ناریل چٹنی', bn: 'নারকেল চাটনি', mr: 'नारळ चटणी',
      saz: 'தேங்காய் சட்னி',
    },
  },
  {
    foodId: 'chutney',
    canonicalName: 'Chutney',
    translations: {
      en: 'Chutney', ta: 'சட்னி', hi: 'चटनी', kn: 'ಚಟ್ನಿ',
      te: 'చట్నీ', ml: 'ചട്നി', ur: 'چٹنی', bn: 'চাটনি', mr: 'चटणी',
      saz: 'சட்னி',
    },
  },
  {
    foodId: 'chicken-65',
    canonicalName: 'Chicken 65',
    translations: {
      en: 'Chicken 65', ta: 'சிக்கன் 65', hi: 'चिकन 65', kn: 'ಚಿಕನ್ 65',
      te: 'చికెన్ 65', ml: 'ചിക്കൻ 65', ur: 'چکن 65', bn: 'চিকেন ৬৫', mr: 'चिकन ६५',
      saz: 'சிக்கன் 65',
    },
  },
  {
    foodId: 'chicken-gravy',
    canonicalName: 'Chicken Gravy',
    translations: {
      en: 'Chicken Gravy', ta: 'சிக்கன் கிரேவி', hi: 'चिकन ग्रेवी', kn: 'ಚಿಕನ್ ಗ್ರೇವಿ',
      te: 'చికెన్ గ్రేవీ', ml: 'ചിക്കൻ ഗ്രേവി', ur: 'چکن گریوی', bn: 'চিকেন গ্রেভি', mr: 'चिकन ग्रेवी',
      saz: 'சிக்கன் கிரேவி',
    },
  },
  {
    foodId: 'grilled-chicken',
    canonicalName: 'Grilled Chicken',
    translations: {
      en: 'Grilled Chicken', ta: 'கிரில்ட் சிக்கன்', hi: 'ग्रिल्ड चिकन', kn: 'ಗ್ರಿಲ್ಡ್ ಚಿಕನ್',
      te: 'గ్రిల్డ్ చికెన్', ml: 'ഗ്രിൽഡ് ചിക്കൻ', ur: 'گرلڈ چکن', bn: 'গ্রিলড চিকেন', mr: 'ग्रिल्ड चिकन',
      saz: 'கிரில்ட் சிக்கன்',
    },
  },
  {
    foodId: 'chapati',
    canonicalName: 'Chapati',
    translations: {
      en: 'Chapati', ta: 'சப்பாத்தி', hi: 'चपाती', kn: 'ಚಪಾತಿ',
      te: 'చపాతి', ml: 'ചപ്പാത്തി', ur: 'چپاتی', bn: 'রুটি', mr: 'चपाती',
      saz: 'சப்பாத்தி',
    },
  },
  {
    foodId: 'potato-fry',
    canonicalName: 'Potato Fry',
    translations: {
      en: 'Potato Fry', ta: 'உருளைக்கிழங்கு வறுவல்', hi: 'आलू फ्राई', kn: 'ಆಲೂಗಡ್ಡೆ ಫ್ರೈ',
      te: 'బంగాళాదుంప ఫ్రై', ml: 'ഉരുളക്കിഴങ്ങ് ഫ്രൈ', ur: 'آلو فرائی', bn: 'আলু ভাজা', mr: 'बटाटा फ्राई',
      saz: 'உருளைக்கிழங்கு வறுவல்',
    },
  },
  {
    foodId: 'tomato-rice',
    canonicalName: 'Tomato Rice',
    translations: {
      en: 'Tomato Rice', ta: 'தக்காளி சாதம்', hi: 'टमाटर राइस', kn: 'ಟೊಮ್ಯಾಟೊ ಅನ್ನ',
      te: 'టమోటా అన్నం', ml: 'തക്കാളി ചോറ്', ur: 'ٹماٹر رائس', bn: 'টমেটো ভাত', mr: 'टोमॅटो भात',
      saz: 'தக்காளி அன்னம்',
    },
  },
  {
    foodId: 'chicken-biryani',
    canonicalName: 'Chicken Biryani',
    translations: {
      en: 'Chicken Biryani', ta: 'சிக்கன் பிரியாணி', hi: 'चिकन बिरयानी', kn: 'ಚಿಕನ್ ಬಿರಿಯಾನಿ',
      te: 'చికెన్ బిర్యానీ', ml: 'ചിക്കൻ ബിരിയാണി', ur: 'چکن بریانی', bn: 'চিকেন বিরিয়ানি', mr: 'चिकन बिर्याणी',
      saz: 'சிக்கன் பிரியாணி',
    },
  },
  {
    foodId: 'curd-rice',
    canonicalName: 'Curd Rice',
    translations: {
      en: 'Curd Rice', ta: 'தயிர் சாதம்', hi: 'दही चावल', kn: 'ಮೊಸರು ಅನ್ನ',
      te: 'పెరుగు అన్నం', ml: 'തൈര് ചോറ്', ur: 'دہی چاول', bn: 'দই ভাত', mr: 'दही भात',
      saz: 'தயிர் அன்னம்',
    },
  },
  {
    foodId: 'rasam',
    canonicalName: 'Rasam',
    translations: {
      en: 'Rasam', ta: 'ரசம்', hi: 'रसम', kn: 'ರಸಂ',
      te: 'రసం', ml: 'രസം', ur: 'رسم', bn: 'রসম', mr: 'रसम',
      saz: 'ரசம்',
    },
  },
  {
    foodId: 'dal',
    canonicalName: 'Dal',
    translations: {
      en: 'Dal', ta: 'பருப்பு', hi: 'दाल', kn: 'ಬೇಳೆ',
      te: 'పప్పు', ml: 'പരിപ്പ്', ur: 'دال', bn: 'ডাল', mr: 'डाळ',
      saz: 'பருப்பு',
    },
  },
  {
    foodId: 'roti',
    canonicalName: 'Roti',
    translations: {
      en: 'Roti', ta: 'ரோட்டி', hi: 'रोटी', kn: 'ರೊಟ್ಟಿ',
      te: 'రొట్టి', ml: 'റൊട്ടി', ur: 'روٹی', bn: 'রুটি', mr: 'रोटी',
      saz: 'ரோட்டி',
    },
  },
  {
    foodId: 'porata',
    canonicalName: 'Porata',
    translations: {
      en: 'Porata', ta: 'போராட்டா', hi: 'पराठा', kn: 'ಪರೋಟ',
      te: 'పరోటా', ml: 'പൊറോട്ട', ur: 'پراٹھا', bn: 'পরোটা', mr: 'पराठा',
      saz: 'போரோட்டா',
    },
  },
  {
    foodId: 'idiyappam',
    canonicalName: 'Idiyappam',
    translations: {
      en: 'Idiyappam', ta: 'இடியாப்பம்', hi: 'सेवई', kn: 'ಇಡಿಯಾಪ್ಪಂ',
      te: 'ఇడియప్పం', ml: 'ഇടിയപ്പം', ur: 'اڈیاپم', bn: 'ইডিয়াপ্পাম', mr: 'इडियाप्पम',
      saz: 'இடியாப்பம்',
    },
  },
]);

/**
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeTranslationKey(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s.-]/gu, '')
    .replace(/\s+/g, ' ');
}

/** @type {Map<string, FoodTranslationEntry>|null} */
let reverseIndexCache = null;
/** @type {Map<string, FoodTranslationEntry>|null} */
let byIdCache = null;

/**
 * @returns {Map<string, FoodTranslationEntry>}
 */
export function getFoodTranslationByIdMap() {
  if (byIdCache) return byIdCache;
  const map = new Map();
  for (const entry of FOOD_TRANSLATION_CATALOG) {
    if (entry.foodId) map.set(String(entry.foodId).toLowerCase(), entry);
  }
  byIdCache = map;
  return map;
}

/**
 * Retrieve a translation entry by stable canonical food ID.
 * @param {string|null|undefined} foodId
 * @returns {FoodTranslationEntry|null}
 */
export function getFoodTranslationById(foodId) {
  const key = String(foodId || '').trim().toLowerCase();
  if (!key) return null;
  return getFoodTranslationByIdMap().get(key) || null;
}

/**
 * @returns {Map<string, FoodTranslationEntry>}
 */
export function getFoodTranslationReverseIndex() {
  if (reverseIndexCache) return reverseIndexCache;
  const map = new Map();
  for (const entry of FOOD_TRANSLATION_CATALOG) {
    map.set(normalizeTranslationKey(entry.canonicalName), entry);
    map.set(normalizeTranslationKey(entry.foodId.replace(/-/g, ' ')), entry);
    for (const text of Object.values(entry.translations || {})) {
      const key = normalizeTranslationKey(text);
      if (key) map.set(key, entry);
    }
    for (const alias of entry.aliases || []) {
      const key = normalizeTranslationKey(alias);
      if (key) map.set(key, entry);
    }
  }
  reverseIndexCache = map;
  return map;
}

/**
 * @param {string} spokenOrTyped
 * @returns {FoodTranslationEntry|null}
 */
export function lookupFoodTranslationEntry(spokenOrTyped) {
  const key = normalizeTranslationKey(spokenOrTyped);
  if (!key) return null;
  const index = getFoodTranslationReverseIndex();
  if (index.has(key)) return index.get(key);

  // Soft contains: longer catalog names that include the spoken phrase.
  let best = null;
  let bestLen = Infinity;
  for (const [alias, entry] of index.entries()) {
    if (alias.includes(key) || key.includes(alias)) {
      if (alias.length < bestLen) {
        best = entry;
        bestLen = alias.length;
      }
    }
  }
  return best;
}

/**
 * Display name in the selected UI language (falls back to English canonical).
 * @param {string} englishOrAnyName
 * @param {string} langId
 * @returns {string}
 */
export function getLocalizedFoodName(englishOrAnyName, langId = 'en') {
  const entry = lookupFoodTranslationEntry(englishOrAnyName);
  if (!entry) return String(englishOrAnyName || '').trim();
  const lang = String(langId || 'en');
  return entry.translations[lang] || entry.canonicalName;
}

/**
 * Format a food name for display according to the viewer's language preference.
 * - English ('en'): canonical English name only (e.g. "Sambar").
 * - Regional language: "<Regional> (<English>)" (e.g. "सांभर (Sambar)", "சாம்பார் (Sambar)").
 * Looks up by stable `foodId` first, then falls back to exact / canonical English name.
 * Never mutates the canonical English name stored in the DB.
 *
 * @param {string|{ foodId?: string|null, canonicalName?: string|null, name?: string|null }} foodOrName
 * @param {string} [langId='en']
 * @returns {string}
 */
export function formatBilingualFoodName(foodOrName, langId = 'en') {
  const isObj = foodOrName && typeof foodOrName === 'object';
  const rawName = String(
    isObj ? (foodOrName.canonicalName || foodOrName.name || '') : (foodOrName ?? ''),
  ).trim();
  const foodId = isObj ? foodOrName.foodId : null;
  const lang = String(langId || 'en').trim().toLowerCase() || 'en';

  const entry = (foodId ? getFoodTranslationById(foodId) : null)
    || lookupFoodTranslationExact(rawName)
    || (rawName ? lookupFoodTranslationEntry(rawName) : null);

  const english = rawName || entry?.canonicalName || '';
  if (!english) return '';
  if (lang === 'en') return english;

  const regional = String(entry?.translations?.[lang] || '').trim();
  if (!regional || regional.toLowerCase() === english.toLowerCase()) {
    return english;
  }
  return `${regional} (${english})`;
}

/**
 * Format a meal title or array of food items as a bilingual comma-separated list
 * using the logged-in viewer's language preference.
 *
 * @param {string|Array<string|object>} mealTitleOrItems
 * @param {string} [langId='en']
 * @returns {string}
 */
export function formatBilingualFoodList(mealTitleOrItems, langId = 'en') {
  if (Array.isArray(mealTitleOrItems)) {
    return mealTitleOrItems
      .map((item) => formatBilingualFoodName(item, langId))
      .filter(Boolean)
      .join(', ');
  }
  const raw = String(mealTitleOrItems || '').trim();
  if (!raw) return '';
  const lang = String(langId || 'en').trim().toLowerCase() || 'en';
  if (lang === 'en') return raw;
  const parts = raw.split(/\s*,\s*/).filter(Boolean);
  if (parts.length <= 1) return formatBilingualFoodName(raw, lang);
  return parts.map((part) => formatBilingualFoodName(part, lang)).join(', ');
}

/**
 * Resolve any-language food phrase to English search/canonical name.
 * @param {string} spokenOrTyped
 * @returns {{
 *   foodId: string|null,
 *   canonicalName: string,
 *   searchQuery: string,
 *   matchedTranslation: boolean,
 * }}
 */
export function resolveToCanonicalFoodName(spokenOrTyped) {
  const original = String(spokenOrTyped || '').trim();
  if (!original) {
    return { foodId: null, canonicalName: '', searchQuery: '', matchedTranslation: false };
  }
  const normalized = normalizeVoiceAsrFoodText(original);
  const entry = lookupFoodTranslationEntry(normalized)
    || lookupFoodTranslationEntry(original);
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
    canonicalName: normalized || original,
    searchQuery: normalized || original,
    matchedTranslation: false,
  };
}

/**
 * Exact catalog lookup only (no substring match). Used when splitting long
 * spoken phrases so "dal ghee" never collapses onto "Dal".
 * @param {string} text
 * @returns {FoodTranslationEntry|null}
 */
export function lookupFoodTranslationExact(text) {
  const key = normalizeTranslationKey(text);
  if (!key) return null;
  return getFoodTranslationReverseIndex().get(key) || null;
}

export default FOOD_TRANSLATION_CATALOG;
