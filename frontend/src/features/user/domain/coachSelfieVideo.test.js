/**
 * Run: node --test frontend/src/features/user/domain/coachSelfieVideo.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isCoachSelfieDurationAllowed } from './coachSelfieVideo.js';

describe('isCoachSelfieDurationAllowed', () => {
  it('accepts a clip up to 30 seconds', () => {
    assert.equal(isCoachSelfieDurationAllowed(12), true);
    assert.equal(isCoachSelfieDurationAllowed(30), true);
    assert.equal(isCoachSelfieDurationAllowed(30.4), true);
  });

  it('rejects a clip longer than 30 seconds', () => {
    assert.equal(isCoachSelfieDurationAllowed(31), false);
    assert.equal(isCoachSelfieDurationAllowed(0), false);
  });
});
