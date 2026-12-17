/**
 * Run: node --test frontend/src/features/education/domain/__tests__/educationSessionWindow.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isEducationCaptureTimeAllowed,
  isTimeInsideWindow,
} from '../educationSessionWindow.js';

const EDU = { start: '07:15:00', end: '08:45:00' };
const HALA = { start: '05:15:00', end: '06:00:00' };

describe('educationSessionWindow', () => {
  it('accepts HALA morning times even when they sit outside education hours', () => {
    assert.equal(isTimeInsideWindow('05:30:00', HALA), true);
    assert.equal(isEducationCaptureTimeAllowed('05:30:00', EDU, HALA), true);
    assert.equal(isEducationCaptureTimeAllowed('05:30:00', EDU, null), false);
  });

  it('still accepts education-session hours', () => {
    assert.equal(isEducationCaptureTimeAllowed('07:30:00', EDU, HALA), true);
  });

  it('rejects times outside both windows', () => {
    assert.equal(isEducationCaptureTimeAllowed('10:00:00', EDU, HALA), false);
  });
});
