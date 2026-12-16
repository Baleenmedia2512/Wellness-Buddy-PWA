/**
 * Run: node --test backend/features/activity/__tests__/qr-attendance.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  phoneMatchKey,
  validateQrAttendanceInput,
  resolveClubCityFromCenter,
  resolveQrAttendanceTimestamp,
  filterQrAttendanceRowsForScope,
  buildQrDirectSponsorSet,
  buildOwnedClubNameSet,
  isQrRowAtOwnedClub,
  normalizeQrClubNameKey,
} from '../domain/qr-attendance.rules.js';
import { collectAttendanceFirstPostsPerMemberPerDay } from '../domain/activity-report.attendance.js';
import { IANA_IST } from '../../../shared/lib/datetime/index.js';

describe('validateQrAttendanceInput', () => {
  it('normalizes valid input and extracts 10-digit phoneMatchKey', () => {
    const parsed = validateQrAttendanceInput({
      name: '  Asha Kumar ',
      phone: '+91 98765-43210',
      sponsorUserId: '42',
    });
    assert.deepEqual(parsed, {
      name: 'Asha Kumar',
      phone: '+91 98765-43210',
      normalizedPhone: '9876543210',
      sponsorUserId: 42,
    });
  });

  it('accepts international numbers of any valid length without a 10-digit cap', () => {
    const sg = validateQrAttendanceInput({
      name: 'Wei Ming',
      phone: '+65812345',
      sponsorUserId: 12,
    });
    assert.equal(sg.phone, '+65812345');

    const longIntl = validateQrAttendanceInput({
      name: 'Hans',
      phone: '+4915123456789',
      sponsorUserId: 12,
    });
    assert.equal(longIntl.phone, '+4915123456789');
  });

  it('rejects missing name, invalid phone, or missing sponsorUserId', () => {
    assert.throws(
      () => validateQrAttendanceInput({ name: 'A', phone: '9876543210', sponsorUserId: 5 }),
      /name/i,
    );
    assert.throws(
      () => validateQrAttendanceInput({ name: 'Asha', phone: '12345', sponsorUserId: 5 }),
      /mobile number/i,
    );
    assert.throws(
      () => validateQrAttendanceInput({ name: 'Asha', phone: '9876543210', sponsorUserId: '' }),
      /sponsor/i,
    );
  });

  it('matches phone numbers with or without country code', () => {
    assert.equal(phoneMatchKey('+919876543210'), '9876543210');
    assert.equal(phoneMatchKey('9876543210'), '9876543210');
  });
});

describe('resolveClubCityFromCenter', () => {
  it('prefers center.city and falls back to center.area', () => {
    assert.equal(resolveClubCityFromCenter({ city: 'Chennai', area: 'Adyar' }), 'Chennai');
    assert.equal(resolveClubCityFromCenter({ city: '', area: 'Adyar' }), 'Adyar');
    assert.equal(resolveClubCityFromCenter({ city: null, area: '' }), null);
    assert.equal(resolveClubCityFromCenter(null), null);
  });
});

describe('resolveQrAttendanceTimestamp', () => {
  it('converts UTC CreatedAt to IST calendar date and wall-clock time', () => {
    const resolved = resolveQrAttendanceTimestamp('2026-12-08 02:15:00', IANA_IST);
    assert.equal(resolved.date, '2026-12-08');
    assert.equal(resolved.time, '07:45:00');
  });
});

describe('filterQrAttendanceRowsForScope', () => {
  const sample = [
    { Id: 1, SponsorUserId: 10, MatchedUserId: 101 },
    { Id: 2, SponsorUserId: 20, MatchedUserId: null },
    { Id: 3, SponsorUserId: 99, MatchedUserId: 10 },
  ];

  it('filters direct by SponsorUserId === viewerUserId', () => {
    assert.deepEqual(
      filterQrAttendanceRowsForScope(sample, {
        teamScope: 'direct',
        viewerUserId: 10,
        scopeUserIds: [10, 20, 101],
      }).map((r) => r.Id),
      [1],
    );
  });

  it('filters full by SponsorUserId in scope + viewerUserId', () => {
    assert.deepEqual(
      filterQrAttendanceRowsForScope(sample, {
        teamScope: 'full',
        viewerUserId: 10,
        scopeUserIds: [20, 101],
      }).map((r) => r.Id),
      [1, 2],
    );
  });

  describe('shared sponsors (Sponsor/Co-Sponsor partner or same Community ID)', () => {
    // Viewer 10 (Balaji) shares a Community ID with 405 (Leenah); 500 is unrelated.
    const shared = [
      { Id: 21, SponsorUserId: 10, MatchedUserId: null },
      { Id: 22, SponsorUserId: 405, MatchedUserId: null },
      { Id: 23, SponsorUserId: 405, MatchedUserId: 1147 },
      { Id: 24, SponsorUserId: 500, MatchedUserId: null },
    ];

    it('direct includes walk-in and app-user check-ins that selected the partner', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(shared, {
          teamScope: 'direct',
          viewerUserId: 10,
          scopeUserIds: [10],
          sharedSponsorIds: [405],
        }).map((r) => r.Id),
        [21, 22, 23],
      );
    });

    it('works the other way round: the partner sees the viewer\'s guests in direct', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(shared, {
          teamScope: 'direct',
          viewerUserId: 405,
          scopeUserIds: [405],
          sharedSponsorIds: [10],
        }).map((r) => r.Id),
        [21, 22, 23],
      );
    });

    it('full includes the partner\'s guests even when the partner is not in the team list', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(shared, {
          teamScope: 'full',
          viewerUserId: 10,
          scopeUserIds: [101],
          sharedSponsorIds: [405],
        }).map((r) => r.Id),
        [21, 22, 23],
      );
    });

    it('without shared sponsors, direct stays viewer-only', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(shared, {
          teamScope: 'direct',
          viewerUserId: 10,
          scopeUserIds: [10],
        }).map((r) => r.Id),
        [21],
      );
    });

    it('mine ignores shared sponsors', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(shared, {
          teamScope: 'mine',
          viewerUserId: 1147,
          scopeUserIds: [1147],
          sharedSponsorIds: [10],
        }).map((r) => r.Id),
        [23],
      );
    });
  });

  it('buildQrDirectSponsorSet holds the viewer plus valid shared sponsor ids', () => {
    assert.deepEqual(
      [...buildQrDirectSponsorSet(10, [405, 'x', 0, '777'])].sort((a, b) => a - b),
      [10, 405, 777],
    );
  });

  describe('club owner Direct / Full visibility', () => {
    // Guest invited by Lawrance (445) at Balaji's club RS02E02 — Balaji (279) owns the club.
    const clubRows = [
      { Id: 31, SponsorUserId: 445, MatchedUserId: null, ClubName: 'RS02E02' },
      { Id: 32, SponsorUserId: 445, MatchedUserId: null, ClubName: 'Other Club' },
      { Id: 33, SponsorUserId: 279, MatchedUserId: null, ClubName: 'RS02E02' },
    ];

    it('normalizes club names for ownership matching', () => {
      assert.equal(normalizeQrClubNameKey('  rs02e02 '), 'RS02E02');
      assert.deepEqual(
        [...buildOwnedClubNameSet(['RS02E02', ' rs02e02 ', '', null])],
        ['RS02E02'],
      );
      assert.equal(isQrRowAtOwnedClub({ ClubName: 'rs02e02' }, ['RS02E02']), true);
      assert.equal(isQrRowAtOwnedClub({ ClubName: 'Other' }, ['RS02E02']), false);
    });

    it('direct includes guests at a club the viewer owns even when Invited by is someone else', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(clubRows, {
          teamScope: 'direct',
          viewerUserId: 279,
          scopeUserIds: [279],
          ownedClubNames: ['RS02E02'],
        }).map((r) => r.Id),
        [31, 33],
      );
    });

    it('full also keeps club-owner guests when the Invited-by sponsor is outside scope', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(clubRows, {
          teamScope: 'full',
          viewerUserId: 279,
          scopeUserIds: [279],
          ownedClubNames: ['RS02E02'],
        }).map((r) => r.Id),
        [31, 33],
      );
    });

    it('mine still ignores club ownership', () => {
      assert.deepEqual(
        filterQrAttendanceRowsForScope(clubRows, {
          teamScope: 'mine',
          viewerUserId: 279,
          scopeUserIds: [279],
          ownedClubNames: ['RS02E02'],
        }).map((r) => r.Id),
        [],
      );
    });
  });

  it('filters mine by MatchedUserId === viewerUserId', () => {
    assert.deepEqual(
      filterQrAttendanceRowsForScope(sample, {
        teamScope: 'mine',
        viewerUserId: 10,
        scopeUserIds: [10],
      }).map((r) => r.Id),
      [3],
    );
  });
});

describe('collectAttendanceFirstPostsPerMemberPerDay with QR rows', () => {
  it('merges new QR guests and dedupes existing-user QR scans against activity posts', () => {
    const rows = collectAttendanceFirstPostsPerMemberPerDay({
      educationRecords: [{ UserId: '5', CreatedAt: '2026-12-08 08:30:00' }],
      qrAttendanceRecords: [
        // Existing user 5 scanned QR earlier (01:45 UTC = 07:15 IST < 08:30 IST)
        {
          Id: 11,
          Name: 'Karthik',
          Phone: '9000000005',
          NormalizedPhone: '9000000005',
          SponsorUserId: 2,
          MatchedUserId: 5,
          NutritionCenterId: 3,
          ClubName: 'Adyar Club',
          City: 'Chennai',
          CreatedAt: '2026-12-08 01:45:00',
        },
        // New walk-in guest scanned twice the same day — keep earliest 07:30 IST
        {
          Id: 12,
          Name: 'Priya Walkin',
          Phone: '9888888888',
          NormalizedPhone: '9888888888',
          SponsorUserId: 2,
          MatchedUserId: null,
          NutritionCenterId: 3,
          ClubName: 'Adyar Club',
          City: 'Chennai',
          CreatedAt: '2026-12-08 02:30:00',
        },
        {
          Id: 13,
          Name: 'Priya Walkin',
          Phone: '+919888888888',
          NormalizedPhone: '9888888888',
          SponsorUserId: 2,
          MatchedUserId: null,
          NutritionCenterId: 3,
          ClubName: 'Adyar Club',
          City: 'Chennai',
          CreatedAt: '2026-12-08 02:00:00',
        },
      ],
      timezoneIana: IANA_IST,
    });

    assert.equal(rows.length, 2);
    const existingRow = rows.find((r) => r.userId === 5);
    const guestRow = rows.find((r) => r.userId === null);

    assert.ok(existingRow);
    assert.equal(existingRow.time, '07:15:00');
    assert.equal(existingRow.clubName, 'Adyar Club');
    assert.equal(existingRow.isQr, true);

    assert.ok(guestRow);
    assert.equal(guestRow.time, '07:30:00');
    assert.equal(guestRow.isQr, true);
    assert.equal(guestRow.qrName, 'Priya Walkin');
    assert.equal(guestRow.city, 'Chennai');
  });
});
