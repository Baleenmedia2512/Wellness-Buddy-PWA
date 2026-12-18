/**
 * Run: node --test frontend/src/features/activity/utils/__tests__/activityReportShareImage.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityReportInvitedByColumnLabel,
  buildActivityReportShareImageModel,
  buildActivityReportShareTableText,
  truncateActivityReportShareColumn,
  formatActivityReportShareEntryTime,
  formatActivityReportShareDayCount,
  formatActivityReportShareRank,
  getActivityReportShareCardHeight,
  groupActivityReportShareRecordsByDate,
} from '../activityReportShareImage.js';

describe('activity report share image mapping', () => {
  it('labels Active and Education as Invited, other categories as Sponsor', () => {
    assert.equal(activityReportInvitedByColumnLabel('attendance'), 'Invited');
    assert.equal(activityReportInvitedByColumnLabel('education'), 'Invited');
    assert.equal(activityReportInvitedByColumnLabel('weight'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('breakfast'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('lunch'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('dinner'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('water'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('calories'), 'Sponsor');
  });

  it('formats rank as 01 and entry time as 24h HH:mm', () => {
    assert.equal(formatActivityReportShareRank(1), '01');
    assert.equal(formatActivityReportShareRank(12), '12');
    assert.equal(formatActivityReportShareEntryTime('07:00:00'), '07:00');
    assert.equal(formatActivityReportShareEntryTime('7:10'), '07:10');
    assert.equal(formatActivityReportShareEntryTime(null), '—');
  });

  it('maps Active rows to name, invited-by and 24h time', () => {
    const model = buildActivityReportShareImageModel({
      activityId: 'attendance',
      activityLabel: 'Active',
      fallbackDate: '2026-12-17',
      totalRecords: 3,
      records: [
        { memberName: 'BALAJI K S', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:00:00' },
        { memberName: 'LEENAH GRACE L', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:10:00' },
        { memberName: 'NITHEESHLINGAM', sponsorName: 'BALAJI', date: '2026-12-17', time: '06:45:00' },
      ],
    });
    assert.equal(model.invitedByLabel, 'Invited');
    assert.equal(model.groups.length, 1);
    assert.equal(model.groups[0].date, '2026-12-17');
    assert.deepEqual(model.groups[0].rows.map((row) => [row.rankLabel, row.name, row.invitedByName, row.time, row.dayCount]), [
      ['01', 'BALAJI K S', 'SYSTEM', '07:00', '—'],
      ['02', 'LEENAH GRACE L', 'SYSTEM', '07:10', '—'],
      ['03', 'NITHEESHLINGAM', 'BALAJI', '06:45', '—'],
    ]);
  });

  it('uses Sponsor for breakfast share tables', () => {
    const model = buildActivityReportShareImageModel({
      activityId: 'breakfast',
      records: [{ memberName: 'Ana', sponsorName: 'Mia', date: '2026-12-17', time: '08:00:00' }],
    });
    assert.equal(model.invitedByLabel, 'Sponsor');
    assert.equal(model.groups[0].rows[0].invitedByName, 'Mia');
  });

  it('splits multi-day custom ranges into one table per date', () => {
    const groups = groupActivityReportShareRecordsByDate([
      { memberName: 'A', date: '2026-12-16' },
      { memberName: 'B', date: '2026-12-17' },
      { memberName: 'C', date: '2026-12-16' },
    ]);
    assert.deepEqual(groups.map((group) => group.date), ['2026-12-16', '2026-12-17']);
    assert.equal(groups[0].records.length, 2);
    assert.equal(groups[1].records.length, 1);

    const model = buildActivityReportShareImageModel({
      activityId: 'education',
      records: [
        { memberName: 'A', sponsorName: 'SYSTEM', date: '2026-12-16', time: '07:00:00' },
        { memberName: 'B', sponsorName: 'BALAJI', date: '2026-12-17', time: '06:45:00' },
      ],
    });
    assert.equal(model.groups.length, 2);
    assert.equal(model.groups[0].rows[0].rankLabel, '01');
    assert.equal(model.groups[1].rows[0].rankLabel, '01');
  });

  it('grows the share card with row count', () => {
    const shortCard = getActivityReportShareCardHeight(5);
    const longCard = getActivityReportShareCardHeight(34);
    assert.ok(longCard > shortCard);
  });

  it('builds a Courier-style WhatsApp text table', () => {
    const model = buildActivityReportShareImageModel({
      activityId: 'attendance',
      activityLabel: 'Active',
      dateLabel: 'Today',
      scopeLabel: 'Full Team (118)',
      attendanceLabel: 'Posted',
      totalRecords: 3,
      records: [
        { memberName: 'BALAJI K S', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:00:00', dayCount: 3 },
        { memberName: 'LEENAH GRACE L', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:10:00', dayCount: 1 },
        { memberName: 'NITHEESHLINGAM', sponsorName: 'BALAJI', date: '2026-12-17', time: '06:45:00', dayCount: 10 },
      ],
      maxRows: 0,
    });
    const text = buildActivityReportShareTableText(model);
    assert.match(text, /Activity Report — Active/);
    assert.match(text, /Period: Today/);
    assert.match(text, /Team: Full Team \(118\)/);
    assert.match(text, /Posted/);
    assert.match(text, /Total records: 3/);
    assert.match(text, /```/);
    assert.match(text, /Date : 2026-12-17/);
    assert.match(text, /#  NAME     Invited  Time  day/);
    assert.doesNotMatch(text, /Invited By|Entry Time/);
    assert.match(text, /01 BALAJI K SYSTEM   07:00 3/);
    assert.match(text, /02 LEENAH G SYSTEM   07:10 1/);
    assert.match(text, /03 NITHEESH BALAJI   06:45 10/);
    assert.doesNotMatch(text, /GRACE L|LEENAH GRA|NITHEESHLI/);
    const tableBody = text.split('```')[1] || '';
    const tableLines = tableBody.split('\n').filter((line) => line.startsWith('#') || /^\d/.test(line));
    tableBody.split('\n').forEach((line) => {
      assert.ok(line.length <= 30, `mobile line too wide: ${line}`);
    });
    assert.equal(tableLines[0].slice(3, 11), 'NAME    ');
    assert.equal(tableLines[0].slice(12, 20), 'Invited ');
    assert.equal(tableLines[1].slice(3, 11), 'BALAJI K');
    assert.equal(tableLines[1].slice(12, 20), 'SYSTEM  ');
    assert.equal(tableLines[1].slice(21, 26), '07:00');
  });

  it('shows only the first 8 characters of NAME and Sponsor', () => {
    assert.equal(truncateActivityReportShareColumn('BALAJI K S'), 'BALAJI K');
    assert.equal(truncateActivityReportShareColumn('mohamed yasheer'), 'mohamed ');
    assert.equal(truncateActivityReportShareColumn('LEENAH GRACE L'), 'LEENAH G');
    assert.equal(truncateActivityReportShareColumn('NITHEESHLINGAM'), 'NITHEESH');
    assert.equal(truncateActivityReportShareColumn('Vasantha P'), 'Vasantha');

    const model = buildActivityReportShareImageModel({
      activityId: 'breakfast',
      activityLabel: 'Breakfast',
      records: [
        { memberName: 'BALAJI K S', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:00:00' },
        { memberName: 'mohamed yasheer', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:10:00' },
        { memberName: 'NITHEESHLINGAM', sponsorName: 'BALAJI', date: '2026-12-17', time: '06:45:00' },
      ],
      maxRows: 0,
    });
    const text = buildActivityReportShareTableText(model);
    assert.match(text, /#  NAME     Sponsor  Time  day/);
    assert.doesNotMatch(text, /Entry Time/);
    assert.match(text, /01 BALAJI K SYSTEM   07:00/);
    assert.match(text, /02 mohamed  SYSTEM   07:10/);
    assert.match(text, /03 NITHEESH BALAJI   06:45/);
    assert.doesNotMatch(text, /yasheer|NITHEESHLINGAM|LEENAH GRACE/);
  });

  it('adds a day column for posted and not-posted counts', () => {
    assert.equal(formatActivityReportShareDayCount(10), '10');
    assert.equal(formatActivityReportShareDayCount(45), '45');
    assert.equal(formatActivityReportShareDayCount(null), '—');

    const posted = buildActivityReportShareImageModel({
      activityId: 'breakfast',
      activityLabel: 'Breakfast',
      dateLabel: 'Today',
      scopeLabel: 'Full Team (118)',
      attendanceLabel: 'Posted',
      records: [
        { memberName: 'Nithin Test', sponsorName: 'Aarav Test', date: '2026-12-17', time: '07:12:00', dayCount: 4 },
      ],
      maxRows: 0,
    });
    const postedText = buildActivityReportShareTableText(posted);
    assert.match(postedText, /#  NAME     Sponsor  Time  day/);
    assert.match(postedText, /01 Nithin T Aarav Te 07:12 4/);

    const notPosted = buildActivityReportShareImageModel({
      activityId: 'breakfast',
      activityLabel: 'Breakfast',
      dateLabel: 'Today',
      scopeLabel: 'Full Team (118)',
      attendanceLabel: 'Not Posted',
      records: [
        { memberName: 'Nithin Test', sponsorName: 'Aarav Test', date: null, time: null, dayCount: 10 },
        { memberName: 'yasheer', sponsorName: 'System', date: null, time: null, dayCount: 45 },
      ],
      maxRows: 0,
    });
    const notPostedText = buildActivityReportShareTableText(notPosted);
    assert.match(notPostedText, /Period: Today/);
    assert.match(notPostedText, /Team: Full Team \(118\)/);
    assert.match(notPostedText, /Not Posted/);
    assert.match(notPostedText, /Date : —/);
    assert.match(notPostedText, /01 Nithin T Aarav Te —     10/);
    assert.match(notPostedText, /02 yasheer  System   —     45/);
    notPostedText.split('```')[1].split('\n').forEach((line) => {
      assert.ok(line.length <= 30, `mobile line too wide: ${line}`);
    });
  });
});
