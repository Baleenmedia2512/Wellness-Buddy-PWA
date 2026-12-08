/**
 * Run: node --test backend/features/activity/__tests__/activity-report.labels.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActivityReportLabelPartnerKey,
  intersectActivityReportUserIdsWithLabel,
  mergeViewerIntoDirectTeamIds,
  normalizeActivityReportLabelMemberIds,
  validateActivityReportLabelName,
} from '../domain/activity-report.labels.js';

describe('activity-report.labels', () => {
  it('buildActivityReportLabelPartnerKey prefers team id', () => {
    assert.equal(
      buildActivityReportLabelPartnerKey({ teamId: 'ab-12', userId: 9 }),
      'team:AB-12',
    );
  });

  it('buildActivityReportLabelPartnerKey falls back to user key', () => {
    assert.equal(
      buildActivityReportLabelPartnerKey({ teamId: null, userId: 42 }),
      'user:42',
    );
  });

  it('validateActivityReportLabelName rejects empty and trims', () => {
    assert.equal(validateActivityReportLabelName('  ').ok, false);
    assert.deepEqual(validateActivityReportLabelName('  Morning  batch '), {
      ok: true,
      name: 'Morning batch',
    });
  });

  it('validateActivityReportLabelName caps at 25 characters', () => {
    const ok25 = 'a'.repeat(25);
    const tooLong = 'a'.repeat(26);
    assert.deepEqual(validateActivityReportLabelName(ok25), { ok: true, name: ok25 });
    assert.equal(validateActivityReportLabelName(tooLong).ok, false);
  });

  it('normalizeActivityReportLabelMemberIds dedupes positive ids', () => {
    assert.deepEqual(
      normalizeActivityReportLabelMemberIds([1, '1', 2, 0, -3, 'x', 2]),
      [1, 2],
    );
  });

  it('intersectActivityReportUserIdsWithLabel no-ops when label is null', () => {
    assert.deepEqual(
      intersectActivityReportUserIdsWithLabel([10, 11, 12], null),
      [10, 11, 12],
    );
  });

  it('intersectActivityReportUserIdsWithLabel applies Option B ∩', () => {
    assert.deepEqual(
      intersectActivityReportUserIdsWithLabel([10, 11, 12, 13], [11, 13, 99]),
      [11, 13],
    );
  });

  it('mergeViewerIntoDirectTeamIds puts viewer first', () => {
    assert.deepEqual(mergeViewerIntoDirectTeamIds(5, [6, 7]), [5, 6, 7]);
    assert.deepEqual(mergeViewerIntoDirectTeamIds(5, [5, 6]), [5, 6]);
  });
});
