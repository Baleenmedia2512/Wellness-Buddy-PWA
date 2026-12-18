/**
 * foodSuggestionRank.test.js
 */
import {
  filterSuggestionsAgainstSelected,
  filterRegularFoodSearchItems,
  hasUsableSearchNutrition,
  isHerbalifeProductSuggestionName,
  suggestionSectionTitle,
  drySaladUsualComboTitle,
  drySaladOftenTitle,
} from './foodSuggestionRank';

describe('foodSuggestionRank', () => {
  test('filters out already selected names case-insensitively', () => {
    const out = filterSuggestionsAgainstSelected(
      [{ name: 'Chutney' }, { name: 'Omelette' }, { name: 'Dosa' }],
      [{ name: 'dosa' }],
    );
    expect(out.map((x) => x.name)).toEqual(['Chutney', 'Omelette']);
  });

  test('isHerbalifeProductSuggestionName hides water and non-meal products from regular food', () => {
    expect(isHerbalifeProductSuggestionName('*Herbalifeline (Cardiovascular Health)')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Herbal Multivitamin Tablet')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Afresh')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Fish Oil')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Plain Water')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Vritilife Triphala (Digestive Health)')).toBe(true);
    expect(isHerbalifeProductSuggestionName('*Vritilife Brain Health')).toBe(true);
    expect(isHerbalifeProductSuggestionName('HN - Skin Booster - Orange')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Joint Support (Bone & Joint Health)')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Dinoshake - Chocolicious')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Herbal Tea Concentrate')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Liftoff Energy')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Lift Off')).toBe(true);
    expect(isHerbalifeProductSuggestionName('*H24 Hydrate')).toBe(true);
    expect(isHerbalifeProductSuggestionName('H24 Hydrate')).toBe(true);
    expect(isHerbalifeProductSuggestionName('Dosa')).toBe(false);
    expect(isHerbalifeProductSuggestionName('Watermelon')).toBe(false);
    expect(isHerbalifeProductSuggestionName('Parotta')).toBe(false);
  });

  test('filterRegularFoodSearchItems removes water and supplements from Latest list', () => {
    const filtered = filterRegularFoodSearchItems([
      { name: '*Herbalifeline (Cardiovascular Health)', calories: 10 },
      { name: 'Herbal Multivitamin Tablet', calories: 5 },
      { name: 'Plain Water', calories: 0 },
      { name: 'Vritilife Triphala (Digestive Health)', calories: 5 },
      { name: 'HN - Skin Booster', calories: 5 },
      { name: 'Joint Support (Bone & Joint Health)', calories: 5 },
      { name: 'Dinoshake - Chocolicious', calories: 120 },
      { name: 'Mutton Biryani (Hyderabadi)', calories: 450 },
      { name: 'Dosa', calories: 133 },
    ]);
    expect(filtered.map((x) => x.name)).toEqual([
      'Mutton Biryani (Hyderabadi)',
      'Dosa',
    ]);
  });

  test('hasUsableSearchNutrition requires positive calories', () => {
    expect(hasUsableSearchNutrition({ calories: 100 })).toBe(true);
    expect(hasUsableSearchNutrition({ nutrition: { calories: 50 } })).toBe(true);
    expect(hasUsableSearchNutrition({ calories: 0 })).toBe(false);
    expect(hasUsableSearchNutrition({ name: 'Egg boil' })).toBe(false);
  });

  test('filterRegularFoodSearchItems hides zero or missing calories', () => {
    const filtered = filterRegularFoodSearchItems([
      { name: 'Egg boil' },
      { name: 'Boiled egg', calories: 0 },
      { name: 'Omelette', calories: 154 },
      { name: 'Idli', nutrition: { calories: 58 } },
    ]);
    expect(filtered.map((x) => x.name)).toEqual(['Omelette', 'Idli']);
  });

  test('section titles', () => {
    expect(suggestionSectionTitle(false)).toBe('Latest');
    expect(suggestionSectionTitle(true)).toBe('Often added with');
  });

  test('dry salad slot titles', () => {
    expect(drySaladUsualComboTitle('morning')).toBe('Your usual morning combo');
    expect(drySaladUsualComboTitle('afternoon')).toBe('Your usual afternoon combo');
    expect(drySaladUsualComboTitle(null)).toBe('Your usual combo');
    expect(drySaladOftenTitle('evening')).toBe('Often at this evening');
    expect(drySaladOftenTitle(null)).toBe('Often at this time');
  });
});
