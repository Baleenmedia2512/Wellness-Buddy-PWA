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
    assert.deepEqual(model.groups[0].rows.map((row) => [row.rankLabel, row.name, row.invitedByName, row.time]), [
      ['01', 'BALAJI K S', 'SYSTEM', '07:00'],
      ['02', 'LEENAH GRACE L', 'SYSTEM', '07:10'],
      ['03', 'NITHEESHLINGAM', 'BALAJI', '06:45'],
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
      records: [
        { memberName: 'BALAJI K S', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:00:00' },
        { memberName: 'LEENAH GRACE L', sponsorName: 'SYSTEM', date: '2026-12-17', time: '07:10:00' },
        { memberName: 'NITHEESHLINGAM', sponsorName: 'BALAJI', date: '2026-12-17', time: '06:45:00' },
      ],
      maxRows: 0,
    });
    const text = buildActivityReportShareTableText(model);
    assert.match(text, /Activity Report — Active/);
    assert.match(text, /```/);
    assert.match(text, /Date : 2026-12-17/);
    assert.match(text, /#\s+NAME\s+Invited\s+Time/);
    assert.doesNotMatch(text, /Invited By|Entry Time/);
    assert.match(text, /01\s+BALAJI K S\s+SYSTEM\s+07:00/);
    assert.match(text, /02\s+LEENAH GRA\s+SYSTEM\s+07:10/);
    assert.match(text, /03\s+NITHEESHLI\s+BALAJI\s+06:45/);
    assert.doesNotMatch(text, /GRACE L/);
    const tableBody = text.split('```')[1] || '';
    tableBody.split('\n').forEach((line) => {
      assert.ok(line.length <= 42, `mobile line too wide: ${line}`);
    });
  });

  it('shows only the first 10 characters of NAME and Sponsor', () => {
    assert.equal(truncateActivityReportShareColumn('BALAJI K S'), 'BALAJI K S');
    assert.equal(truncateActivityReportShareColumn('mohamed yasheer'), 'mohamed ya');
    assert.equal(truncateActivityReportShareColumn('LEENAH GRACE L'), 'LEENAH GRA');
    assert.equal(truncateActivityReportShareColumn('NITHEESHLINGAM'), 'NITHEESHLI');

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
    assert.match(text, /#\s+NAME\s+Sponsor\s+Time/);
    assert.doesNotMatch(text, /Entry Time/);
    assert.match(text, /01\s+BALAJI K S\s+SYSTEM\s+07:00/);
    assert.match(text, /02\s+mohamed ya\s+SYSTEM\s+07:10/);
    assert.match(text, /03\s+NITHEESHLI\s+BALAJI\s+06:45/);
    assert.doesNotMatch(text, /yasheer/);
  });
});
