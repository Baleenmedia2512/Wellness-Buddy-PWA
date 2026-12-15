/**
 * Run: node --test backend/features/user/domain/initialWeight.rules.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  initialWeightsDiffer,
  isInitialWeightLocked,
  parseInitialWeightKg,
  resolveEffectiveInitialWeight,
  resolveInitialWeightAtCommunityJoin,
  validateInitialWeightKg,
} from './initialWeight.rules.js';

describe('initial weight parse / lock / validate', () => {
  it('parses positive finite kg and rejects junk', () => {
    assert.equal(parseInitialWeightKg('72.5'), 72.5);
    assert.equal(parseInitialWeightKg(80), 80);
    assert.equal(parseInitialWeightKg(''), null);
    assert.equal(parseInitialWeightKg(0), null);
    assert.equal(parseInitialWeightKg('abc'), null);
  });

  it('locks only meaningful weights in range', () => {
    assert.equal(isInitialWeightLocked(80), true);
    assert.equal(isInitialWeightLocked('20'), true);
    assert.equal(isInitialWeightLocked(null), false);
    assert.equal(isInitialWeightLocked(19.9), false);
    assert.equal(isInitialWeightLocked(301), false);
  });

  it('treats near-equal weights as unchanged', () => {
    assert.equal(initialWeightsDiffer(80, 80.005), false);
    assert.equal(initialWeightsDiffer(80, 81), true);
    assert.equal(initialWeightsDiffer(null, 80), true);
  });

  it('validates 20–300 kg', () => {
    assert.equal(validateInitialWeightKg(72.5).valid, true);
    assert.equal(validateInitialWeightKg(72.5).value, 72.5);
    assert.equal(validateInitialWeightKg(19).valid, false);
    assert.equal(validateInitialWeightKg('').valid, false);
  });

  it('prefers coach override over computed join weight', () => {
    assert.deepEqual(
      resolveEffectiveInitialWeight({
        overrideKg: 75,
        computedKg: 90,
        computedDate: '2025-11-20',
      }),
      { weightKg: 75, date: '2025-11-20', source: 'override' },
    );
    assert.deepEqual(
      resolveEffectiveInitialWeight({
        overrideKg: null,
        computedKg: 90,
        computedDate: '2025-11-20',
      }),
      { weightKg: 90, date: '2025-11-20', source: 'computed' },
    );
    assert.deepEqual(
      resolveEffectiveInitialWeight({}),
      { weightKg: null, date: null, source: null },
    );
  });
});

describe('initial weight at community join', () => {
  it('uses the earliest weight logged on the join day and the join date', () => {
    const result = resolveInitialWeightAtCommunityJoin('2025-11-20', [
      { Weight: 90, CreatedAt: '2025-11-01 08:00:00' },
      { Weight: 87.3, CreatedAt: '2025-11-20 09:15:00' },
      { Weight: 86.1, CreatedAt: '2025-11-20 18:40:00' },
      { Weight: 72.7, CreatedAt: '2025-12-02 10:00:00' },
    ]);
    assert.deepEqual(result, { weightKg: 87.3, date: '2025-11-20', matchedOn: 'day' });
  });

  it('uses the latest weight from before the join day when that day has no log', () => {
    const result = resolveInitialWeightAtCommunityJoin('2025-11-20', [
      { Weight: 91, CreatedAt: '2025-10-01 08:00:00' },
      { Weight: 88.4, CreatedAt: '2025-11-18 08:00:00' },
      { Weight: 72.7, CreatedAt: '2025-12-02 10:00:00' },
    ]);
    assert.deepEqual(result, { weightKg: 88.4, date: '2025-11-20', matchedOn: 'before' });
  });

  it('uses the earliest weight after the join day when none exist yet', () => {
    const result = resolveInitialWeightAtCommunityJoin('2025-11-20', [
      { Weight: 87.3, CreatedAt: '2025-12-02 10:00:00' },
      { Weight: 72.7, CreatedAt: '2026-01-04 10:00:00' },
    ]);
    assert.deepEqual(result, { weightKg: 87.3, date: '2025-11-20', matchedOn: 'after' });
  });

  it('ignores a missing join date and unusable weights', () => {
    assert.equal(resolveInitialWeightAtCommunityJoin('', [
      { Weight: 80, CreatedAt: '2025-12-02 10:00:00' },
    ]), null);
    assert.equal(resolveInitialWeightAtCommunityJoin('2025-11-20', [
      { Weight: 0, CreatedAt: '2025-11-20 10:00:00' },
      { Weight: null, CreatedAt: '2025-11-20 11:00:00' },
    ]), null);
  });
});
