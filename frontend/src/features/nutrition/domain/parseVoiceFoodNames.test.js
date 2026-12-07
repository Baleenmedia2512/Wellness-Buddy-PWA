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
});
