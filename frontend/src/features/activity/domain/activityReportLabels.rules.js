/**
 * Activity Report Labels — FE helpers (team scope options when labels are on).
 * Values match TEAM_SCOPES in reports/utils/reportFilters (direct | full).
 */

export const ACTIVITY_REPORT_NO_LABEL_VALUE = '';

/** Keep in sync with backend ACTIVITY_REPORT_LABEL_NAME_MAX. */
export const ACTIVITY_REPORT_LABEL_NAME_MAX = 25;

/** Direct + Full only (Mine removed from Activity Report when labels enabled). */
export const ACTIVITY_REPORT_LABEL_TEAM_SCOPE_OPTIONS = Object.freeze([
  { value: 'direct', label: 'Direct Team', short: 'Direct' },
  { value: 'full', label: 'Full Team', short: 'Full' },
]);

/**
 * @param {Array<{ id: number, name: string, memberCount?: number }>} labels
 * @returns {Array<{ value: string, label: string }>}
 */
export function buildActivityReportLabelSelectOptions(labels = []) {
  const options = [
    { value: ACTIVITY_REPORT_NO_LABEL_VALUE, label: 'No label' },
  ];
  for (const row of labels) {
    const id = Number(row?.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    const count = Number(row?.memberCount);
    const name = String(row?.name || `Label ${id}`);
    options.push({
      value: String(id),
      label: Number.isFinite(count) ? `${name} (${count})` : name,
    });
  }
  return options;
}
