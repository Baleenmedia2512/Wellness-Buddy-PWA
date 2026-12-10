/**
 * Optional Activity Report label filter for hierarchy Top-N leaderboards.
 * Missing / invalid labelId → no filter (released clients unchanged).
 */
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import {
  applyActivityReportLabelFilter,
  resolveActivityReportLabelMemberIdsForViewer,
} from '../../activity/activity-report-labels.service.js';

/**
 * @param {unknown} raw
 * @returns {number|null}
 */
export function parseOptionalLeaderboardLabelId(raw) {
  if (raw == null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) return null;
  return id;
}

/**
 * Intersect hierarchy-allowed user IDs with an Activity Report label membership.
 * When labels flag is OFF or labelId is null → returns allowedIds unchanged.
 *
 * @param {{
 *   viewerUserId: number,
 *   allowedIds: Array<number|string>,
 *   labelId?: number|null,
 * }} args
 * @returns {Promise<number[]>}
 */
export async function filterLeaderboardAllowedIdsByLabel({
  viewerUserId,
  allowedIds,
  labelId = null,
}) {
  if (labelId == null) return applyActivityReportLabelFilter(allowedIds, null);
  if (!isEnabled('ff.activity-report-labels')) {
    return applyActivityReportLabelFilter(allowedIds, null);
  }

  const memberIds = await resolveActivityReportLabelMemberIdsForViewer({
    viewerUserId,
    labelId,
  });
  return applyActivityReportLabelFilter(allowedIds, memberIds);
}
