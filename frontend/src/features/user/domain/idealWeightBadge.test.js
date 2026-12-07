/**
 * Run: node --test frontend/src/features/user/domain/idealWeightBadge.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIdealWeightBadgeState,
  computeIdealWeightRange,
  daysBetweenUtcDates,
  formatDaysRemainingLabel,
  isIdealWeightProfile,
  parseBadgeStartDate,
  FALLBACK_KG_PER_DAY,
} from './idealWeightBadge.js';

describe('computeIdealWeightRange', () => {
  it('returns BMI 19–23 band', () => {
    const range = computeIdealWeightRange(170);
    assert.ok(range);
    assert.equal(range.idealMin, 54.91);
    assert.equal(range.idealMax, 66.47);
  });

  it('rejects invalid height', () => {
    assert.equal(computeIdealWeightRange(null), null);
    assert.equal(computeIdealWeightRange(40), null);
  });
});

describe('parseBadgeStartDate / daysBetweenUtcDates', () => {
  it('parses ISO and dd/mm/yyyy', () => {
    const iso = parseBadgeStartDate('2025-11-20T10:00:00.000Z');
    const dmy = parseBadgeStartDate('20/11/2025');
    assert.equal(iso.toISOString().slice(0, 10), '2025-11-20');
    assert.equal(dmy.toISOString().slice(0, 10), '2025-11-20');
  });

  it('counts whole days', () => {
    const start = parseBadgeStartDate('2025-11-01');
    const explicit = new Date(Date.UTC(2025, 11, 16)); // 2025-12-16
    assert.equal(daysBetweenUtcDates(start, explicit), 45);
  });
});

describe('isIdealWeightProfile', () => {
  it('treats maintain as ideal', () => {
    assert.equal(isIdealWeightProfile({ weightGoalMode: 'maintain' }), true);
  });

  it('detects in-band weight', () => {
    assert.equal(isIdealWeightProfile({ height: 170, latestWeight: 60 }), true);
    assert.equal(isIdealWeightProfile({ height: 170, latestWeight: 80 }), false);
  });
});

describe('formatDaysRemainingLabel', () => {
  it('formats ceil days with d+', () => {
    assert.equal(formatDaysRemainingLabel(45), '45d+');
    assert.equal(formatDaysRemainingLabel(44.1), '45d+');
    assert.equal(formatDaysRemainingLabel(0.2), '1d+');
  });
});

describe('buildIdealWeightBadgeState', () => {
  const now = new Date(Date.UTC(2025, 11, 16)); // 2025-12-16

  it('shows tick when at ideal weight', () => {
    const state = buildIdealWeightBadgeState({
      heightCm: 170,
      currentWeightKg: 60,
      initialWeightKg: 75,
      startDate: '01/11/2025',
      now,
    });
    assert.equal(state.status, 'reached');
    assert.equal(state.showBadge, true);
    assert.equal(state.showTick, true);
    assert.equal(state.daysLabel, null);
  });

  it('estimates days from personal pace since join', () => {
    // 170 cm → idealMax 66.47; start 80 → current 75 over 45 days → 5 kg / 45 d
    // remaining 75 - 66.47 = 8.5 → ceil(8.5 / (5/45)) = ceil(76.5) = 77
    const state = buildIdealWeightBadgeState({
      heightCm: 170,
      currentWeightKg: 75,
      initialWeightKg: 80,
      startDate: '01/11/2025',
      now,
    });
    assert.equal(state.status, 'above');
    assert.equal(state.showBadge, true);
    assert.equal(state.showTick, false);
    assert.equal(state.remainingKg, 8.5);
    assert.equal(state.daysLabel, '77d+');
  });

  it('falls back to 0.5 kg/week when no progress yet', () => {
    const remaining = 8.5;
    const expected = Math.ceil(remaining / FALLBACK_KG_PER_DAY);
    const state = buildIdealWeightBadgeState({
      heightCm: 170,
      currentWeightKg: 75,
      initialWeightKg: 75,
      startDate: '01/11/2025',
      now,
    });
    assert.equal(state.showTick, false);
    assert.equal(state.estimatedDays, expected);
    assert.equal(state.daysLabel, `${expected}d+`);
  });

  it('hides badge without height/weight', () => {
    const state = buildIdealWeightBadgeState({ currentWeightKg: 75 });
    assert.equal(state.showBadge, false);
  });
});
