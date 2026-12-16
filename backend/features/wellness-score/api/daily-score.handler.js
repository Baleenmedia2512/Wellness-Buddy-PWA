import { getTimeWindows } from '../../../utils/disciplineCalculationsQuery.js';
import { computeDailyIntake } from '../../water/domain/intake.rules.js';
import * as waterRepo from '../../water/data/water.repo.js';
import { fetchMealsForDate } from '../../food-corrections/food-corrections.repository.js';
import { getUserWeightGoal } from '../../weight-progress-tips/data/weight-progress.repo.js';
import * as activityRepo from '../../activity/activity.repository.js';
import { resolveDailyExerciseCalories } from '../../activity/domain/watch-calories.helpers.js';
import { deriveWeightGoalMode } from '../../../utils/weightValidation.js';
import { normalizeParameterConfig, DEFAULT_PARAMETER_CONFIG } from '../domain/parameter-registry.js';
import { resolveCalorieTargetFromProfile } from '../../../utils/tdeeCalculations.js';
import { resolveBmrForDisplay } from '../../../utils/bmrCalculations.js';
import { computeNutritionTargets } from '../domain/nutrition-targets.js';
import {
  aggregateDailyFoodStats,
  calculateWellnessScore,
} from '../domain/score.rules.js';
import { enumerateScoreDates } from '../domain/date-range.js';
import * as repo from '../data/wellness-score.repo.js';
import { getUserTimezoneIana } from '../../user/domain/userTimezone.js';
import { findLatestLinkedBodyMetricsCard } from '../../body-parameters-card/data/card.repo.js';
import { findLatestBodyFat } from '../../weight/weight.repository.js';
import { listHabitsForDate } from '../../good-habits/data/good-habits.repo.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import {
  resolveRequestedDateYmd,
  assertNotFutureDateYmd,
  todayInTimezone,
} from '../../../shared/lib/datetime/index.js';
function mapStoredDailyScoreRow(row, userId) {
  return {
    date: row.score_date,
    userId: String(userId),
    totalEarned: row.total_earned,
    totalPossible: row.total_possible,
    percentage: row.percentage,
    goalMode: row.goal_mode || 'loss',
    parameters: Array.isArray(row.parameters) ? row.parameters : [],
    computedAt: row.computed_at,
    fromStorage: true,
  };
}

/**
 * Resolve BMR for Physical Activity scoring.
 * Prefer team_table.Bmr; fall back to Katch-McArdle from weight + body fat
 * (latest weight row, historical body fat, or linked body-parameters card).
 */
function pickBmr({ userGoal, latestWeightRow, historicalBodyFat, bodyMetricsCard }) {
  const resolved = resolveBmrForDisplay({
    storedBmr: userGoal?.Bmr ?? latestWeightRow?.Bmr,
    weightKg: latestWeightRow?.Weight,
    bodyFatPercent: latestWeightRow?.BodyFat ?? historicalBodyFat ?? userGoal?.BodyFat,
    cardWeightKg: bodyMetricsCard?.weight_kg,
    cardFatPercent: bodyMetricsCard?.fat_percent,
    cardBmr: bodyMetricsCard?.bmr,
  });
  return resolved != null ? resolved : 0;
}

function parseWeightKg(row) {
  const w = parseFloat(row?.Weight);
  return Number.isFinite(w) && w > 0 ? w : null;
}

function pickCurrentWeight(weightRecords, latestWeightRow) {
  if (weightRecords?.length) {
    const sorted = [...weightRecords].sort((a, b) => String(b.CreatedAt).localeCompare(String(a.CreatedAt)));
    const w = parseWeightKg(sorted[0]);
    if (w != null) return w;
  }
  return parseWeightKg(latestWeightRow);
}

function buildScorePayload({ userId, date, goalMode, scores }) {
  return {
    date,
    userId,
    totalEarned: scores.totalEarned,
    totalPossible: scores.totalPossible,
    percentage: scores.percentage,
    goalMode: goalMode || 'loss',
    parameters: scores.parameters,
  };
}

async function persistDailyScore(userId, payload) {
  try {
    await repo.upsertDailyScore({
      userId,
      scoreDate: payload.date,
      totalEarned: payload.totalEarned,
      totalPossible: payload.totalPossible,
      percentage: payload.percentage,
      goalMode: payload.goalMode,
      parameters: payload.parameters,
    });
  } catch {
    /* non-fatal — score still returned to client */
  }
}

function applyGoodHabitFlag(parameterConfig) {
  if (isEnabled('ff.good-habit')) return parameterConfig;
  return parameterConfig.filter((p) => p.key !== 'good_habit_post');
}

/**
 * Compute wellness score for one IST business date and persist snapshot.
 */
export async function computeDailyScoreForDate({ userId, date, timezoneIana }) {
  const tz = timezoneIana || await getUserTimezoneIana(userId);
  const includeGoodHabit = isEnabled('ff.good-habit');
  const [
    configRow,
    userGoal,
    timeWindowsRaw,
    educationLogs,
    weightRecords,
    previousWeightRow,
    foodRecords,
    latestWeightRow,
    waterFoodRows,
    stepRows,
    watchRows,
    bodyMetricsCard,
    habitLogs,
  ] = await Promise.all([
    repo.getLatestConfigOrThrow(),
    getUserWeightGoal(userId),
    getTimeWindows(),
    repo.getEducationLogsForDate(userId, date, tz),
    repo.getWeightRecordsForDate(userId, date, tz),
    repo.getPreviousWeightBeforeDate(userId, date, tz),
    fetchMealsForDate(userId, date, tz),
    waterRepo.getLatestWeight(userId),
    waterRepo.getFoodRowsForDate(userId, date, tz),
    activityRepo.fetchDailyRows(userId, date, date, null, tz),
    activityRepo.fetchWatchCalorieRows(userId, date, tz),
    findLatestLinkedBodyMetricsCard(userId),
    includeGoodHabit ? listHabitsForDate(userId, date, tz) : Promise.resolve([]),
  ]);

  const parameterConfig = applyGoodHabitFlag(
    normalizeParameterConfig(configRow?.parameters ?? DEFAULT_PARAMETER_CONFIG),
  );
  const timeWindows = {
    weight: timeWindowsRaw?.weight,
    breakfast: timeWindowsRaw?.breakfast,
    lunch: timeWindowsRaw?.lunch,
    dinner: timeWindowsRaw?.dinner,
    education: timeWindowsRaw?.education,
    hala: timeWindowsRaw?.hala,
  };

  const latestWeightKg = parseWeightKg(latestWeightRow);
  const waterIntake = computeDailyIntake({
    userId,
    date,
    latestWeightKg: latestWeightRow?.Weight ?? null,
    foodRows: waterFoodRows,
  });

  // Historical body-fat lookup only when no stored BMR and no composition on
  // the latest weight row or linked BPC — mirrors weight.service resolveEffectiveBodyFat.
  let historicalBodyFat = null;
  const storedBmr = parseFloat(userGoal?.Bmr);
  const needsBodyFatFallback =
    !(Number.isFinite(storedBmr) && storedBmr > 0)
    && latestWeightRow?.BodyFat == null
    && userGoal?.BodyFat == null
    && bodyMetricsCard?.fat_percent == null
    && bodyMetricsCard?.bmr == null;
  if (needsBodyFatFallback) {
    historicalBodyFat = await findLatestBodyFat(userId);
  }

  const bmr = pickBmr({
    userGoal,
    latestWeightRow,
    historicalBodyFat,
    bodyMetricsCard,
  });
  const calorieTarget = resolveCalorieTargetFromProfile({
    bmr,
    physicalActivityLevel: userGoal?.PhysicalActivityLevel,
  }) || bmr;
  const weightKg = latestWeightKg;
  const gender = userGoal?.Gender || bodyMetricsCard?.gender || null;
  const dailyStats = aggregateDailyFoodStats(foodRecords);
  const nutritionTargets = computeNutritionTargets({ bmr: calorieTarget, weightKg, gender });
  const exerciseCalories = resolveDailyExerciseCalories(stepRows, watchRows);
  const currentWeight = pickCurrentWeight(weightRecords, latestWeightRow);
  const previousWeight = previousWeightRow ? parseFloat(previousWeightRow.Weight) : null;
  const resolvedGoalMode = deriveWeightGoalMode({
    heightCm: userGoal?.Height,
    currentWeightKg: currentWeight,
  }) || userGoal?.WeightGoalMode || 'loss';

  const scores = calculateWellnessScore({
    parameterConfig,
    educationLogs,
    habitLogs,
    weightRecords,
    foodRecords,
    waterConsumedMl: waterIntake?.totalMl ?? 0,
    waterRequiredMl: waterIntake?.requiredMl ?? 0,
    timeWindows,
    dailyStats,
    nutritionTargets,
    currentWeight,
    previousWeight,
    goalMode: resolvedGoalMode,
    exerciseCalories,
    bmr,
    timezoneIana: tz,
  });

  const payload = buildScorePayload({ userId, date, goalMode: resolvedGoalMode, scores });
  await persistDailyScore(userId, payload);
  return payload;
}

/**
 * GET /api/wellness-score/daily
 */
export async function getDailyScore({ userId, date }) {
  const timezoneIana = await getUserTimezoneIana(userId);
  const resolvedDate = resolveRequestedDateYmd(date, timezoneIana);
  assertNotFutureDateYmd(resolvedDate, timezoneIana);
  const data = await computeDailyScoreForDate({ userId, date: resolvedDate, timezoneIana });
  const shareBaseline = await repo.getDailyShareBaseline(userId, resolvedDate).catch(() => null);
  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        ...data,
        shareBaseline: shareBaseline ?? null,
      },
    },
  };
}

/**
 * POST /api/wellness-score/share-baseline
 */
export async function recordShareBaseline({ userId, date, earned }) {
  const timezoneIana = await getUserTimezoneIana(userId);
  const resolvedDate = resolveRequestedDateYmd(date, timezoneIana);
  assertNotFutureDateYmd(resolvedDate, timezoneIana);
  const shareBaseline = await repo.recordDailyShareBaseline({
    userId,
    scoreDate: resolvedDate,
    earned,
  }).catch(() => null);
  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        shareBaseline: shareBaseline ?? null,
      },
    },
  };
}

/**
 * GET /api/wellness-score/history
 */
export async function getScoreHistory({ userId, startDate, endDate }) {
  const timezoneIana = await getUserTimezoneIana(userId);
  const dates = enumerateScoreDates(startDate, endDate);
  const today = todayInTimezone(timezoneIana);  const storedRows = await repo.getStoredScoresInRange(userId, startDate, endDate);
  const storedByDate = new Map(storedRows.map((row) => [row.score_date, row]));

  const days = await Promise.all(
    dates.map(async (date) => {
      const stored = storedByDate.get(date);
      if (stored && date < today) {
        return mapStoredDailyScoreRow(stored, userId);
      }
      return computeDailyScoreForDate({ userId, date, timezoneIana });    }),
  );

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        startDate,
        endDate,
        days,
      },
    },
  };
}
