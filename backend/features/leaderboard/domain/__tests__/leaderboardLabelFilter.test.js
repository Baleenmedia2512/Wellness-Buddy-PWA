/**
 * Run: node --test backend/features/leaderboard/domain/__tests__/leaderboardLabelFilter.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseOptionalLeaderboardLabelId } from '../leaderboardLabelFilter.js';

describe('parseOptionalLeaderboardLabelId', () => {
  it('returns null for missing or empty', () => {
    assert.equal(parseOptionalLeaderboardLabelId(undefined), null);
    assert.equal(parseOptionalLeaderboardLabelId(null), null);
    assert.equal(parseOptionalLeaderboardLabelId(''), null);
  });

  it('parses positive ids', () => {
    assert.equal(parseOptionalLeaderboardLabelId('12'), 12);
    assert.equal(parseOptionalLeaderboardLabelId(7), 7);
  });

  it('rejects non-positive / NaN', () => {
    assert.equal(parseOptionalLeaderboardLabelId('0'), null);
    assert.equal(parseOptionalLeaderboardLabelId('-3'), null);
    assert.equal(parseOptionalLeaderboardLabelId('abc'), null);
  });
});
