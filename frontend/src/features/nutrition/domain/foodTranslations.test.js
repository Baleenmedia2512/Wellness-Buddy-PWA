/**
 * foodTranslations.test.js
 *
 * Run: npx react-scripts test --watchAll=false --testPathPattern=foodTranslations
 */
import {
  getLocalizedFoodName,
  lookupFoodTranslationEntry,
  resolveToCanonicalFoodName,
} from './foodTranslations';

describe('foodTranslations', () => {
  test('maps Tamil / Kannada / Hindi sambar to English canonical', () => {
    expect(resolveToCanonicalFoodName('சாம்பார்')).toMatchObject({
      foodId: 'sambar',
      canonicalName: 'Sambar',
      searchQuery: 'Sambar',
      matchedTranslation: true,
    });
    expect(resolveToCanonicalFoodName('ಸಾಂಬಾರ್').canonicalName).toBe('Sambar');
    expect(resolveToCanonicalFoodName('सांभर').canonicalName).toBe('Sambar');
  });

  test('maps rice variants without creating separate foods', () => {
    expect(resolveToCanonicalFoodName('ಅನ್ನ').canonicalName).toBe('Rice');
    expect(resolveToCanonicalFoodName('ചോറ്').canonicalName).toBe('Rice');
    expect(resolveToCanonicalFoodName('चावल').canonicalName).toBe('Rice');
  });

  test('returns localized display name for selected language', () => {
    expect(getLocalizedFoodName('Sambar', 'kn')).toBe('ಸಾಂಬಾರ್');
    expect(getLocalizedFoodName('White Rice', 'ta')).toBe('வெள்ளை சாதம்');
    expect(getLocalizedFoodName('Idli', 'hi')).toBe('इडली');
    expect(getLocalizedFoodName('Sambar', 'saz')).toBe('சாம்பார்');
    expect(getLocalizedFoodName('Rice', 'saz')).toBe('அன்னம்');
  });

  test('unknown food falls back to original text', () => {
    const result = resolveToCanonicalFoodName('Mystery Stew');
    expect(result.matchedTranslation).toBe(false);
    expect(result.searchQuery).toBe('Mystery Stew');
    expect(lookupFoodTranslationEntry('Mystery Stew')).toBeNull();
  });

  test('maps beans boreal ASR typo to Beans Poriyal', () => {
    expect(resolveToCanonicalFoodName('Beans Boreal')).toMatchObject({
      foodId: 'beans-poriyal',
      canonicalName: 'Beans Poriyal',
      matchedTranslation: true,
    });
    expect(resolveToCanonicalFoodName('beans poriyal').canonicalName).toBe('Beans Poriyal');
  });

  test('maps plain rice and kara kuzhambu variants to English canonical', () => {
    expect(resolveToCanonicalFoodName('plain rice')).toMatchObject({
      foodId: 'plain-rice',
      canonicalName: 'Plain Rice',
      matchedTranslation: true,
    });
    expect(resolveToCanonicalFoodName('kara kulambu')).toMatchObject({
      foodId: 'kara-kuzhambu',
      canonicalName: 'Kara Kuzhambu',
      matchedTranslation: true,
    });
    expect(resolveToCanonicalFoodName('கார குழம்பு').canonicalName).toBe('Kara Kuzhambu');
  });
});
