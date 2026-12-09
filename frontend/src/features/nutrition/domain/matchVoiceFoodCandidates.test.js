/**
 * matchVoiceFoodCandidates.test.js
 *
 * Run: npx react-scripts test --watchAll=false --testPathPattern=matchVoiceFoodCandidates
 */
import {
  classifyVoiceFoodMatch,
  measureFromVoiceMatch,
  normalizeVoiceFoodKey,
} from './matchVoiceFoodCandidates';

const foods = [
  { name: 'Sambar', calories: 100 },
  { name: 'White Rice', calories: 200 },
  { name: 'Chicken 65', calories: 300 },
  { name: 'Chicken Gravy', calories: 250 },
  { name: 'Grilled Chicken', calories: 220 },
  { name: 'Idli', calories: 80 },
  { name: 'Coconut Chutney', calories: 60 },
];

describe('classifyVoiceFoodMatch', () => {
  test('matches exact names case-insensitively', () => {
    const result = classifyVoiceFoodMatch('sambar', foods);
    expect(result.status).toBe('matched');
    expect(result.item.name).toBe('Sambar');
  });

  test('matches different word order', () => {
    const result = classifyVoiceFoodMatch('rice white', foods);
    expect(result.status).toBe('matched');
    expect(result.item.name).toBe('White Rice');
  });

  test('keeps generic chicken ambiguous', () => {
    const result = classifyVoiceFoodMatch('chicken', foods);
    expect(result.status).toBe('ambiguous');
    expect(result.item).toBeNull();
    expect(result.candidates.map((c) => c.name)).toEqual(
      expect.arrayContaining(['Chicken 65', 'Chicken Gravy', 'Grilled Chicken']),
    );
  });

  test('matches specific chicken dish', () => {
    const result = classifyVoiceFoodMatch('Chicken 65', foods);
    expect(result.status).toBe('matched');
    expect(result.item.name).toBe('Chicken 65');
  });

  test('returns unmatched when nothing fits', () => {
    const result = classifyVoiceFoodMatch('pizza', foods);
    expect(result.status).toBe('unmatched');
    expect(result.candidates).toEqual([]);
  });
});

describe('measureFromVoiceMatch', () => {
  const helpers = {
    defaultMeasureForItem: () => ({ unit: 'g', quantity: 100 }),
    isPieceCountableFood: (item) => /idli|dosa/i.test(item.name),
    availableMeasureUnits: (item) => (/idli|dosa/i.test(item.name) ? ['pcs'] : ['g', 'ml']),
  };

  test('uses default when quantity not spoken', () => {
    expect(measureFromVoiceMatch({ name: 'Sambar' }, {}, helpers)).toEqual({
      unit: 'g',
      quantity: 100,
    });
  });

  test('uses pcs for counted piece foods', () => {
    expect(
      measureFromVoiceMatch({ name: 'Idli' }, { quantity: 2 }, helpers),
    ).toEqual({ unit: 'pcs', quantity: 2 });
  });
});

describe('normalizeVoiceFoodKey', () => {
  test('collapses spaces and casing', () => {
    expect(normalizeVoiceFoodKey('  White   Rice ')).toBe('white rice');
  });
});
