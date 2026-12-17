/**
 * Run: node --test frontend/src/features/activity/utils/__tests__/activityReportShareImage.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityReportInvitedByColumnLabel,
  buildActivityReportShareImageModel,
  formatActivityReportShareInvitedByLine,
  getActivityReportShareCardHeight,
} from '../activityReportShareImage.js';

describe('activity report share image mapping', () => {
  it('labels Active and Education as Invited By, other categories as Sponsor', () => {
    assert.equal(activityReportInvitedByColumnLabel('attendance'), 'Invited By');
    assert.equal(activityReportInvitedByColumnLabel('education'), 'Invited By');
    assert.equal(activityReportInvitedByColumnLabel('weight'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('breakfast'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('lunch'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('dinner'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('water'), 'Sponsor');
    assert.equal(activityReportInvitedByColumnLabel('calories'), 'Sponsor');
  });

  it('shows invited-by or sponsor name, and coach when present', () => {
    assert.equal(
      formatActivityReportShareInvitedByLine({
        sponsorName: 'Pitchaimani N',
        coachName: 'Pitchaimani N',
        idealCoachName: 'Yasheer',
      }, 'attendance'),
      'Invited By: Pitchaimani N · Coach: Yasheer',
    );
    assert.equal(
      formatActivityReportShareInvitedByLine({
        sponsorName: 'Adhithya',
        idealCoachName: null,
      }, 'weight'),
      'Sponsor: Adhithya',
    );
    assert.equal(
      formatActivityReportShareInvitedByLine({ sponsorName: 'N/A', coachName: 'N/A' }, 'education'),
      'Invited By: —',
    );
  });

  it('maps name, invited-by line, date and 12h entry time', () => {
    const model = buildActivityReportShareImageModel({
      activityId: 'attendance',
      activityLabel: 'Active',
      dateLabel: 'Today',
      scopeLabel: 'Full Team (118)',
      attendanceLabel: 'Posted',
      totalRecords: 1,
      records: [{
        memberName: 'Shankar',
        sponsorName: 'Lawrance',
        date: '2026-12-17',
        time: '04:08:00',
      }],
    });
    assert.equal(model.invitedByLabel, 'Invited By');
    assert.equal(model.rows[0].name, 'Shankar');
    assert.equal(model.rows[0].invitedByName, 'Lawrance');
    assert.equal(model.rows[0].invitedByLine, 'Invited By: Lawrance');
    assert.equal(model.rows[0].date, '2026-12-17');
    assert.equal(model.rows[0].time, '4:08 AM');
  });

  it('grows the share card with row count', () => {
    const shortCard = getActivityReportShareCardHeight(5);
    const longCard = getActivityReportShareCardHeight(34);
    assert.ok(longCard > shortCard);
    assert.ok(longCard > 2000);
  });
});
