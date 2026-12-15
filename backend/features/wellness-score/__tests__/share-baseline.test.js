/**
 * Unit tests for cross-device wellness score share baseline rules & validation.
 * Run: node --test backend/features/wellness-score/__tests__/share-baseline.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeShareEarned,
  formatShareBaselineState,
  computeNextShareBaseline,
} from '../domain/share-baseline.js';
import { validatePostShareBaseline } from '../validation/wellness-score.schema.js';

describe('wellness-score share-baseline domain', () => {
  it('normalizes valid non-negative earned totals and ignores invalid inputs', () => {
    assert.equal(normalizeShareEarned(405.4), 405);
    assert.equal(normalizeShareEarned('418'), 418);
    assert.equal(normalizeShareEarned(0), 0);
    assert.equal(normalizeShareEarned(null), null);
    assert.equal(normalizeShareEarned(''), null);
    assert.equal(normalizeShareEarned('abc'), null);
  });

  it('records first post with prev null and advances cleanly on subsequent changes', () => {
    const first = computeNextShareBaseline({ existingLast: null, existingPrev: null, earned: 405 });
    assert.deepEqual(first, { last: 405, prev: null, changed: true });

    const second = computeNextShareBaseline({ existingLast: first.last, existingPrev: first.prev, earned: 418 });
    assert.deepEqual(second, { last: 418, prev: 405, changed: true });

    const repeat = computeNextShareBaseline({ existingLast: second.last, existingPrev: second.prev, earned: 418 });
    assert.deepEqual(repeat, { last: 418, prev: 418, changed: true });

    const settled = computeNextShareBaseline({ existingLast: repeat.last, existingPrev: repeat.prev, earned: 418 });
    assert.deepEqual(settled, { last: 418, prev: 418, changed: false });
  });

  it('formats DB baseline state with timestamp', () => {
    const state = formatShareBaselineState({
      ymd: '2026-12-12',
      lastSharedEarned: 405,
      prevSharedEarned: 366,
      sharedAt: new Date('2026-12-12T06:00:00.000Z'),
    });
    assert.deepEqual(state, {
      ymd: '2026-12-12',
      last: 405,
      prev: 366,
      sharedAt: Date.parse('2026-12-12T06:00:00.000Z'),
    });
    assert.equal(
      formatShareBaselineState({ ymd: '2026-12-12', lastSharedEarned: null, prevSharedEarned: null }),
      null,
    );
  });
});

describe('validatePostShareBaseline', () => {
  it('accepts valid baseline payload', () => {
    assert.deepEqual(
      validatePostShareBaseline({ userId: 279, date: '2026-12-12', earned: 418.4 }),
      { userId: '279', date: '2026-12-12', earned: 418 },
    );
  });

  it('rejects missing/invalid userId, date, or earned', () => {
    assert.throws(() => validatePostShareBaseline({ earned: 418 }), /userId is required/i);
    assert.throws(() => validatePostShareBaseline({ userId: 'abc', earned: 418 }), /positive integer/i);
    assert.throws(() => validatePostShareBaseline({ userId: 279, date: '12-12-2026', earned: 418 }), /YYYY-MM-DD/i);
    assert.throws(() => validatePostShareBaseline({ userId: 279, earned: -5 }), /non-negative/i);
  });
});
