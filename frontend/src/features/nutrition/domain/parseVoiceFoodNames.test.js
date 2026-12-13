/**
 * parseVoiceFoodNames.test.js
 *
 * Run: npx react-scripts test --watchAll=false --testPathPattern=parseVoiceFoodNames
 */
import {
  parseVoiceFoodNames,
  parseVoiceFoodItems,
  parseVoiceFoodChunk,
} from './parseVoiceFoodNames';

describe('parseVoiceFoodNames', () => {
  test('splits multi-name utterance on commas and and', () => {
    expect(parseVoiceFoodNames('rice, egg and banana')).toEqual([
      'rice',
      'egg',
      'banana',
    ]);
  });

  test('trims punctuation and drops filler noise', () => {
    expect(parseVoiceFoodNames('um, add chicken, and also rice please.')).toEqual([
      'chicken',
      'rice',
    ]);
  });

  test('splits on newlines', () => {
    expect(parseVoiceFoodNames('dal\nroti\ncurd')).toEqual(['dal', 'roti', 'curd']);
  });

  test('dedupes case-insensitively and caps at max', () => {
    const names = parseVoiceFoodNames(
      'rice and Rice and egg and banana and apple and milk and oats and toast and juice and soup',
      { max: 8 },
    );
    expect(names).toHaveLength(8);
    expect(names[0]).toBe('rice');
    expect(names).not.toContain('Rice');
  });

  test('returns empty for blank / noise-only', () => {
    expect(parseVoiceFoodNames('')).toEqual([]);
    expect(parseVoiceFoodNames('um uh please')).toEqual([]);
  });

  test('strips leading I ate / I had phrases', () => {
    expect(parseVoiceFoodNames('I ate sambar and white rice')).toEqual([
      'sambar',
      'white rice',
    ]);
    expect(parseVoiceFoodNames('I had idli and coconut chutney')).toEqual([
      'idli',
      'coconut chutney',
    ]);
  });

  test('keeps multi-word dish names intact', () => {
    expect(parseVoiceFoodNames('Chicken 65 and white rice')).toEqual([
      'Chicken 65',
      'white rice',
    ]);
    expect(parseVoiceFoodNames('Chicken gravy and rice')).toEqual([
      'Chicken gravy',
      'rice',
    ]);
  });
});

describe('parseVoiceFoodItems', () => {
  test('extracts quantities for piece foods', () => {
    expect(parseVoiceFoodItems('Two idlis and one dosa')).toEqual([
      { name: 'idli', quantity: 2, measureHint: null },
      { name: 'dosa', quantity: 1, measureHint: null },
    ]);
  });

  test('extracts plate / cup measures', () => {
    expect(parseVoiceFoodChunk('One plate chicken biryani')).toEqual({
      name: 'chicken biryani',
      quantity: 1,
      measureHint: 'plate',
    });
    expect(parseVoiceFoodChunk('Two cups of rice')).toEqual({
      name: 'rice',
      quantity: 2,
      measureHint: 'cup',
    });
  });

  test('leaves quantity null when not spoken', () => {
    expect(parseVoiceFoodItems('Sambar and white rice')).toEqual([
      { name: 'Sambar', quantity: null, measureHint: null },
      { name: 'white rice', quantity: null, measureHint: null },
    ]);
  });

  test('keeps Tamil script food names and splits on மற்றும்', () => {
    expect(parseVoiceFoodNames('சாம்பார் மற்றும் வெள்ளை சாதம்')).toEqual([
      'சாம்பார்',
      'வெள்ளை சாதம்',
    ]);
  });

  test('parses Tanglish quantity words', () => {
    expect(parseVoiceFoodItems('rendu idli and onnu dosa')).toEqual([
      { name: 'idli', quantity: 2, measureHint: null },
      { name: 'dosa', quantity: 1, measureHint: null },
    ]);
  });

  test('splits Title-Case foods spoken without and', () => {
    expect(parseVoiceFoodNames('Tomato rice Soundbar Potato fry')).toEqual([
      'Tomato rice',
      'Sambar',
      'Potato fry',
    ]);
  });

  test('keeps beans poriyal as one food even when ASR says boreal', () => {
    expect(parseVoiceFoodNames('Beans Boreal')).toEqual(['Beans Poriyal']);
    expect(parseVoiceFoodNames('beans poriyal')).toEqual(['beans poriyal']);
  });

  test('parses continuous Indian meal phrase into separate foods', () => {
    expect(parseVoiceFoodNames('Plain rice, Kara kuzhambu, Beans poriyal.')).toEqual([
      'Plain rice',
      'Kara kuzhambu',
      'Beans poriyal',
    ]);
    expect(parseVoiceFoodNames('Plain rice Kara kulambu Beans Boreal')).toEqual([
      'Plain rice',
      'Kara kuzhambu',
      'Beans Poriyal',
    ]);
  });

  test('splits Kannada ಮತ್ತು conjunction', () => {
    expect(parseVoiceFoodNames('ಸಾಂಬಾರ್ ಮತ್ತು ಅನ್ನ')).toEqual([
      'ಸಾಂಬಾರ್',
      'ಅನ್ನ',
    ]);
  });
});

describe('pudina thuvaiyal spelling variants', () => {
  test('normalizes podina / tovil spellings', () => {
    expect(parseVoiceFoodNames('podina tovil')).toEqual(['pudina thuvaiyal']);
    expect(parseVoiceFoodNames('pudina thovial')).toEqual(['pudina thuvaiyal']);
  });
});
