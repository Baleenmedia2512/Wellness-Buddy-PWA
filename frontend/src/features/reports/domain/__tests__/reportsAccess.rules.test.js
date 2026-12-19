/**
 * Run: node --test frontend/src/features/reports/domain/__tests__/reportsAccess.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canAccessReportsModule, isReportTrialExemptRole } from '../reportsAccess.rules.js';

describe('isReportTrialExemptRole', () => {
  it('exempts developers only', () => {
    assert.equal(isReportTrialExemptRole('developer'), true);
    assert.equal(isReportTrialExemptRole(' Developer '), true);
    for (const role of ['user', 'coach', 'upline', 'admin', '', null, undefined]) {
      assert.equal(isReportTrialExemptRole(role), false);
    }
  });
});

describe('canAccessReportsModule', () => {
  it('allows every signed-in role, including leaf members', () => {
    for (const role of [
      'user',
      'member',
      'coach',
      'Coach',
      'upline',
      'coccoach',
      'co-coach',
      'admin',
      'developer',
    ]) {
      assert.equal(canAccessReportsModule(role), true, role);
    }
  });

  it('allows empty role so nav does not flicker while profile loads', () => {
    assert.equal(canAccessReportsModule(''), true);
    assert.equal(canAccessReportsModule(null), true);
  });
});
