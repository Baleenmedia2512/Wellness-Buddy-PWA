/**
 * Target Nutrition (dry-salad) saves take nutrition from dry_salad_items_table only.
 * Pure domain; no I/O.
 *
 * - Foods whose name matches a catalog row get that row's nutrition x servings.
 * - Foods not in the catalog are left exactly as the client sent them.
 * - Catalog zeros stay zeros (no fallback to the master nutrition table).
 */
import { computeMealGlycemicIndex } from '../../food-corrections/mealGlycemicIndex.js';
import { NUTRITION_KEYS, pickNutrition } from '../../nutrition-knowledge/domain/nutrition.rules.js';
import {
  displayItemName,
  DRY_SALAD_MEAL_KIND,
  normalizeItemKey,
  parseAnalysisData,
  resolveServingsFromFood,
} from './comboSuggestions.rules.js';

const BASE_KEYS = Object.freeze(['calories', 'protein', 'carbs', 'fat', 'fiber']);

/**
 * Catalog nutrition (per reference serving) scaled by servings.
 * Same rounding as the app: 2 decimals, integer kcal, GI never scaled.
 * @param {object} catalogRow
 * @param {number} servings
 * @returns {Record<string, number>}
 */
export function scaleCatalogNutrition(catalogRow, servings) {
  const ratio = Number(servings) > 0 ? Number(servings) : 1;
  const base = pickNutrition(catalogRow?.nutrition);
  const out = {};
  for (const [key, value] of Object.entries(base)) {
    out[key] = key === 'glycemic_index'
      ? Math.round(value)
      : Math.round(value * ratio * 100) / 100;
  }
  if (out.calories != null) out.calories = Math.round(out.calories);
  for (const key of BASE_KEYS) {
    if (out[key] == null) out[key] = 0;
  }
  return out;
}

/**
 * @param {object[]} foods
 * @returns {Record<string, number>}
 */
function sumFoodNutrition(foods) {
  const total = {};
  for (const food of foods) {
    const n = pickNutrition(food?.nutrition && typeof food.nutrition === 'object' ? food.nutrition : food);
    for (const key of NUTRITION_KEYS) {
      if (key === 'glycemic_index' || n[key] == null) continue;
      total[key] = (total[key] || 0) + n[key];
    }
  }
  for (const key of Object.keys(total)) {
    total[key] = Math.round(total[key] * 100) / 100;
  }
  if (total.calories != null) total.calories = Math.round(total.calories);
  const gi = computeMealGlycemicIndex(foods);
  if (gi != null) total.glycemic_index = gi;
  return total;
}

/**
 * @param {object|string|null|undefined} analysis
 * @returns {boolean}
 */
export function isDrySaladAnalysis(analysis) {
  return parseAnalysisData(analysis)?.mealKind === DRY_SALAD_MEAL_KIND;
}

/**
 * Replace nutrition of catalog-matched foods with catalog values and re-sum total.
 * Returns the same object when nothing matched (no needless rewrite).
 *
 * @param {object} analysis parsed analysis (mealKind 'dry-salad')
 * @param {Map<string, object>} catalogByKey from buildCatalogIndex(...).byKey
 * @returns {object}
 */
export function applyCatalogNutrition(analysis, catalogByKey) {
  if (!analysis || typeof analysis !== 'object') return analysis;
  if (analysis.mealKind !== DRY_SALAD_MEAL_KIND) return analysis;
  if (!Array.isArray(analysis.foods) || analysis.foods.length === 0) return analysis;
  if (!(catalogByKey instanceof Map) || catalogByKey.size === 0) return analysis;

  let changed = false;
  const foods = analysis.foods.map((food) => {
    if (!food || typeof food !== 'object') return food;
    const key = normalizeItemKey(displayItemName(food.name || food.foodName));
    const row = key ? catalogByKey.get(key) : null;
    if (!row) return food;

    const explicit = Number(food.servings ?? food.servingCount);
    const servings = Number.isFinite(explicit) && explicit > 0
      ? explicit
      : resolveServingsFromFood(food, row);
    const nutrition = scaleCatalogNutrition(row, servings);
    const next = { ...food, servings, nutrition };
    for (const k of NUTRITION_KEYS) {
      if (!(k in food)) continue;
      if (nutrition[k] != null) next[k] = nutrition[k];
      else delete next[k];
    }
    changed = true;
    return next;
  });

  if (!changed) return analysis;
  return { ...analysis, foods, total: sumFoodNutrition(foods) };
}
