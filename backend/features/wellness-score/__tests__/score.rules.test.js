/**
 * Unit tests for wellness score domain rules (36 individual parameters).
 * Run: node --test backend/features/wellness-score/__tests__/score.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEducationPost,
  calculateHalaPost,
  calculateWeightPost,
  calculateBreakfastPost,
  calculateWater,
  calculateCalories,
  calculateCarbohydrates,
  calculateFat,
  calculateProtein,
  calculateSodium,
  calculateGi,
  calculateVitaminE,
  calculateWeightImprovement,
  calculatePhysicalActivity,
  calculateWellnessScore,
  calculateGoodHabitPost,
  aggregateDailyFoodStats,
} from '../domain/score.rules.js';
import { computeNutritionTargets } from '../domain/nutrition-targets.js';
import { DEFAULT_PARAMETER_CONFIG } from '../domain/parameter-registry.js';

const EDU = { start: '05:00:00', end: '22:00:00' };
const WIN = { start: '05:00:00', end: '09:00:00' };
const BF = { start: '05:30:00', end: '08:30:00' };

describe('logging parameters', () => {
  it('education post — full points when on time', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{ CreatedAt: '2026-07-08T07:00:00', Topic: 'Session' }],
      window: EDU,
    });
    assert.equal(r.earnedPoints, 100);
    assert.equal(r.key, 'edu_post');
  });

  it('education post — driver Z on 07:33 wall stays inside 7:15–8:45', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{
        CreatedAt: '2026-10-28T07:33:00.000Z',
        Topic: 'Daily Education',
        Platform: 'Zoom',
      }],
      window: { start: '07:15:00', end: '08:45:00' },
    });
    assert.equal(r.earnedPoints, 100);
    assert.match(r.calculationReason, /allowed time/i);
  });

  it('education post — real afternoon wall time stays late', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{
        CreatedAt: '2026-10-28T13:03:00',
        Topic: 'Daily Education',
        Platform: 'Zoom',
      }],
      window: { start: '07:15:00', end: '08:45:00' },
    });
    assert.equal(r.earnedPoints, 0);
    assert.match(r.calculationReason, /Late/i);
  });

  it('education post — 0 when late', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{ CreatedAt: '2026-07-08T23:30:00', Topic: 'Session' }],
      window: EDU,
    });
    assert.equal(r.earnedPoints, 0);
    assert.match(r.calculationReason, /Late/i);
  });

  it('education post — ignores smartwatch rows in same table', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{
        CreatedAt: '2026-07-08T23:30:00',
        Topic: 'Calories Burned: 200 kcal',
        Platform: 'Apple Watch',
      }],
      window: EDU,
    });
    assert.equal(r.earnedPoints, 0);
    assert.match(r.calculationReason, /Not completed/i);
  });

  it('HALA post scores separately from Education Post', () => {
    const EDU_WIN = { start: '07:15:00', end: '08:45:00' };
    const HALA_WIN = { start: '05:15:00', end: '06:00:00' };
    const halaLog = {
      CreatedAt: '2026-07-08T05:40:00',
      Topic: 'HALA',
      Platform: 'Zoom',
    };

    const halaOnTime = calculateHalaPost({
      maxPoints: 100,
      educationLogs: [halaLog],
      window: HALA_WIN,
    });
    assert.equal(halaOnTime.key, 'hala_post');
    assert.equal(halaOnTime.earnedPoints, 100);

    const eduIgnoresHala = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [halaLog],
      window: EDU_WIN,
    });
    assert.equal(eduIgnoresHala.earnedPoints, 0);
    assert.match(eduIgnoresHala.calculationReason, /Not completed/i);

    const halaDuringEducation = calculateHalaPost({
      maxPoints: 100,
      educationLogs: [{
        CreatedAt: '2026-07-08T07:30:00',
        Topic: 'HALA',
        Platform: 'Zoom',
      }],
      window: HALA_WIN,
    });
    assert.equal(halaDuringEducation.earnedPoints, 0);
    assert.match(halaDuringEducation.calculationReason, /Late/i);

    const dailyDuringHala = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [{
        CreatedAt: '2026-07-08T05:40:00',
        Topic: 'Daily Education',
        Platform: 'Zoom',
      }],
      window: EDU_WIN,
    });
    assert.equal(dailyDuringHala.earnedPoints, 0);
  });

  it('education post — scores real education when mixed with smartwatch', () => {
    const r = calculateEducationPost({
      maxPoints: 100,
      educationLogs: [
        {
          CreatedAt: '2026-07-08T07:00:00',
          Topic: 'Calories Burned: 200 kcal',
          Platform: 'Fitbit',
        },
        {
          CreatedAt: '2026-07-08T08:00:00',
          Topic: 'Hydration basics',
          Platform: 'Zoom',
        },
      ],
      window: EDU,
    });
    assert.equal(r.earnedPoints, 100);
  });

  it('good habit post — full points any time today', () => {
    const r = calculateGoodHabitPost({
      maxPoints: 100,
      habitLogs: [{ CreatedAt: '2026-07-08T23:30:00' }],
    });
    assert.equal(r.key, 'good_habit_post');
    assert.equal(r.earnedPoints, 100);
    assert.match(r.calculationReason, /Done today/i);
  });

  it('good habit post — 0 when missing', () => {
    const r = calculateGoodHabitPost({ maxPoints: 100, habitLogs: [] });
    assert.equal(r.earnedPoints, 0);
    assert.match(r.calculationReason, /Not completed/i);
  });

  it('weight post — 0 when late', () => {
    const r = calculateWeightPost({
      maxPoints: 100,
      weightRecords: [{ CreatedAt: '2026-07-08T10:00:00', Weight: 70 }],
      window: WIN,
    });
    assert.equal(r.earnedPoints, 0);
  });

  it('weight post — 3:00–5:29 AM stays inside 3:00–6:30 and is not shifted by 5h30', () => {
    const window = { start: '03:00:00', end: '06:30:00' };
    for (const createdAt of ['2026-11-02T05:05:00.000Z', '2026-11-02T05:21:00.000Z', '2026-11-02T05:27:00.000Z', '2026-11-02T03:10:00.000Z']) {
      const r = calculateWeightPost({
        maxPoints: 100,
        weightRecords: [{ CreatedAt: createdAt, Weight: 70 }],
        window,
      });
      assert.equal(r.earnedPoints, 100, createdAt);
      assert.equal(r.calculationReason, 'Done within allowed time');
    }
  });

  it('breakfast post — full when logged in breakfast window', () => {
    const r = calculateBreakfastPost({
      maxPoints: 100,
      foodRecords: [{ CreatedAt: '2026-07-08T07:00:00', AnalysisData: { foods: [{ name: 'Oats' }] } }],
      window: BF,
    });
    assert.equal(r.earnedPoints, 100);
  });
});

describe('water quantity', () => {
  it('pro-rates below target', () => {
    const r = calculateWater({ maxPoints: 100, consumedMl: 2400, requiredMl: 3000 });
    assert.equal(r.earnedPoints, 80);
  });

  it('full points at or above target', () => {
    const r = calculateWater({ maxPoints: 100, consumedMl: 3100, requiredMl: 3000 });
    assert.equal(r.earnedPoints, 100);
  });
});

describe('nutrition parameters', () => {
  it('calories — proportional below limit (gain mode)', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 750, limit: 1500, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 50);
  });

  it('calories — full within limit (loss mode)', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 750, limit: 1500, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 100);
  });

  it('calories — full when no intake within limit (loss mode)', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 0, limit: 1500, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 100);
  });

  it('calories — 0 when no intake (gain mode)', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 0, limit: 1500, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 0);
  });

  it('calories — full at limit (gain mode)', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 1500, limit: 1500, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 100);
  });

  it('calories — 0 when above limit', () => {
    const r = calculateCalories({ maxPoints: 100, consumed: 1600, limit: 1500, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 0);
  });

  it('protein — proportional below target', () => {
    const r = calculateProtein({ maxPoints: 100, consumed: 80, target: 100 });
    assert.equal(r.earnedPoints, 80);
  });

  it('protein — status text uses whole grams', () => {
    const r = calculateProtein({ maxPoints: 50, consumed: 27.73, target: 113 });
    assert.equal(r.calculationReason, '28g / 113g');
    assert.equal(r.earnedPoints, 12);
  });

  it('vitamin E — rounds floating-point consumed values in status text', () => {
    const r = calculateVitaminE({
      maxPoints: 25,
      consumed: 2.3200000000000003,
      target: 15,
    });
    assert.equal(r.calculationReason, '2.3mg / 15mg');
  });

  it('carbohydrates — proportional below limit (gain mode)', () => {
    const r = calculateCarbohydrates({ maxPoints: 100, consumed: 100, limit: 200, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 50);
    assert.equal(r.scoringMode, 'limit');
  });

  it('carbohydrates — full within limit (loss mode)', () => {
    const r = calculateCarbohydrates({ maxPoints: 100, consumed: 100, limit: 200, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 100);
  });

  it('carbohydrates — 0 when above limit', () => {
    const r = calculateCarbohydrates({ maxPoints: 100, consumed: 250, limit: 200, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 0);
  });

  it('fat — full at limit (gain mode)', () => {
    const r = calculateFat({ maxPoints: 100, consumed: 52, limit: 52, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 100);
    assert.equal(r.scoringMode, 'limit');
  });

  it('fat — 0 when above limit', () => {
    const r = calculateFat({ maxPoints: 100, consumed: 60, limit: 52 });
    assert.equal(r.earnedPoints, 0);
  });

  it('sodium — proportional below limit (gain mode)', () => {
    const r = calculateSodium({ maxPoints: 100, consumed: 1150, limit: 2300, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 50);
  });

  it('gi — full for low GI (loss mode)', () => {
    const r = calculateGi({ maxPoints: 100, consumed: 45, limit: 55, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 100);
    assert.match(r.calculationReason, /Low\/medium GI/i);
  });

  it('gi — full for medium GI (loss mode)', () => {
    const r = calculateGi({ maxPoints: 100, consumed: 60, limit: 55, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 100);
  });

  it('gi — 0 for high GI (loss mode)', () => {
    const r = calculateGi({ maxPoints: 100, consumed: 70, limit: 55, goalMode: 'loss' });
    assert.equal(r.earnedPoints, 0);
    assert.match(r.calculationReason, /High GI/i);
  });

  it('gi — full when within limit (gain mode)', () => {
    const r = calculateGi({ maxPoints: 100, consumed: 45, limit: 55, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 100);
  });

  it('gi — 0 when above limit (gain mode)', () => {
    const r = calculateGi({ maxPoints: 100, consumed: 70, limit: 55, goalMode: 'gain' });
    assert.equal(r.earnedPoints, 0);
  });
});

describe('progress parameters', () => {
  it('weight improvement — gain mode progressed', () => {
    const r = calculateWeightImprovement({
      maxPoints: 100,
      currentWeight: 72,
      previousWeight: 70,
      goalMode: 'gain',
    });
    assert.equal(r.earnedPoints, 100);
    assert.equal(r.scoringMode, 'progress');
  });

  it('weight improvement — maintain mode always full points', () => {
    const flat = calculateWeightImprovement({
      maxPoints: 100,
      currentWeight: 65,
      previousWeight: 65,
      goalMode: 'maintain',
    });
    assert.equal(flat.earnedPoints, 100);
    assert.match(flat.calculationReason, /maintenance/i);

    const up = calculateWeightImprovement({
      maxPoints: 100,
      currentWeight: 66,
      previousWeight: 65,
      goalMode: 'maintain',
    });
    assert.equal(up.earnedPoints, 100);

    const noPrev = calculateWeightImprovement({
      maxPoints: 100,
      currentWeight: 65,
      previousWeight: null,
      goalMode: 'maintain',
    });
    assert.equal(noPrev.earnedPoints, 100);
  });

  it('weight improvement — 0 without previous weight', () => {
    const r = calculateWeightImprovement({
      maxPoints: 100,
      currentWeight: 72,
      previousWeight: null,
      goalMode: 'loss',
    });
    assert.equal(r.earnedPoints, 0);
    assert.equal(r.scoringMode, 'progress');
  });

  it('physical activity — proportional burn', () => {
    const r = calculatePhysicalActivity({ maxPoints: 100, exerciseCalories: 225, bmr: 1500 });
    assert.equal(r.earnedPoints, 50);
  });
});

describe('aggregateDailyFoodStats', () => {
  it('includes beverage-only meals in nutrient totals', () => {
    const stats = aggregateDailyFoodStats([
      {
        AnalysisData: { foods: [{ name: 'Filter Coffee with milk' }] },
        TotalProtein: 3,
        TotalCalories: 40,
      },
      {
        AnalysisData: { foods: [{ name: 'Herbalife Shake' }] },
        TotalProtein: 25,
        TotalCalories: 200,
      },
    ]);
    assert.equal(stats.totalProtein, 28);
    assert.equal(stats.totalCalories, 240);
  });
});

describe('calculateWellnessScore', () => {
  it('returns 36 individual parameter scores', () => {
    const nutritionTargets = computeNutritionTargets({ bmr: 1500, weightKg: 70 });
    const dailyStats = aggregateDailyFoodStats([
      {
        CreatedAt: '2026-07-08T07:00:00',
        AnalysisData: { foods: [{ name: 'Oats' }] },
        TotalCalories: 400,
        TotalProtein: 20,
        GlycemicIndex: 50,
      },
    ]);

    const r = calculateWellnessScore({
      parameterConfig: DEFAULT_PARAMETER_CONFIG,
      educationLogs: [{ CreatedAt: '2026-07-08T07:00:00', Topic: 'Edu' }],
      habitLogs: [{ CreatedAt: '2026-07-08T23:30:00' }],
      weightRecords: [{ CreatedAt: '2026-07-08T06:00:00', Weight: 69 }],
      foodRecords: [{
        CreatedAt: '2026-07-08T07:00:00',
        AnalysisData: { foods: [{ name: 'Oats' }] },
        TotalCalories: 400,
        TotalProtein: 20,
        GlycemicIndex: 50,
      }],
      waterConsumedMl: 3000,
      waterRequiredMl: 3000,
      timeWindows: {
        weight: WIN,
        breakfast: BF,
        lunch: { start: '12:00:00', end: '16:00:00' },
        dinner: { start: '17:30:00', end: '20:30:00' },
        education: EDU,
        hala: { start: '05:15:00', end: '06:00:00' },
      },
      dailyStats,
      nutritionTargets,
      currentWeight: 69,
      previousWeight: 70,
      goalMode: 'loss',
      exerciseCalories: 150,
      bmr: 1500,
    });

    assert.equal(r.parameters.length, 36);
    assert.ok(r.totalPossible > 0);
    assert.ok(r.percentage >= 0 && r.percentage <= 100);

    const keys = new Set(r.parameters.map((p) => p.key));
    assert.ok(keys.has('protein'));
    assert.ok(keys.has('vitamin_c'));
    assert.ok(keys.has('physical_activity'));
    assert.ok(keys.has('good_habit_post'));
    assert.ok(keys.has('hala_post'));
    assert.equal(r.parameters.find((p) => p.key === 'good_habit_post')?.earnedPoints, 100);
    assert.equal(keys.has('nutrition'), false);
    assert.equal(keys.has('foodDiary'), false);
  });

  it('sums only enabled parameters', () => {
    const disabled = DEFAULT_PARAMETER_CONFIG.map((p) =>
      p.key === 'calories' ? { ...p, enabled: false } : p,
    );
    const r = calculateWellnessScore({
      parameterConfig: disabled,
      educationLogs: [],
      weightRecords: [],
      foodRecords: [],
      waterConsumedMl: 0,
      waterRequiredMl: 2500,
      timeWindows: {
        weight: WIN,
        breakfast: BF,
        lunch: BF,
        dinner: BF,
        education: EDU,
        hala: { start: '05:15:00', end: '06:00:00' },
      },
      dailyStats: aggregateDailyFoodStats([]),
      nutritionTargets: computeNutritionTargets({ bmr: 1500, weightKg: 70 }),
      currentWeight: null,
      previousWeight: null,
      goalMode: 'loss',
      exerciseCalories: 0,
      bmr: 1500,
    });
    assert.equal(r.parameters.length, 35);
    assert.ok(!r.parameters.some((p) => p.key === 'calories'));
  });
});
