/**
 * Activity Report Labels — pure domain helpers.
 * Labels are coach/co-coach seat-scoped groups (not global user flags).
 */

export const ACTIVITY_REPORT_LABEL_NAME_MAX = 25;
export const ACTIVITY_REPORT_LABEL_MAX_MEMBERS = 500;

/**
 * Stable share key for Sponsor ↔ Co-Sponsor.
 * Prefer coach_teams TeamId; fall back to personal user key for solo coaches.
 *
 * @param {{ teamId?: string|null, userId?: number|string|null }} args
 * @returns {string}
 */
export function buildActivityReportLabelPartnerKey({ teamId = null, userId = null } = {}) {
  const tid = teamId != null ? String(teamId).trim().toUpperCase() : '';
  if (tid) return `team:${tid}`;
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw new Error('userId is required when teamId is missing');
  }
  return `user:${uid}`;
}

/**
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeActivityReportLabelName(name) {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

/**
 * @param {unknown} name
 * @returns {{ ok: true, name: string }|{ ok: false, message: string }}
 */
export function validateActivityReportLabelName(name) {
  const normalized = normalizeActivityReportLabelName(name);
  if (!normalized) {
    return { ok: false, message: 'Label name is required' };
  }
  if (normalized.length > ACTIVITY_REPORT_LABEL_NAME_MAX) {
    return {
      ok: false,
      message: `Label name must be at most ${ACTIVITY_REPORT_LABEL_NAME_MAX} characters`,
    };
  }
  return { ok: true, name: normalized };
}

/**
 * @param {unknown} memberIds
 * @returns {number[]}
 */
export function normalizeActivityReportLabelMemberIds(memberIds) {
  const raw = Array.isArray(memberIds) ? memberIds : [];
  const unique = new Set();
  for (const value of raw) {
    const id = Number(value);
    if (Number.isFinite(id) && id > 0) unique.add(id);
  }
  return [...unique];
}

/**
 * Intersect team-scope user IDs with an optional label member set.
 * Null/undefined labelMemberIds → no extra filter (current behaviour).
 *
 * @param {Array<number|string>} scopeUserIds
 * @param {Array<number|string>|null|undefined} labelMemberIds
 * @returns {number[]}
 */
export function intersectActivityReportUserIdsWithLabel(scopeUserIds, labelMemberIds) {
  const scope = (Array.isArray(scopeUserIds) ? scopeUserIds : [])
    .map(Number)
    .filter((id) => Number.isFinite(id) && id > 0);

  if (labelMemberIds == null) return scope;

  const allowed = new Set(
    (Array.isArray(labelMemberIds) ? labelMemberIds : [])
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0),
  );
  return scope.filter((id) => allowed.has(id));
}

/**
 * Merge viewer into Direct Team so coaches remain visible after Mine is removed from UI.
 *
 * @param {number|string} userId
 * @param {Array<number|string>} directIds
 * @returns {number[]}
 */
export function mergeViewerIntoDirectTeamIds(userId, directIds = []) {
  const rootId = Number(userId);
  const downline = (Array.isArray(directIds) ? directIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id !== rootId);
  if (!Number.isFinite(rootId) || rootId <= 0) return downline;
  return [rootId, ...downline];
}
