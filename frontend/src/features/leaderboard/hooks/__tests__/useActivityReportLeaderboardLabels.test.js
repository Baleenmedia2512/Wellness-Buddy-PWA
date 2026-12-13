/**
 * Run: node --test frontend/src/features/leaderboard/hooks/__tests__/useActivityReportLeaderboardLabels.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canUseLeaderboardLabelFilter } from '../useActivityReportLeaderboardLabels.js';

describe('canUseLeaderboardLabelFilter', () => {
  it('follows activity-report-labels flag (default on)', () => {
    assert.equal(canUseLeaderboardLabelFilter('coach'), true);
    assert.equal(canUseLeaderboardLabelFilter('user'), true);
    assert.equal(canUseLeaderboardLabelFilter(null), true);
  });
});
