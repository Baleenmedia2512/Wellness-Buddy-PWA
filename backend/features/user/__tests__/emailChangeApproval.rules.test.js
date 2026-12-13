/**
 * Version gate for coach approval of email changes.
 * Run: node --test backend/features/user/__tests__/emailChangeApproval.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMAIL_CHANGE_COACH_MIN_APP_VERSION,
  requiresCoachEmailApproval,
} from '../domain/emailChangeApproval.rules.js';

describe('requiresCoachEmailApproval', () => {
  it('minimum version is 3.6.0', () => {
    assert.equal(EMAIL_CHANGE_COACH_MIN_APP_VERSION, '3.6.0');
  });

  it('old app versions keep the existing email behaviour', () => {
    assert.equal(requiresCoachEmailApproval('3.5.8'), false);
    assert.equal(requiresCoachEmailApproval('3.5.9'), false);
  });

  it('new app versions require coach approval', () => {
    assert.equal(requiresCoachEmailApproval('3.6.0'), true);
    assert.equal(requiresCoachEmailApproval('3.6.1'), true);
    assert.equal(requiresCoachEmailApproval('4.0.0'), true);
  });

  it('missing or unknown version keeps the existing behaviour', () => {
    assert.equal(requiresCoachEmailApproval(null), false);
    assert.equal(requiresCoachEmailApproval(undefined), false);
    assert.equal(requiresCoachEmailApproval(''), false);
    assert.equal(requiresCoachEmailApproval('abc'), false);
  });
});
