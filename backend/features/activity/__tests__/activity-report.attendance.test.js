/**
 * Run: node --test backend/features/activity/__tests__/activity-report.attendance.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_REPORT_ATTENDANCE,
  collectAttendanceFirstPostsPerMemberPerDay,
  missingActivityUserIds,
  normalizeActivityReportAttendance,
  buildNotPostedSummaryCounts,
  resolveActivityReportTableUserIds,
} from '../domain/activity-report.attendance.js';
import { validateActivityReport } from '../activity-report.validators.js';
import { IANA_IST } from '../../../shared/lib/datetime/index.js';

describe('normalizeActivityReportAttendance', () => {
  it('defaults missing and unknown values to posted (legacy)', () => {
    assert.equal(normalizeActivityReportAttendance(undefined), ACTIVITY_REPORT_ATTENDANCE.POSTED);
    assert.equal(normalizeActivityReportAttendance(''), ACTIVITY_REPORT_ATTENDANCE.POSTED);
    assert.equal(normalizeActivityReportAttendance('maybe'), ACTIVITY_REPORT_ATTENDANCE.POSTED);
    assert.equal(normalizeActivityReportAttendance('posted'), ACTIVITY_REPORT_ATTENDANCE.POSTED);
  });

  it('accepts legacy attended as posted', () => {
    assert.equal(normalizeActivityReportAttendance('attended'), ACTIVITY_REPORT_ATTENDANCE.POSTED);
  });

  it('accepts not_posted and legacy not_attended spellings', () => {
    assert.equal(
      normalizeActivityReportAttendance('not_posted'),
      ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED,
    );
    assert.equal(
      normalizeActivityReportAttendance('not-posted'),
      ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED,
    );
    assert.equal(
      normalizeActivityReportAttendance('not_attended'),
      ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED,
    );
    assert.equal(
      normalizeActivityReportAttendance('not-attended'),
      ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED,
    );
  });
});

describe('missingActivityUserIds', () => {
  it('returns scoped members who did not log', () => {
    assert.deepEqual(missingActivityUserIds([1, 2, 3, 4], [2, 4]), [1, 3]);
  });

  it('returns the full scope when nobody logged', () => {
    assert.deepEqual(missingActivityUserIds([10, 20], []), [10, 20]);
  });

  it('returns empty when everyone in scope logged', () => {
    assert.deepEqual(missingActivityUserIds([1, 2], [1, 2, 2]), []);
  });

  it('coerces string ids and drops duplicates', () => {
    assert.deepEqual(missingActivityUserIds(['1', 1, '3'], ['1']), [3]);
  });
});

describe('resolveActivityReportTableUserIds', () => {
  it('uses posted ids for the legacy default', () => {
    assert.deepEqual(
      resolveActivityReportTableUserIds('posted', [1, 2, 3], [2]),
      [2],
    );
    assert.deepEqual(
      resolveActivityReportTableUserIds(undefined, [1, 2, 3], [2]),
      [2],
    );
    assert.deepEqual(
      resolveActivityReportTableUserIds('attended', [1, 2, 3], [2]),
      [2],
    );
  });

  it('uses missing ids for not_posted, including when nobody logged', () => {
    assert.deepEqual(
      resolveActivityReportTableUserIds('not_posted', [1, 2, 3], [2]),
      [1, 3],
    );
    assert.deepEqual(
      resolveActivityReportTableUserIds('not_posted', [1, 2], []),
      [1, 2],
    );
    assert.deepEqual(
      resolveActivityReportTableUserIds('not_attended', [1, 2, 3], [2]),
      [1, 3],
    );
  });

  it('filters out hidden users from not_posted table rows', () => {
    assert.deepEqual(
      resolveActivityReportTableUserIds('not_posted', [1, 2, 3, 4], [2], [4]),
      [1, 3],
    );
  });

  it('filters out hidden users from posted table rows too', () => {
    assert.deepEqual(
      resolveActivityReportTableUserIds('posted', [1, 2, 3, 4], [2, 4], [4]),
      [2],
    );
  });
});

describe('buildNotPostedSummaryCounts', () => {
  it('counts scope members who did not post each category', () => {
    assert.deepEqual(
      buildNotPostedSummaryCounts(
        { attendance: 3, weight: 1, education: 1, breakfast: 3, lunch: 0, dinner: 2, water: 3, calories: 0 },
        [10, 20, 30],
      ),
      {
        attendance: 0,
        weight: 2,
        education: 2,
        breakfast: 0,
        lunch: 3,
        dinner: 1,
        water: 0,
        calories: 3,
      },
    );
  });

  it('treats an empty scope as zero not-posted', () => {
    assert.deepEqual(
      buildNotPostedSummaryCounts({ education: 1 }, []),
      {
        attendance: 0,
        weight: 0,
        education: 0,
        breakfast: 0,
        lunch: 0,
        dinner: 0,
        water: 0,
        calories: 0,
      },
    );
  });

  it('dedupes scope ids and never goes below zero', () => {
    assert.equal(
      buildNotPostedSummaryCounts({ education: 5 }, ['1', 1, 2]).education,
      0,
    );
  });
});

describe('collectAttendanceFirstPostsPerMemberPerDay', () => {
  it('keeps the earliest post across the 7 categories per member per day', () => {
    const rows = collectAttendanceFirstPostsPerMemberPerDay({
      weightRecords: [{ UserId: 1, CreatedAt: '2026-12-08 06:10:00', City: 'Chennai', Village: 'Adyar' }],
      educationRecords: [{ UserId: '1', CreatedAt: '2026-12-08T07:40:00.000Z' }],
      breakfastRecords: [{ UserID: '1', CreatedAt: '2026-12-08 07:15:00' }],
      waterRecords: [{ UserID: '2', CreatedAt: '2026-12-08 08:30:00', CenterName: 'Fit Club' }],
      watchRecords: [{ UserId: '2', CreatedAt: '2026-12-08 06:45:00', Topic: 'Calories Burned: 120 kcal' }],
      timezoneIana: IANA_IST,
    });

    assert.equal(rows.length, 2);
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    assert.equal(byUser.get(1).date, '2026-12-08');
    assert.equal(byUser.get(1).time, '06:10:00');
    assert.equal(byUser.get(1).city, 'Chennai');
    assert.equal(byUser.get(2).date, '2026-12-08');
    assert.equal(byUser.get(2).time, '06:45:00');
  });

  it('compares food early-morning UTC timestamps against IST wall-clock weight/education accurately', () => {
    // Food CreatedAt '02:00:00' is real UTC → 07:30:00 IST. Weight '07:10:00' is IST wall → earlier!
    const rows = collectAttendanceFirstPostsPerMemberPerDay({
      breakfastRecords: [{ UserID: '5', CreatedAt: '2026-12-08 02:00:00' }],
      weightRecords: [{ UserId: 5, CreatedAt: '2026-12-08 07:10:00' }],
      timezoneIana: IANA_IST,
    });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].time, '07:10:00');
  });

  it('emits one earliest-post row per member per day on multi-day ranges, newest first', () => {
    const rows = collectAttendanceFirstPostsPerMemberPerDay({
      educationRecords: [
        { UserId: '7', CreatedAt: '2026-12-07 09:00:00' },
        { UserId: '7', CreatedAt: '2026-12-08 10:15:00' },
      ],
      lunchRecords: [
        { UserID: '7', CreatedAt: '2026-12-07 13:00:00' },
      ],
      weightRecords: [
        { UserId: 7, CreatedAt: '2026-12-08 07:05:00' },
      ],
      timezoneIana: IANA_IST,
    });

    assert.equal(rows.length, 2);
    assert.equal(rows[0].date, '2026-12-08');
    assert.equal(rows[0].time, '07:05:00');
    assert.equal(rows[1].date, '2026-12-07');
    assert.equal(rows[1].time, '09:00:00');
  });

  it('uses Education club in Active when earliest post was Remote, without changing Entry Time', () => {
    const rows = collectAttendanceFirstPostsPerMemberPerDay({
      weightRecords: [{ UserId: 10, CreatedAt: '2026-12-09 06:05:00', CenterName: null }],
      educationRecords: [{ UserId: '10', CreatedAt: '2026-12-09 07:30:00', center_name: 'RS02E02', nutrition_center_id: 5 }],
      timezoneIana: IANA_IST,
    });

    assert.equal(rows.length, 1);
    assert.equal(rows[0].time, '06:05:00');
    assert.equal(rows[0].clubName, 'RS02E02');
    assert.equal(rows[0].nutritionCenterId, 5);
  });
});

describe('validateActivityReport attendance category', () => {
  it('accepts attendance for activityType and bootstrap detailActivity', () => {
    const detail = validateActivityReport({
      userId: '1',
      activityType: 'attendance',
      dateRange: 'today',
    });
    assert.equal(detail.activityType, 'attendance');

    const boot = validateActivityReport({
      userId: '1',
      activityType: 'bootstrap',
      detailActivity: 'attendance',
      dateRange: 'today',
    });
    assert.equal(boot.detailActivity, 'attendance');
  });
});
