/**
 * Run: node --test frontend/src/features/activity/domain/__tests__/activityReportLabels.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_REPORT_LABEL_TEAM_SCOPE_OPTIONS,
  ACTIVITY_REPORT_NO_LABEL_VALUE,
  buildActivityReportLabelSelectOptions,
} from '../activityReportLabels.rules.js';

describe('activityReportLabels.rules', () => {
  it('excludes Mine from Activity Report team scopes when labels are on', () => {
    const values = ACTIVITY_REPORT_LABEL_TEAM_SCOPE_OPTIONS.map((o) => o.value);
    assert.equal(values.includes('mine'), false);
    assert.deepEqual(values, ['direct', 'full']);
  });

  it('builds label select options with No label first', () => {
    assert.deepEqual(
      buildActivityReportLabelSelectOptions([
        { id: 3, name: 'Batch A', memberCount: 10 },
      ]),
      [
        { value: ACTIVITY_REPORT_NO_LABEL_VALUE, label: 'No label' },
        { value: '3', label: 'Batch A (10)' },
      ],
    );
  });
});
