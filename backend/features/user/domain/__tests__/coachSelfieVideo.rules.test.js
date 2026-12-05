/**
 * Run: node --test backend/features/user/domain/__tests__/coachSelfieVideo.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COACH_SELFIE_MAX_BYTES,
  COACH_SELFIE_MAX_SECONDS,
  coachSelfieVideoPath,
  isCoachSelfieDurationAllowed,
  isCoachSelfieVideoPath,
} from '../coachSelfieVideo.rules.js';

const SESSION = '11111111-2222-4333-8444-555555555555';

describe('coach selfie video path', () => {
  it('builds a path under the member folder', () => {
    assert.equal(
      coachSelfieVideoPath(42, SESSION),
      `42/coach_selfie_${SESSION}.mp4`,
    );
  });

  it('accepts only that member’s coach_selfie mp4', () => {
    const path = coachSelfieVideoPath(42, SESSION);
    assert.equal(isCoachSelfieVideoPath(path, 42), true);
    assert.equal(isCoachSelfieVideoPath(path, 7), false);
    assert.equal(isCoachSelfieVideoPath('42/health_video_x.mp4', 42), false);
    assert.equal(isCoachSelfieVideoPath('../42/coach_selfie_x.mp4', 42), false);
  });
});

describe('coach selfie duration', () => {
  it('allows up to 30 seconds', () => {
    assert.equal(COACH_SELFIE_MAX_SECONDS, 30);
    assert.equal(isCoachSelfieDurationAllowed(30), true);
    assert.equal(isCoachSelfieDurationAllowed(30.4), true);
    assert.equal(isCoachSelfieDurationAllowed(31), false);
    assert.equal(isCoachSelfieDurationAllowed(0), false);
    assert.equal(isCoachSelfieDurationAllowed(Number.NaN), false);
  });

  it('caps the file at the same size as a result video', () => {
    assert.equal(COACH_SELFIE_MAX_BYTES, 15 * 1024 * 1024);
  });
});
