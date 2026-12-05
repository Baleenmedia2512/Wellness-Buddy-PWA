/**
 * backend/features/dry-salad/dry-salad.service.js
 * Public entry for other features (background-analysis save).
 */
import logger from '../../shared/lib/logger.js';
import * as repo from './data/dry-salad.repo.js';
import { buildCatalogIndex, parseAnalysisData } from './domain/comboSuggestions.rules.js';
import {
  applyCatalogNutrition,
  isDrySaladAnalysis,
} from './domain/applyCatalogNutrition.rules.js';

/** Upper bound for the catalog read used when saving a meal. */
export const CATALOG_LOOKUP_LIMIT = 1000;

/**
 * For Target Nutrition meals, take nutrition from dry_salad_items_table (DB row wins
 * over brand seeds). Non-dry-salad input is returned untouched with no DB read.
 * On catalog lookup failure the client payload is kept and the error is logged.
 *
 * @param {object|string|null|undefined} analysisResult
 * @returns {Promise<object|string|null|undefined>} same shape (string/object) as input
 */
export async function applyDrySaladCatalog(analysisResult) {
  if (!isDrySaladAnalysis(analysisResult)) return analysisResult;
  try {
    const parsed = parseAnalysisData(analysisResult);
    const rows = await repo.listApproved({ status: 'approved', limit: CATALOG_LOOKUP_LIMIT });
    const { byKey } = buildCatalogIndex(rows || []);
    const next = applyCatalogNutrition(parsed, byKey);
    if (next === parsed) return analysisResult;
    return typeof analysisResult === 'string' ? JSON.stringify(next) : next;
  } catch (err) {
    logger.warn('[dry-salad.service] applyDrySaladCatalog failed; keeping client nutrition', {
      err: err?.message,
    });
    return analysisResult;
  }
}
