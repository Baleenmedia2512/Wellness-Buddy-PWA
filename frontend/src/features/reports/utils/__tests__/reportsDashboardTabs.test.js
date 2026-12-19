/**
 * Run: node --test frontend/src/features/reports/utils/__tests__/reportsDashboardTabs.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  REPORT_DASHBOARD_TABS,
  canSeeGaugesReportTab,
  getReportsDashboardTitle,
  resolveReportsDashboardTab,
} from '../reportsDashboardTabs.js';

describe('resolveReportsDashboardTab', () => {
  it('defaults to Ideal Weight', () => {
    assert.equal(
      resolveReportsDashboardTab(undefined, true),
      REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
    );
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.IDEAL_WEIGHT, true),
      REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
    );
  });

  it('opens Wellness Score when requested and flag-enabled', () => {
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.WELLNESS_SCORE, true),
      REPORT_DASHBOARD_TABS.WELLNESS_SCORE,
    );
  });

  it('falls back to Ideal Weight when WS flag is off', () => {
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.WELLNESS_SCORE, false),
      REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
    );
  });

  it('titles the page after the active tab', () => {
    assert.equal(
      getReportsDashboardTitle(REPORT_DASHBOARD_TABS.IDEAL_WEIGHT),
      'Ideal Weight',
    );
    assert.equal(
      getReportsDashboardTitle(REPORT_DASHBOARD_TABS.WELLNESS_SCORE),
      'Wellness Score',
    );
    assert.equal(
      getReportsDashboardTitle(REPORT_DASHBOARD_TABS.TREND),
      'Trend',
    );
    assert.equal(getReportsDashboardTitle('unknown'), 'Ideal Weight');
    assert.equal(getReportsDashboardTitle('nutrition'), 'Ideal Weight');
  });

  it('opens Trend when requested; legacy nutrition deep-link → Ideal Weight', () => {
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.TREND, false),
      REPORT_DASHBOARD_TABS.TREND,
    );
    assert.equal(
      resolveReportsDashboardTab('nutrition', true),
      REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
    );
  });

  it('shows the Gauges report tab to developers only', () => {
    assert.equal(canSeeGaugesReportTab('developer', true), true);
    assert.equal(canSeeGaugesReportTab(' Developer ', true), true);
    assert.equal(canSeeGaugesReportTab('developer', false), false);
    for (const role of ['user', 'coach', 'upline', 'admin', '', null, undefined]) {
      assert.equal(canSeeGaugesReportTab(role, true), false);
    }
  });

  it('opens Gauges only when ff.gauges is on', () => {
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.GAUGES, true, true),
      REPORT_DASHBOARD_TABS.GAUGES,
    );
    assert.equal(
      resolveReportsDashboardTab(REPORT_DASHBOARD_TABS.GAUGES, true, false),
      REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
    );
    assert.equal(getReportsDashboardTitle(REPORT_DASHBOARD_TABS.GAUGES), 'Gauges');
  });
});
