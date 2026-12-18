/**
 * Run: node --test backend/features/activity/__tests__/activity-report.day-count.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { IANA_IST } from '../../../shared/lib/datetime/index.js';
import {
  collectActivityReportPostedDatesByUser,
  resolveActivityReportDayCount,
  resolveActivityReportDayCountLookbackStart,
} from '../domain/activity-report.day-count.js';
import { filterFoodByMealTime, filterWaterRecords } from '../activity-report.repository.js';

const WINDOWS = {
  breakfast: { start: '05:30:00', end: '08:30:00' },
  lunch: { start: '12:00:00', end: '16:00:00' },
  dinner: { start: '17:30:00', end: '20:30:00' },
};

describe('resolveActivityReportDayCount', () => {
  it('counts consecutive posted days ending on the entry date', () => {
    const postedDates = new Set(['2026-12-15', '2026-12-16', '2026-12-17']);
    assert.equal(resolveActivityReportDayCount({
      postedDates,
      asOfYmd: '2026-12-17',
      posted: true,
      timezoneIana: IANA_IST,
    }), 3);
  });

  it('stops a posted streak at the first missed day', () => {
    const postedDates = new Set(['2026-12-14', '2026-12-16', '2026-12-17']);
    assert.equal(resolveActivityReportDayCount({
      postedDates,
      asOfYmd: '2026-12-17',
      posted: true,
      timezoneIana: IANA_IST,
    }), 2);
  });

  it('counts consecutive not-posted days ending on the period date', () => {
    const postedDates = new Set(['2026-12-07']);
    assert.equal(resolveActivityReportDayCount({
      postedDates,
      asOfYmd: '2026-12-17',
      posted: false,
      timezoneIana: IANA_IST,
    }), 10);
  });

  it('counts a long not-posted streak as 45', () => {
    assert.equal(resolveActivityReportDayCount({
      postedDates: new Set(['2026-11-02']),
      asOfYmd: '2026-12-17',
      posted: false,
      timezoneIana: IANA_IST,
    }), 45);
  });

  it('falls back to 1 for a posted row with no lookback dates', () => {
    assert.equal(resolveActivityReportDayCount({
      postedDates: new Set(),
      asOfYmd: '2026-12-17',
      posted: true,
      timezoneIana: IANA_IST,
    }), 1);
  });
});

describe('collectActivityReportPostedDatesByUser', () => {
  it('collects breakfast dates only inside the breakfast window', () => {
    const posted = collectActivityReportPostedDatesByUser({
      activityType: 'breakfast',
      foodRecords: [
        { UserID: '11', CreatedAt: '2026-12-17 07:10:00', ProcessedBy: 'manual_app' },
        { UserID: '11', CreatedAt: '2026-12-17 13:10:00', ProcessedBy: 'manual_app' },
        { UserID: '12', CreatedAt: '2026-12-16 06:00:00', ProcessedBy: 'manual_app' },
      ],
      timeWindows: WINDOWS,
      timezoneIana: IANA_IST,
      filterFoodByMealTime,
      filterWaterRecords,
    });
    assert.deepEqual([...posted.get('11')], ['2026-12-17']);
    assert.deepEqual([...posted.get('12')], ['2026-12-16']);
  });
});

describe('resolveActivityReportDayCountLookbackStart', () => {
  it('starts 90 days before the earliest posted row date', () => {
    assert.equal(resolveActivityReportDayCountLookbackStart({
      records: [{ date: '2026-12-16' }, { date: '2026-12-17' }],
      startDateYmd: '2026-12-16',
      endDateYmd: '2026-12-17',
      timezoneIana: IANA_IST,
    }), '2026-09-18');
  });
});
