import { getMysqlClient } from '../../../utils/mysqlClient.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import {
  resolveRequestedDateYmd,
  todayInTimezone,
  shiftDateYmd,
  IANA_IST,
} from '../../../shared/lib/datetime/index.js';
import logger from '../../../shared/lib/logger.js';
import { resolveSponsorAndIdealCoachForMembers } from '../../../utils/sponsorCoachResolution.js';
import { filterPublicAggregateUsers } from '../../../features/user/domain/aggregate-eligibility.rules.js';
import { cache } from '../../../utils/cache.js';
import {
  loadReportingContextForCoach,
  collectVisibleHierarchyUsers,
} from '../../../utils/reportingHierarchyService.js';
import { isActiveTeamStatus } from '../../../utils/teamHierarchyBuilder.js';
import {
  aggregateWellnessWindowScores,
  rankWellnessLeaderboardEntries,
  resolveWellnessLeaderboardWindowDays,
} from '../../../utils/wellnessScoreLeaderboard.js';
import { computeDailyScoreForDate } from '../../../features/wellness-score/api/daily-score.handler.js';
import { resolveLeaderboardViewerId } from '../../../utils/leaderboardViewer.js';
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import {
  filterLeaderboardAllowedIdsByLabel,
  parseOptionalLeaderboardLabelId,
} from '../../../features/leaderboard/domain/leaderboardLabelFilter.js';
import { cashfreeCheckoutMode } from '../../../features/payments/domain/premium.rules.js';
import { attachPremiumFlags } from '../../../features/payments/data/premium.repository.js';

const LEADERBOARD_CACHE_TTL_MS = 15 * 1000;

/** PostgREST `.in()` URL limit — batch score lookups for large allowed sets. */
const SCORE_LOOKUP_CHUNK = 150;

/**
 * Hierarchy-scoped Wellness Score Leaderboard — top performers for today's IST score.
 * Reads persisted rows from wellness_score_daily_table (not discipline %).
 *
 * Order of work (must NOT global-top then filter):
 *   logged-in user → allowed hierarchy → app users (Active + public-aggregate) →
 *   existing scores → sort → Top N.
 *
 * Ranking (days omitted / 1 / invalid / >30): wellness % desc, then total_earned.
 * Ranking (days=2..30): summed earned over that many IST days ending on scoreDate,
 * then wellness % of that sum. A day with no row adds 0/0.
 * Equal scores share the same rank. Display order: Rank 1 → Rank N (best first).
 * Missing `days` stays on today's board so already released apps are unchanged.
 * days=10 keeps the released Last-10 behaviour; days=2..30 is additive for new UI.
 */
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Cache-Control, Pragma');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ success: false, message: 'Method not allowed' });
    return;
  }

  if (!isEnabled('ff.wellness-score-sheet')) {
    return res.status(200).json({ success: true, data: [], topN: 0, message: 'Feature disabled' });
  }

  try {
    const db = getMysqlClient();
    const topN = Math.min(parseInt(req.query.topN, 10) || 10, 10);
    // Missing / 1 / invalid / >10 → today (released apps + reject 11+ day windows).
    const windowDays = resolveWellnessLeaderboardWindowDays(req.query.days);
    const viewerUserId = await resolveLeaderboardViewerId({
      userId: req.query.userId,
      email: req.query.email,
    });
    // Optional: Activity Report label (coach). Missing → legacy full hierarchy Top N.
    const labelId = parseOptionalLeaderboardLabelId(req.query.labelId);
    const scoreDate = req.query.date
      ? resolveRequestedDateYmd(req.query.date, IANA_IST)
      : todayInTimezone(IANA_IST);
    const scoreDateStart = windowDays === 1
      ? scoreDate
      : shiftDateYmd(scoreDate, -(windowDays - 1), IANA_IST);

    if (!viewerUserId) {
      return res.status(200).json({
        success: true,
        data: [],
        topN,
        scoreDate,
        scoreDateStart,
        scoreDateEnd: scoreDate,
        windowDays,
        message: 'userId is required',
      });
    }

    const cacheKey = `lb:hierarchy:wellness:v5:${viewerUserId}:${topN}:${scoreDate}:d${windowDays}:l${labelId || 0}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.status(200).json(cached);
    }

    logger.debug(`[WELLNESS-LB] Top ${topN} for ${scoreDateStart}..${scoreDate} days=${windowDays} viewer=${viewerUserId}`);

    // Indexed subtree: viewer + ancestors (people only) + own downline + co-coach peers.
    // Does not scan team_table and does not load other branches under an upline.
    const context = await loadReportingContextForCoach(db, viewerUserId);
    const visibleUsers = collectVisibleHierarchyUsers(viewerUserId, context);

    // Only trust the hierarchy-scoped visible list.
    // This prevents leaking peer-descendants via indexed subtree load.
    const visibleById = new Map(
      visibleUsers.map((u) => [Number(u.UserId), u]),
    );

    // Active + public-aggregate. Prod hides other developers from Home Top 10;
    // local NODE_ENV=development keeps them visible for QA. Self still allowed.
    const appUsers = filterPublicAggregateUsers(
      [...visibleById.values()].filter((u) => isActiveTeamStatus(u.Status)),
      { viewerUserId, publicLeaderboard: true },
    );

    const hierarchyIds = appUsers
      .map((u) => Number(u.UserId))
      .filter((id) => Number.isFinite(id) && id > 0);

    let allowedIds;
    try {
      allowedIds = await filterLeaderboardAllowedIdsByLabel({
        viewerUserId,
        allowedIds: hierarchyIds,
        labelId,
      });
    } catch (err) {
      if (err instanceof ValidationError) {
        return res.status(err.status || 400).json({
          success: false,
          message: err.message,
          topN,
          scoreDate,
          scoreDateStart,
          scoreDateEnd: scoreDate,
          windowDays,
          labelId,
        });
      }
      throw err;
    }

    if (allowedIds.length === 0) {
      return res.status(200).json({
        success: true,
        data: [],
        topN,
        scoreDate,
        scoreDateStart,
        scoreDateEnd: scoreDate,
        windowDays,
        labelId,
        message: labelId
          ? 'No allowed users in selected label'
          : 'No allowed users in hierarchy',
      });
    }

    const allowedSet = new Set(allowedIds);
    const labelScopedUsers = appUsers.filter((u) => allowedSet.has(Number(u.UserId)));

    let scores = await fetchScoresForUsers(db, allowedIds, {
      scoreDate,
      startDate: windowDays === 1 ? null : scoreDateStart,
      endDate: windowDays === 1 ? null : scoreDate,
    });

    // Keep the viewer's row in sync with Home (/daily). Missing OR stale
    // snapshots used to leave you off Top 10 while the card already showed
    // the live score (persist can lag or fail without blocking /daily).
    const VIEWER_SCORE_MAX_AGE_MS = 20 * 1000;
    if (allowedIds.includes(viewerUserId)) {
      const viewerRow = scores.find((row) => (
        Number(row.user_id) === viewerUserId
        && (windowDays === 1 || String(row.score_date || '').slice(0, 10) === scoreDate)
      ));
      const computedAtMs = viewerRow?.computed_at
        ? Date.parse(viewerRow.computed_at)
        : NaN;
      const viewerStale =
        !viewerRow
        || !Number.isFinite(computedAtMs)
        || Date.now() - computedAtMs > VIEWER_SCORE_MAX_AGE_MS;
      if (viewerStale) {
        try {
          await computeDailyScoreForDate({ userId: viewerUserId, date: scoreDate });
          scores = await fetchScoresForUsers(db, allowedIds, {
            scoreDate,
            startDate: windowDays === 1 ? null : scoreDateStart,
            endDate: windowDays === 1 ? null : scoreDate,
          });
        } catch (computeErr) {
          logger.debug('[WELLNESS-LB] Viewer score compute skipped', {
            err: computeErr.message,
          });
        }
      }
    }

    if (!scores.length) {
      return res.status(200).json({
        success: true,
        data: [],
        topN,
        scoreDate,
        scoreDateStart,
        scoreDateEnd: scoreDate,
        windowDays,
        message: windowDays === 1
          ? 'No wellness scores for today'
          : `No wellness scores in the last ${windowDays} days`,
      });
    }

    const activeMap = new Map(labelScopedUsers.map((u) => [Number(u.UserId), u]));
    const candidates = windowDays === 1
      ? candidatesFromSingleDay(activeMap, scores, windowDays)
      : candidatesFromWindow(activeMap, scores, windowDays);

    const ranked = rankWellnessLeaderboardEntries(
      candidates,
      topN,
      windowDays === 1 ? undefined : { orderBy: 'earned' },
    );

    const sponsorByUser = await resolveSponsorAndIdealCoachForMembers(
      ranked.map((entry) => {
        const user = activeMap.get(Number(entry.userId));
        return { userId: entry.userId, coachId: user?.CoachId };
      }),
    );

    const withSponsors = ranked.map((entry) => {
      const resolved = sponsorByUser.get(String(entry.userId));
      const sponsorName = resolved?.sponsorName || null;
      return {
        ...entry,
        coachName: sponsorName || 'No Sponsor',
        sponsorName: sponsorName || 'No Sponsor',
        idealCoachId: resolved?.idealCoachId || null,
        idealCoachName: resolved?.idealCoachName || null,
      };
    });

    const withPremium = await attachPremiumFlags(withSponsors, {
      mode: cashfreeCheckoutMode(process.env.CASHFREE_ENV || 'sandbox'),
    });

    const payload = {
      success: true,
      data: withPremium,
      topN,
      labelId,
      scoreDate,
      scoreDateStart,
      scoreDateEnd: scoreDate,
      windowDays,
      totalEligible: candidates.length,
    };
    cache.set(cacheKey, payload, LEADERBOARD_CACHE_TTL_MS);
    res.setHeader('X-Cache', 'MISS');
    return res.status(200).json(payload);
  } catch (error) {
    logger.error('[WELLNESS-LB] Error', { err: error.message });
    res.status(500).json({
      success: false,
      message: 'Failed to calculate wellness score leaderboard',
      error: error.message,
    });
  }
}

/**
 * Determine the configured daily max score from the retrieved score rows.
 * Defaults to 1000 if not present or lower.
 * @param {Array<object>} scores
 * @returns {number}
 */
function resolveDailyMaxPossible(scores) {
  // Most common stored total_possible (current config). Do NOT use max(): one
  // stale row from an old 3500-point config made every member's % wrong.
  const counts = new Map();
  for (const s of scores || []) {
    const p = Number(s?.total_possible) || 0;
    if (p > 0) counts.set(p, (counts.get(p) || 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && value > best)) {
      best = value;
      bestCount = count;
    }
  }
  return best > 0 ? best : 1000;
}

/**
 * @param {Map<number, object>} activeMap
 * @param {Array<object>} scores
 * @param {number} [windowDays=1]
 */
function candidatesFromSingleDay(activeMap, scores, windowDays = 1) {
  const scoreByUser = new Map();
  for (const row of scores) {
    const uid = Number(row.user_id);
    if (!scoreByUser.has(uid)) scoreByUser.set(uid, row);
  }

  const dailyPossible = resolveDailyMaxPossible(scores);

  const candidates = [];
  for (const [uid, row] of scoreByUser) {
    const user = activeMap.get(uid);
    if (!user) continue;
    const earned = Number(row.total_earned) || 0;
    // Each member's own day max (their row's total_possible). Fallback = config total.
    const rowPossible = Number(row.total_possible) > 0 ? Number(row.total_possible) : dailyPossible;
    const possible = Math.max(1, Number(windowDays) || 1) * rowPossible;
    const pct = possible > 0
      ? Math.round((earned / possible) * 100)
      : (Number(row.percentage) || 0);
    candidates.push(toCandidate(user, {
      wellnessPercentage: pct,
      totalEarned: earned,
      totalPossible: possible,
    }));
  }
  return candidates;
}

/**
 * @param {Map<number, object>} activeMap
 * @param {Array<object>} scores
 * @param {number} windowDays
 */
function candidatesFromWindow(activeMap, scores, windowDays) {
  const dailyPossible = resolveDailyMaxPossible(scores);
  const totalsByUser = aggregateWellnessWindowScores(scores, windowDays, dailyPossible);
  const candidates = [];
  for (const [uid, totals] of totalsByUser) {
    const user = activeMap.get(uid);
    if (!user) continue;
    candidates.push(toCandidate(user, totals));
  }
  return candidates;
}

function toCandidate(user, totals) {
  return {
    userId: user.UserId,
    userName: user.UserName || 'Unknown',
    email: user.Email,
    coachName: 'No Sponsor',
    sponsorName: 'No Sponsor',
    idealCoachId: null,
    idealCoachName: null,
    profileImage: null,
    wellnessPercentage: totals.wellnessPercentage,
    totalEarned: totals.totalEarned,
    totalPossible: totals.totalPossible,
  };
}

/**
 * @param {object} db
 * @param {number[]} userIds
 * @param {{ scoreDate: string, startDate: string|null, endDate: string|null }} range
 * @returns {Promise<Array<{ user_id: number, score_date: string, percentage: number, total_earned: number, total_possible: number, computed_at: string }>>}
 */
async function fetchScoresForUsers(db, userIds, range) {
  const rows = [];
  for (let i = 0; i < userIds.length; i += SCORE_LOOKUP_CHUNK) {
    const chunk = userIds.slice(i, i + SCORE_LOOKUP_CHUNK);
    let query = db
      .from('wellness_score_daily_table')
      .select('user_id, score_date, percentage, total_earned, total_possible, computed_at')
      .in('user_id', chunk);
    if (range.startDate && range.endDate) {
      query = query.gte('score_date', range.startDate).lte('score_date', range.endDate);
    } else {
      query = query.eq('score_date', range.scoreDate);
    }
    const { data, error } = await query;
    if (error) throw error;
    if (data?.length) rows.push(...data);
  }
  return rows;
}
