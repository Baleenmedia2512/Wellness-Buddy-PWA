/**
 * applyCatalogNutrition.rules.test.js
 * Run: node --test features/dry-salad/__tests__/applyCatalogNutrition.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalogIndex } from '../domain/comboSuggestions.rules.js';
import {
  applyCatalogNutrition,
  isDrySaladAnalysis,
  scaleCatalogNutrition,
} from '../domain/applyCatalogNutrition.rules.js';

const { byKey } = buildCatalogIndex([
  {
    canonical_name: 'Formula 1',
    normalized_name: 'formula 1',
    aliases: ['f1'],
    reference_weight_g: 26,
    nutrition: { calories: 100, protein: 10, carbs: 12, fat: 2, fiber: 3, glycemic_index: 30 },
  },
  {
    canonical_name: 'Herbal Zero',
    normalized_name: 'herbal zero',
    aliases: [],
    reference_weight_g: 5,
    nutrition: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, vitamin_c: 40 },
  },
]);

const stale = { calories: 999, protein: 99, carbs: 99, fat: 99, fiber: 99 };

function meal(foods, extra = {}) {
  return { mealKind: 'dry-salad', foods, total: { ...stale }, ...extra };
}

describe('applyCatalogNutrition.rules', () => {
  it('catalog item takes catalog nutrition x servings, ignoring client values', () => {
    const out = applyCatalogNutrition(
      meal([{ name: 'Formula 1', servings: 2, nutrition: { ...stale } }]),
      byKey,
    );
    assert.equal(out.foods[0].nutrition.calories, 200);
    assert.equal(out.foods[0].nutrition.protein, 20);
    assert.equal(out.foods[0].nutrition.glycemic_index, 30);
    assert.equal(out.foods[0].servings, 2);
    assert.equal(out.total.calories, 200);
    assert.equal(out.total.protein, 20);
  });

  it('alias and case/space differences still match the catalog', () => {
    const out = applyCatalogNutrition(
      meal([{ name: '  F1 ', nutrition: { ...stale } }]),
      byKey,
    );
    assert.equal(out.foods[0].nutrition.calories, 100);
  });

  it('catalog zeros stay zeros (no fallback to client/master values)', () => {
    const out = applyCatalogNutrition(
      meal([{ name: 'Herbal Zero', servings: 1, nutrition: { ...stale } }]),
      byKey,
    );
    assert.equal(out.foods[0].nutrition.calories, 0);
    assert.equal(out.foods[0].nutrition.protein, 0);
    assert.equal(out.foods[0].nutrition.vitamin_c, 40);
    assert.equal(out.total.calories, 0);
  });

  it('uncataloged item is kept exactly as the client sent it', () => {
    const custom = { name: 'Custom Herb Mix', nutrition: { calories: 55, protein: 1 } };
    const out = applyCatalogNutrition(
      meal([{ name: 'Formula 1', servings: 1, nutrition: { ...stale } }, custom]),
      byKey,
    );
    assert.deepEqual(out.foods[1], custom);
    assert.equal(out.total.calories, 155);
  });

  it('returns the same object when nothing is in the catalog', () => {
    const input = meal([{ name: 'Custom Herb Mix', nutrition: { calories: 55 } }]);
    assert.equal(applyCatalogNutrition(input, byKey), input);
  });

  it('non dry-salad meals are untouched (Manual Log keeps master values)', () => {
    const input = { foods: [{ name: 'Formula 1', nutrition: { ...stale } }], total: { ...stale } };
    assert.equal(applyCatalogNutrition(input, byKey), input);
    assert.equal(isDrySaladAnalysis(input), false);
    assert.equal(isDrySaladAnalysis(JSON.stringify({ mealKind: 'dry-salad' })), true);
  });

  it('missing servings falls back to weight ratio against the catalog reference', () => {
    const out = applyCatalogNutrition(
      meal([{ name: 'Formula 1', weight_g: 52, nutrition: { ...stale } }]),
      byKey,
    );
    assert.equal(out.foods[0].servings, 2);
    assert.equal(out.foods[0].nutrition.calories, 200);
  });

  it('scaleCatalogNutrition never scales glycemic index and rounds calories', () => {
    const n = scaleCatalogNutrition({ nutrition: { calories: 33, glycemic_index: 40 } }, 1.5);
    assert.equal(n.calories, 50);
    assert.equal(n.glycemic_index, 40);
    assert.equal(n.protein, 0);
  });
});
