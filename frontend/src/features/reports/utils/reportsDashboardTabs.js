/**
 * Reports Dashboard tab ids + default resolution.
 */
export const REPORT_DASHBOARD_TABS = {
  IDEAL_WEIGHT: 'ideal-weight',
  WELLNESS_SCORE: 'wellness-score',
  TREND: 'trend',
  GAUGES: 'gauges',
};

export const REPORT_DASHBOARD_TAB_LABELS = {
  [REPORT_DASHBOARD_TABS.IDEAL_WEIGHT]: 'Ideal Weight',
  [REPORT_DASHBOARD_TABS.WELLNESS_SCORE]: 'Wellness Score',
  [REPORT_DASHBOARD_TABS.TREND]: 'Trend',
  [REPORT_DASHBOARD_TABS.GAUGES]: 'Gauges',
};

/**
 * Gauges report tab: developers only for now (widen here when it goes to coaches).
 * @param {unknown} userRole
 * @param {boolean} flagEnabled `ff.gauges`
 */
export function canSeeGaugesReportTab(userRole, flagEnabled) {
  return Boolean(flagEnabled) && String(userRole || '').trim().toLowerCase() === 'developer';
}

/** Page title for the active Reports Dashboard tab. */
export function getReportsDashboardTitle(tab) {
  return REPORT_DASHBOARD_TAB_LABELS[tab]
    || REPORT_DASHBOARD_TAB_LABELS[REPORT_DASHBOARD_TABS.IDEAL_WEIGHT];
}

/**
 * Default active tab for Reports Dashboard.
 * Ideal Weight is always the default unless a WS / Trend / Gauges deep-link is allowed.
 * Legacy `nutrition` deep-links fall back to Ideal Weight (tab removed; use
 * Wellness Score sheet for downline nutrition detail).
 */
export function resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled = false) {
  if (
    initialTab === REPORT_DASHBOARD_TABS.WELLNESS_SCORE
    && wellnessScoreEnabled
  ) {
    return REPORT_DASHBOARD_TABS.WELLNESS_SCORE;
  }
  if (initialTab === REPORT_DASHBOARD_TABS.TREND) {
    return REPORT_DASHBOARD_TABS.TREND;
  }
  if (initialTab === REPORT_DASHBOARD_TABS.GAUGES && gaugesEnabled) {
    return REPORT_DASHBOARD_TABS.GAUGES;
  }
  return REPORT_DASHBOARD_TABS.IDEAL_WEIGHT;
}
