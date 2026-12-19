/**
 * Reports → Gauges, one week Mon–Sun: a page of member cards, each with that
 * member's own Invites / Day 1–3 / Registered per day. Direct or Full team;
 * search narrows by name. Members who entered numbers this week come first.
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { cache } from '../../utils/cache.js';
import logger from '../../shared/lib/logger.js';
import { getCoachMember, getFullTeamMembers } from './reports.repository.js';
import {
  findGaugesRowsInWeek,
  findUsersWithGaugesInWeek,
  resolveGaugesReportWeek,
} from '../gauges/gauges.service.js';
import {
  buildGaugesMemberCards,
  normalizeGaugesReportPage,
  normalizeGaugesReportScope,
  orderGaugesReportMembers,
  pageGaugesReportMembers,
  selectGaugesReportMembers,
} from './domain/gauges-report.js';

const MAX_SEARCH_LENGTH = 80;

/**
 * The team roster takes seconds to build cold. Reuse it across Direct/Full
 * toggles, weeks, pages and searches: fresh for 1 min, then served stale (up to
 * 15 min) while one background reload refreshes it.
 */
const ROSTER_FRESH_MS = 60_000;
const ROSTER_MAX_AGE_MS = 15 * 60_000;
const ROSTER_CACHE_PREFIX = 'reports:gauges-roster:v3:';
const rosterReloads = new Map();

function reloadRoster(coachId) {
  if (rosterReloads.has(coachId)) return rosterReloads.get(coachId);
  const promise = Promise.all([getFullTeamMembers(coachId), getCoachMember(coachId)])
    .then(([{ rawMembers }, coachRow]) => {
      const roster = {
        rawMembers,
        self: { UserId: coachId, UserName: coachRow?.UserName || 'You' },
        loadedAt: Date.now(),
      };
      cache.set(`${ROSTER_CACHE_PREFIX}${coachId}`, roster, ROSTER_MAX_AGE_MS);
      return roster;
    })
    .finally(() => rosterReloads.delete(coachId));
  rosterReloads.set(coachId, promise);
  return promise;
}

async function loadRoster(coachId) {
  const cached = cache.get(`${ROSTER_CACHE_PREFIX}${coachId}`);
  if (!cached) return reloadRoster(coachId);
  if (Date.now() - cached.loadedAt > ROSTER_FRESH_MS) {
    reloadRoster(coachId).catch((error) => {
      logger.warn('[reports/gauges] background roster reload failed', {
        coachId,
        message: error?.message || String(error),
      });
    });
  }
  return cached;
}

/**
 * GET /api/reports/gauges-report
 * @param {{ coachId?: unknown, weekStart?: unknown, scope?: unknown, search?: unknown, page?: unknown, limit?: unknown }} rawQuery
 */
export async function getGaugesTeamReport(rawQuery) {
  const coachId = parseInt(rawQuery?.coachId, 10);
  if (!coachId || Number.isNaN(coachId) || coachId <= 0) {
    throw new ValidationError(400, 'coachId must be a positive integer');
  }
  const scope = normalizeGaugesReportScope(rawQuery?.scope);
  const search = typeof rawQuery?.search === 'string'
    ? rawQuery.search.trim().slice(0, MAX_SEARCH_LENGTH)
    : '';
  const paging = normalizeGaugesReportPage(rawQuery);
  const week = resolveGaugesReportWeek(
    typeof rawQuery?.weekStart === 'string' ? rawQuery.weekStart : null,
  );

  const { rawMembers, self } = await loadRoster(coachId);
  const { selected, counts } = selectGaugesReportMembers(rawMembers, scope, search, self);
  const enteredIds = await findUsersWithGaugesInWeek(selected.map((m) => m.UserId), week);
  const ordered = orderGaugesReportMembers(selected, enteredIds);
  const pageResult = pageGaugesReportMembers(ordered, paging);
  const rows = await findGaugesRowsInWeek(pageResult.items.map((m) => m.UserId), week);

  return {
    httpStatus: 200,
    body: {
      success: true,
      data: {
        weekStart: week.weekStart,
        weekEnd: week.weekEnd,
        today: week.today,
        hasNextWeek: week.hasNextWeek,
        scope,
        search,
        counts: { ...counts, entered: enteredIds.size },
        page: pageResult.page,
        limit: pageResult.limit,
        totalMembers: pageResult.total,
        hasNextPage: pageResult.hasNextPage,
        members: buildGaugesMemberCards({
          members: pageResult.items,
          dates: week.dates,
          todayYmd: week.today,
          rows,
        }),
      },
    },
  };
}
