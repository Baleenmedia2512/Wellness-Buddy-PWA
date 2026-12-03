/**
 * backend/features/dry-salad/api/suggestions.handler.js
 * Usual dry-salad combo for the current (or requested) time slot.
 */
import { getUserTimezoneIana } from '../../user/domain/userTimezone.js';
import {
  IANA_IST,
  resolveFoodTimestamp,
  timeOfDayInTimezone,
} from '../../../shared/lib/datetime/index.js';
import { profileToSearchItem } from '../../nutrition-knowledge/domain/nutrition.rules.js';
import * as repo from '../data/dry-salad.repo.js';
import { CATALOG_LOOKUP_LIMIT } from '../dry-salad.service.js';
import {
  buildCatalogIndex,
  collectOftenItems,
  DEFAULT_COMBO_LOOKBACK,
  DEFAULT_OFTEN_LIMIT,
  DRY_SALAD_MEAL_KIND,
  extractDrySaladFoods,
  intakeSlotFromAnalysis,
  parseAnalysisData,
  pickUsualCombo,
  resolveServingsFromFood,
} from '../domain/comboSuggestions.rules.js';
import { slotFromTimeOfDay } from '../domain/timeSlots.rules.js';

const PROVIDER_ID = 'slot-combo-v1';

/**
 * Catalog-only: values always come from the dry_salad catalog row, never from
 * what an older diary entry happened to store.
 */
function toSearchItem(item, catalogByKey) {
  const row = catalogByKey.get(item.key);
  if (!row) return null;
  return {
    ...profileToSearchItem(row),
    source: 'dry-salad',
    servings: resolveServingsFromFood(item.food, row),
  };
}

/**
 * @param {{ userId: string, slot?: string|null, now?: Date }} input
 */
export async function getDrySaladSuggestions({ userId, slot: requestedSlot = null, now = new Date() } = {}) {
  // "Is it evening now?" → device-synced profile zone (after lookup/login).
  const timezoneIana = await getUserTimezoneIana(userId);
  const nowTimeOfDay = timeOfDayInTimezone(
    now instanceof Date ? now.toISOString() : String(now),
    timezoneIana,
  );
  const slot = requestedSlot || slotFromTimeOfDay(nowTimeOfDay);

  const [catalogRows, mealRows] = await Promise.all([
    repo.listApproved({ status: 'approved', limit: CATALOG_LOOKUP_LIMIT }),
    repo.listRecentUserMeals(userId, DEFAULT_COMBO_LOOKBACK),
  ]);

  const catalog = buildCatalogIndex(catalogRows || []);
  const intakes = [];
  for (const row of mealRows || []) {
    const foods = extractDrySaladFoods(row.AnalysisData, catalog.keys);
    if (foods.length === 0) continue;
    const storedSlot = intakeSlotFromAnalysis(row.AnalysisData);
    const tagged = parseAnalysisData(row.AnalysisData)?.mealKind === DRY_SALAD_MEAL_KIND;
    let mealSlot = storedSlot;
    if (!mealSlot) {
      try {
        // Tagged save without intakeSlot: same zone as "now" so a just-logged
        // evening meal still matches. Older untagged rows stay on IST hour.
        const zone = tagged ? timezoneIana : IANA_IST;
        mealSlot = slotFromTimeOfDay(
          resolveFoodTimestamp(row.CreatedAt, zone).timeOfDay,
        );
      } catch {
        continue;
      }
    }
    intakes.push({
      slot: mealSlot,
      foods,
    });
  }

  const inSlot = intakes.filter((intake) => intake.slot === slot);
  const usual = pickUsualCombo(inSlot);
  const exclude = new Set(usual.items.map((item) => item.key));
  const often = collectOftenItems(inSlot, exclude, DEFAULT_OFTEN_LIMIT);

  return {
    httpStatus: 200,
    body: {
      success: true,
      slot,
      selected: usual.items.map((item) => toSearchItem(item, catalog.byKey)).filter(Boolean),
      suggestions: often.map((item) => toSearchItem(item, catalog.byKey)).filter(Boolean),
      provider: PROVIDER_ID,
    },
  };
}
