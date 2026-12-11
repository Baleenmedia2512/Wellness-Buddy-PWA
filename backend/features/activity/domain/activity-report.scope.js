/**
 * Resolve Activity Report audience by team scope (mine / direct / full).
 *
 * Active downline via indexed reporting hierarchy (matches Ideal Weight / Reports).
 * Sponsor / Co-Sponsor leads keep Mine/Direct/Full UI even with 0 own members
 * (shared-team partner roster may still populate).
 *
 * Direct Team includes the viewer (level 0) so coaches stay visible after the
 * Activity Report UI drops the Mine option (labels feature). Legacy clients
 * may still request mine.
 */
import { getMysqlClient } from '../../../utils/mysqlClient.js';
import { resolveLeadSeatForUser } from '../../../utils/coachTeamSeats.js';
import {
  buildActivityReportCoachScope,
  selfActivityReportMemberMeta,
} from './activity-report.hierarchy.js';
import { mergeViewerIntoDirectTeamIds } from './activity-report.labels.js';

export const TEAM_SCOPES = Object.freeze({
  MINE: 'mine',
  DIRECT: 'direct',
  FULL: 'full',
});

/**
 * @param {string} teamScope
 * @returns {string}
 */
export function normalizeTeamScope(teamScope) {
  const scope = String(teamScope || TEAM_SCOPES.FULL).toLowerCase();
  if (scope === TEAM_SCOPES.MINE || scope === TEAM_SCOPES.DIRECT || scope === TEAM_SCOPES.FULL) {
    return scope;
  }
  return TEAM_SCOPES.FULL;
}

/**
 * Full Team includes the viewer (level 0) plus every Active downline.
 * @param {number} userId
 * @param {Array<number|string>} fullIds
 * @returns {number[]}
 */
export function mergeViewerIntoFullTeamIds(userId, fullIds = []) {
  const rootId = Number(userId);
  const downline = (Array.isArray(fullIds) ? fullIds : [])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id !== rootId);
  if (!Number.isFinite(rootId)) return downline;
  return [rootId, ...downline];
}

function buildTeamScopeCounts(directIds, fullIds, { isSharedLead = false, includeViewerInDirect = true } = {}) {
  const hasRoster = directIds.length > 0 || fullIds.length > 0;
  const hasTeam = hasRoster || isSharedLead;
  const directCount = includeViewerInDirect
    ? (hasTeam ? directIds.length + 1 : 0)
    : directIds.length;
  return {
    mine: 1,
    direct: directCount,
    // Full Team badge = viewer (level 0) + Active downline.
    full: hasTeam ? fullIds.length + 1 : 0,
    hasTeam,
  };
}

/**
 * Coach / upline / admin — same dual-coaching tree (Active downline only).
 */
async function resolveTeamScope(userId) {
  const db = getMysqlClient();
  const [{ directIds, fullIds, qrSharedSponsorIds, memberMeta }, seat] = await Promise.all([
    buildActivityReportCoachScope(userId),
    resolveLeadSeatForUser(db, userId),
  ]);
  const isSharedLead = seat.seat === 'sponsor' || seat.seat === 'co-sponsor';
  return {
    directIds,
    fullIds,
    qrSharedSponsorIds: qrSharedSponsorIds || [],
    memberMeta,
    teamScopeCounts: buildTeamScopeCounts(directIds, fullIds, { isSharedLead }),
  };
}

/**
 * User IDs whose activity rows belong in the report for the selected scope.
 *
 * @param {{ userId: number, role: string, teamScope?: string }} params
 * @returns {Promise<{
 *   userIds: number[],
 *   teamScope: string,
 *   teamScopeCounts: object,
 *   qrSharedSponsorIds: number[],
 *   memberMeta: { levelByUserId: Map<number, number>, memberTypeByUserId: Map<number, string> },
 * }>}
 */
export async function resolveActivityReportUserIds({ userId, role, teamScope }) {
  let scope = normalizeTeamScope(teamScope);

  if (role === 'member') {
    return {
      userIds: [userId],
      teamScope: TEAM_SCOPES.MINE,
      teamScopeCounts: { mine: 1, direct: 0, full: 0, hasTeam: false },
      qrSharedSponsorIds: [],
      memberMeta: selfActivityReportMemberMeta(userId),
    };
  }

  const {
    directIds, fullIds, teamScopeCounts, qrSharedSponsorIds, memberMeta,
  } = await resolveTeamScope(userId);

  if (!teamScopeCounts.hasTeam) {
    scope = TEAM_SCOPES.MINE;
  }

  if (scope === TEAM_SCOPES.MINE) {
    return {
      userIds: [userId], teamScope: scope, teamScopeCounts, qrSharedSponsorIds, memberMeta,
    };
  }

  if (scope === TEAM_SCOPES.DIRECT) {
    return {
      userIds: mergeViewerIntoDirectTeamIds(userId, directIds),
      teamScope: scope,
      teamScopeCounts,
      qrSharedSponsorIds,
      memberMeta,
    };
  }

  return {
    userIds: mergeViewerIntoFullTeamIds(userId, fullIds),
    teamScope: scope,
    teamScopeCounts,
    qrSharedSponsorIds,
    memberMeta,
  };
}
