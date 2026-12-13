/**
 * Run: node --test frontend/src/features/payments/domain/entitlementSnapshot.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEntitlementFreshness,
  blankEntitlement,
  reduceEntitlement,
  snapshotFromStored,
} from './entitlementSnapshot.js';

describe('entitlement snapshot (trial only)', () => {
  it('starts empty when nothing is cached', () => {
    const blank = blankEntitlement();
    assert.equal(blank.access, 'none');
    assert.equal(blank.reportLoaded, false);
    assert.equal(blank.canSeeReportDetails, false);
    assert.equal(reduceEntitlement(null, null).write, false);
  });

  it('ignores unknown membership fields on read', () => {
    const snap = snapshotFromStored({
      daysLeft: 31,
      expiresAt: '2026-12-17',
      showExpiryWarning: false,
    });
    assert.equal(snap.access, 'none');
    assert.equal(snap.canSeeReportDetails, false);
    assert.equal(snap.reportLoaded, false);
  });

  it('keeps a trial when the report check cannot be reached', () => {
    const trial = reduceEntitlement(blankEntitlement(), {
      entitlementPacket: true,
      reportConfirmed: true,
      report: {
        access: 'trial',
        daysLeft: 12,
        canSeeDetails: true,
        expiresAtDisplay: '28 Nov 2026, 12:00 AM',
      },
    }).status;
    const kept = reduceEntitlement(trial, {
      entitlementPacket: true,
      reportConfirmed: false,
    });
    assert.equal(kept.write, false);
    assert.equal(kept.status.access, 'trial');
    assert.equal(kept.status.trialDaysLeft, 12);
    assert.equal(kept.status.canUseHostTools, true);
  });

  it('stores ended trial without checkout state', () => {
    const next = reduceEntitlement(blankEntitlement(), {
      entitlementPacket: true,
      reportConfirmed: true,
      report: { access: 'ended', daysLeft: 0, canSeeDetails: false },
    });
    assert.equal(next.write, true);
    assert.equal(next.status.access, 'ended');
    assert.equal(next.status.canSeeReportDetails, false);
    assert.equal(next.status.canUseHostTools, false);
  });

  it('maps unknown access values to none', () => {
    const next = reduceEntitlement(blankEntitlement(), {
      entitlementPacket: true,
      reportConfirmed: true,
      report: { access: 'unknown-tier', daysLeft: null, canSeeDetails: false },
    });
    assert.equal(next.status.access, 'none');
    assert.equal(next.status.canSeeReportDetails, false);
  });

  it('does not invent access when answer is empty', () => {
    const member = snapshotFromStored({
      access: 'trial',
      trialDaysLeft: 5,
      reportLoaded: true,
      canSeeReportDetails: true,
      canUseHostTools: true,
    });
    const other = snapshotFromStored(null);
    assert.equal(member.access, 'trial');
    assert.equal(other.access, 'none');
  });

  it('freshness leaves trial rows unchanged', () => {
    const stored = {
      access: 'trial',
      trialDaysLeft: 3,
      reportLoaded: true,
      canSeeReportDetails: true,
      canUseHostTools: true,
    };
    const next = applyEntitlementFreshness(stored, Date.now());
    assert.equal(next.access, 'trial');
    assert.equal(next.trialDaysLeft, 3);
  });
});
