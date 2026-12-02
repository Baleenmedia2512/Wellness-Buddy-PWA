/**
 * Activity Report attendance filter — posted (logged) vs not posted (no log).
 * Missing / unknown values stay `posted` so older clients keep the legacy table.
 * Legacy aliases: `attended` / `not_attended` still normalize correctly.
 */

import { excludeHiddenActivityReportUserIds } from './activity-report.hidden-users.js';

export const ACTIVITY_REPORT_ATTENDANCE = Object.freeze({
  POSTED: 'posted',
  NOT_POSTED: 'not_posted',
});

/**
 * @param {unknown} raw
 * @returns {typeof ACTIVITY_REPORT_ATTENDANCE[keyof typeof ACTIVITY_REPORT_ATTENDANCE]}
 */
export function normalizeActivityReportAttendance(raw) {
  const value = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  if (
    value === ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED
    || value === 'notposted'
    || value === 'not_attended'
    || value === 'notattended'
  ) {
    return ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED;
  }
  return ACTIVITY_REPORT_ATTENDANCE.POSTED;
}

export function isNotAttendedActivityReport(raw) {
  return normalizeActivityReportAttendance(raw) === ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED;
}

/** Category keys on the Activity Report summary pills / dropdown. */
export const ACTIVITY_REPORT_SUMMARY_KEYS = Object.freeze([
  'weight',
  'education',
  'breakfast',
  'lunch',
  'dinner',
  'water',
  'calories',
]);

/**
 * Members in scope who have no log for each category.
 * Posted counts stay unique posters; not-posted is the rest of the same scope.
 *
 * @param {Record<string, number>|null|undefined} postedCounts
 * @param {Array<number|string>} scopeUserIds
 * @returns {Record<string, number>}
 */
export function buildNotPostedSummaryCounts(postedCounts, scopeUserIds) {
  const scopeSize = new Set(
    (scopeUserIds || [])
      .map((id) => Number(id))
      .filter(Number.isFinite),
  ).size;
  const counts = {};
  for (const key of ACTIVITY_REPORT_SUMMARY_KEYS) {
    const posted = Math.max(0, Number(postedCounts?.[key]) || 0);
    counts[key] = Math.max(0, scopeSize - posted);
  }
  return counts;
}

/**
 * Scope members who have no activity log in the selected period.
 * One row per member (period-level), not per missing day.
 *
 * @param {Array<number|string>} scopeUserIds
 * @param {Array<number|string>} attendedUserIds
 * @returns {number[]}
 */
export function missingActivityUserIds(scopeUserIds, attendedUserIds) {
  const attended = new Set(
    (attendedUserIds || [])
      .map((id) => Number(id))
      .filter(Number.isFinite),
  );
  const missing = [];
  const seen = new Set();
  for (const raw of scopeUserIds || []) {
    const id = Number(raw);
    if (!Number.isFinite(id) || attended.has(id) || seen.has(id)) continue;
    seen.add(id);
    missing.push(id);
  }
  return missing;
}

/**
 * User IDs that belong in the detail table for the current attendance filter.
 *
 * @param {unknown} attendanceStatus
 * @param {Array<number|string>} scopeUserIds
 * @param {Array<number|string>} attendedUserIds
 * @param {Array<number|string>} [hiddenUserIds]
 * @returns {number[]}
 */
export function resolveActivityReportTableUserIds(
  attendanceStatus,
  scopeUserIds,
  attendedUserIds,
  hiddenUserIds = [],
) {
  if (isNotAttendedActivityReport(attendanceStatus)) {
    const missing = missingActivityUserIds(scopeUserIds, attendedUserIds);
    return excludeHiddenActivityReportUserIds(missing, hiddenUserIds);
  }
  const seen = new Set();
  const ids = [];
  for (const raw of attendedUserIds || []) {
    const id = Number(raw);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  // Hidden members are removed from both Posted and Not Posted tables.
  return excludeHiddenActivityReportUserIds(ids, hiddenUserIds);
}
