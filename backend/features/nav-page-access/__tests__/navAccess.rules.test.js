/**
 * Unit tests for nav page access domain rules.
 * Run: node --test backend/features/nav-page-access/__tests__/navAccess.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMatrixRole,
  pagesForRole,
  canAccessPage,
  validateMatrixInput,
  mergeOmittedSystemAdmin,
  mergeOmittedCheckInPage,
  mergeOmittedEventsPage,
  mergeOmittedGaugesPage,
  normalizeMatrix,
  matrixWithDefaultsForNewPages,
  DEFAULT_NAV_ACCESS_MATRIX,
  NAV_PAGE_KEYS,
  allowedPageKeys,
  allPagesAllowed,
} from '../domain/navAccess.rules.js';

describe('resolveMatrixRole', () => {
  it('maps user/empty to user', () => {
    assert.equal(resolveMatrixRole('user'), 'user');
    assert.equal(resolveMatrixRole(''), 'user');
    assert.equal(resolveMatrixRole(null), 'user');
  });

  it('maps coach and upline to coach (Sponsor)', () => {
    assert.equal(resolveMatrixRole('coach'), 'coach');
    assert.equal(resolveMatrixRole('upline'), 'coach');
    assert.equal(resolveMatrixRole('Upline'), 'coach');
  });

  it('maps admin and developer', () => {
    assert.equal(resolveMatrixRole('admin'), 'admin');
    assert.equal(resolveMatrixRole('developer'), 'developer');
  });

  it('keeps system admin on its own row, even with a downline', () => {
    assert.equal(resolveMatrixRole('system_admin'), 'system_admin');
    assert.equal(resolveMatrixRole('System Admin'), 'system_admin');
    assert.equal(resolveMatrixRole('system_admin', { hasSponsorTeam: true }), 'system_admin');
  });

  it('elevates a customer with downline (hasSponsorTeam) to Sponsor pages', () => {
    assert.equal(resolveMatrixRole('user', { hasSponsorTeam: true }), 'coach');
    assert.equal(resolveMatrixRole('user', { hasSponsorTeam: false }), 'user');
    assert.equal(resolveMatrixRole('', { hasSponsorTeam: true }), 'coach');
    assert.equal(resolveMatrixRole('admin', { hasSponsorTeam: true }), 'admin');
    assert.equal(resolveMatrixRole('developer', { hasSponsorTeam: true }), 'developer');
  });
});

describe('DEFAULT_NAV_ACCESS_MATRIX', () => {
  it('seeds customer to Home, Events, Diary, Programmes, and Transformation', () => {
    const pages = DEFAULT_NAV_ACCESS_MATRIX.user;
    assert.equal(pages.home, true);
    assert.equal(pages.events, true);
    assert.equal(pages.dashboard, true);
    assert.equal(pages.enrollment, true);
    assert.equal(pages.testimonials, true);
    assert.equal(pages['create-event'], true);
    assert.equal(pages['event-check-in'], false);
    assert.equal(pages['activity-report'], false);
    assert.equal(pages.counselling, false);
    assert.equal(pages['physical-club'], false);
    assert.equal(pages.reports, false);
    assert.equal(pages['go-premium'], false);
  });

  it('fills Events from defaults when an older matrix omits it', () => {
    const older = {
      user: {
        home: true,
        dashboard: true,
        enrollment: true,
        testimonials: true,
        'activity-report': false,
        counselling: false,
        'physical-club': false,
        reports: false,
      },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const filled = matrixWithDefaultsForNewPages(older);
    assert.equal(filled.user.events, true);
    assert.equal(filled.coach.events, true);
    assert.equal(filled.admin.events, true);
    assert.equal(filled.developer.events, true);
  });

  it('fills Go Premium from defaults when an older matrix omits it', () => {
    const older = {
      user: {
        home: true,
        dashboard: true,
        enrollment: true,
        testimonials: true,
        'activity-report': false,
        counselling: false,
        'physical-club': false,
        reports: false,
        broadcast: true,
      },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const filled = matrixWithDefaultsForNewPages(older);
    assert.equal(filled.user['go-premium'], false);
    assert.equal(filled.coach['go-premium'], true);
    assert.equal(filled.admin['go-premium'], true);
    assert.equal(filled.developer['go-premium'], true);
  });

  it('turns Check-in on for System Admin, Admin, and Developer', () => {
    assert.equal(DEFAULT_NAV_ACCESS_MATRIX.user['event-check-in'], false);
    assert.equal(DEFAULT_NAV_ACCESS_MATRIX.coach['event-check-in'], false);
    assert.equal(DEFAULT_NAV_ACCESS_MATRIX.system_admin['event-check-in'], true);
    assert.equal(DEFAULT_NAV_ACCESS_MATRIX.admin['event-check-in'], true);
    assert.equal(DEFAULT_NAV_ACCESS_MATRIX.developer['event-check-in'], true);
  });

  it('seeds sponsor/admin/developer with their default pages', () => {
    const sponsor = allowedPageKeys(DEFAULT_NAV_ACCESS_MATRIX.coach);
    assert.equal(sponsor.includes('event-check-in'), false);
    assert.equal(sponsor.length, NAV_PAGE_KEYS.length - 1);
    for (const role of ['admin', 'developer']) {
      const keys = allowedPageKeys(DEFAULT_NAV_ACCESS_MATRIX[role]);
      assert.equal(keys.length, NAV_PAGE_KEYS.length);
    }
  });

  it('keeps an explicit page off and fills missing keys from defaults when an older matrix omits them', () => {
    const older = {
      user: {
        home: true,
        dashboard: true,
        testimonials: true,
        'activity-report': false,
        counselling: false,
        'physical-club': false,
        reports: false,
      },
      coach: { home: true, enrollment: false },
      admin: { home: true },
      developer: { home: true },
    };
    const filled = matrixWithDefaultsForNewPages(older);
    assert.equal(filled.user.enrollment, true);
    assert.equal(filled.user.reports, false);
    assert.equal(filled.coach.enrollment, false);
    assert.equal(filled.admin.enrollment, true);
  });
});

describe('pagesForRole / canAccessPage', () => {
  it('upline uses coach matrix row', () => {
    const matrix = normalizeMatrix({
      user: { home: true },
      coach: { home: true, counselling: true },
      admin: { home: true },
      developer: { home: true },
    });
    const pages = pagesForRole(matrix, 'upline');
    assert.equal(canAccessPage(pages, 'counselling'), true);
    assert.equal(canAccessPage(pages, 'reports'), false);
  });

  it('denies unknown page keys', () => {
    assert.equal(canAccessPage(allPagesAllowed(), 'not-a-page'), false);
  });

  it('gives a customer-with-team the Sponsor page map', () => {
    const matrix = normalizeMatrix({
      user: { home: true, counselling: false, reports: false },
      coach: { home: true, counselling: true, reports: true },
      admin: { home: true },
      developer: { home: true },
    });
    const asCustomer = pagesForRole(matrix, 'user');
    const asSponsor = pagesForRole(matrix, 'user', { hasSponsorTeam: true });
    assert.equal(canAccessPage(asCustomer, 'counselling'), false);
    assert.equal(canAccessPage(asSponsor, 'counselling'), true);
    assert.equal(canAccessPage(asSponsor, 'reports'), true);
  });
});

describe('validateMatrixInput', () => {
  it('rejects non-object', () => {
    const r = validateMatrixInput(null);
    assert.equal(r.ok, false);
  });

  it('rejects missing role', () => {
    const r = validateMatrixInput({ user: {}, coach: {}, admin: {} });
    assert.equal(r.ok, false);
    assert.match(r.message, /developer/);
  });

  it('fills System Admin from Customer defaults when an older save omits the column', () => {
    const older = {
      user: { home: true },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const r = validateMatrixInput(older);
    assert.equal(r.ok, true);
    assert.equal(r.matrix.system_admin.home, true);
    assert.equal(r.matrix.system_admin.reports, false);
    const stored = {
      system_admin: { home: true, reports: true, dashboard: false },
    };
    const merged = mergeOmittedSystemAdmin(older, r.matrix, stored);
    assert.equal(merged.system_admin.reports, true);
    assert.equal(merged.system_admin.home, true);
    const replaced = mergeOmittedSystemAdmin(
      { ...older, system_admin: { home: false, reports: false } },
      validateMatrixInput({ ...older, system_admin: { home: false } }).matrix,
      stored,
    );
    assert.equal(replaced.system_admin.home, false);
    assert.equal(replaced.system_admin.reports, false);
  });

  it('keeps Check-in when an older save omits the page', () => {
    const older = {
      user: { home: true },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const validated = validateMatrixInput(older);
    const stored = {
      user: { 'event-check-in': false },
      coach: { 'event-check-in': true },
      system_admin: { 'event-check-in': true },
      admin: { 'event-check-in': true },
      developer: { 'event-check-in': true },
    };
    const merged = mergeOmittedCheckInPage(older, validated.matrix, stored);
    assert.equal(merged.coach['event-check-in'], true);
    assert.equal(merged.admin['event-check-in'], true);
    assert.equal(merged.user['event-check-in'], false);
    const turnedOff = mergeOmittedCheckInPage(
      { ...older, admin: { home: true, 'event-check-in': false } },
      validateMatrixInput({ ...older, admin: { home: true, 'event-check-in': false } }).matrix,
      stored,
    );
    assert.equal(turnedOff.admin['event-check-in'], false);
    assert.equal(turnedOff.developer['event-check-in'], true);
  });

  it('keeps Events when an older save omits the page', () => {
    const older = {
      user: { home: true },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const validated = validateMatrixInput(older);
    const stored = {
      user: { events: true },
      coach: { events: false },
      system_admin: { events: true },
      admin: { events: true },
      developer: { events: true },
    };
    const merged = mergeOmittedEventsPage(older, validated.matrix, stored);
    assert.equal(merged.user.events, true);
    assert.equal(merged.coach.events, false);
    assert.equal(merged.admin.events, true);
    const turnedOff = mergeOmittedEventsPage(
      { ...older, admin: { home: true, events: false } },
      validateMatrixInput({ ...older, admin: { home: true, events: false } }).matrix,
      stored,
    );
    assert.equal(turnedOff.admin.events, false);
    assert.equal(turnedOff.developer.events, true);
  });

  it('keeps Gauges on (role default) when an older save omits the page', () => {
    const older = {
      user: { home: true },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    };
    const validated = validateMatrixInput(older);
    assert.equal(validated.matrix.user.gauges, false);
    const merged = mergeOmittedGaugesPage(older, validated.matrix, {});
    for (const role of ['user', 'coach', 'system_admin', 'admin', 'developer']) {
      assert.equal(merged[role].gauges, true, role);
    }
    const turnedOff = mergeOmittedGaugesPage(
      { ...older, user: { home: true, gauges: false } },
      validateMatrixInput({ ...older, user: { home: true, gauges: false } }).matrix,
      {},
    );
    assert.equal(turnedOff.user.gauges, false);
  });

  it('fills Gauges on for every role when a stored matrix predates it', () => {
    const filled = matrixWithDefaultsForNewPages({ user: { home: true }, coach: { home: true } });
    assert.equal(filled.user.gauges, true);
    assert.equal(filled.coach.gauges, true);
  });

  it('accepts full matrix and normalizes', () => {
    const r = validateMatrixInput({
      user: { home: 1, dashboard: 0 },
      coach: { home: true },
      admin: { home: true },
      developer: { home: true },
    });
    assert.equal(r.ok, true);
    assert.equal(r.matrix.user.home, true);
    assert.equal(r.matrix.user.dashboard, false);
    assert.equal(r.matrix.user.enrollment, false);
  });
});
