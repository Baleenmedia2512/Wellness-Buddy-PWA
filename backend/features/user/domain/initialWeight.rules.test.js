/**
 * Run: node --test backend/features/user/domain/initialWeight.rules.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveInitialWeightAtCommunityJoin } from './initialWeight.rules.js';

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
