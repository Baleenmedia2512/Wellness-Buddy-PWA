import { getMysqlClient } from '../../../utils/mysqlClient.js';
import { getPrisma } from '../../../shared/lib/prisma.js';
import logger from '../../../shared/lib/logger.js';
import { nowUtc } from '../../../shared/lib/datetime/index.js';
import { bustRaceLeaderboardCaches } from '../../../utils/cache.js';
import { filterEducationLogsOnly } from '../domain/education-log.helpers.js';
import {
  computeNextShareBaseline,
  formatShareBaselineState,
  normalizeShareEarned,
} from '../domain/share-baseline.js';
import {
  applyDayFilterWidened,
  applyBeforeDayFilter,
} from '../../../shared/lib/datetime/applyDayFilter.js';
import { IANA_IST, filterRowsByCalendarDay } from '../../../shared/lib/datetime/index.js';

function parseUserId(userId) {
  const uid = Number.parseInt(String(userId), 10);
  return Number.isFinite(uid) && uid > 0 ? uid : null;
}

export async function getLatestConfig() {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('wellness_score_config_table')
    .select('id, parameters, updated_at, updated_by_user_id')
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.error('[wellness-score.repo] config fetch failed', { err: error.message });
    return null;
  }
  return data;
}

/**
 * Daily score scoring path: a DB error must NOT look like "no config row",
 * otherwise the code default (3500 pts) gets persisted as total_possible.
 * Returns null only when the table is genuinely empty.
 */
export async function getLatestConfigOrThrow() {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('wellness_score_config_table')
    .select('id, parameters, updated_at, updated_by_user_id')
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logger.error('[wellness-score.repo] config fetch failed (scoring)', { err: error.message });
    throw error;
  }
  return data ?? null;
}

export async function insertConfig({ parameters, updatedByUserId }) {
  const db = getMysqlClient();
  const now = nowUtc();
  const { data, error } = await db
    .from('wellness_score_config_table')
    .insert({
      parameters,
      updated_at: now,
      updated_by_user_id: updatedByUserId ?? null,
    })
    .select('id, parameters, updated_at, updated_by_user_id')
    .single();
  if (error) throw error;
  return data;
}

export async function getEducationLogsForDate(userId, date, timezoneIana = IANA_IST) {
  const uid = parseUserId(userId);
  if (!uid) return [];
  const db = getMysqlClient();
  let query = db
    .from('education_logs_table')
    .select('"CreatedAt", "Topic", "Platform"')
    .eq('"UserId"', uid)
    .or('IsDeleted.is.null,IsDeleted.eq.0');
  query = applyDayFilterWidened(query, 'CreatedAt', date, timezoneIana);
  const { data, error } = await query;
  if (error) {
    logger.error('[wellness-score.repo] education logs failed', { userId: uid, date, err: error.message });
    return [];
  }
  const dayRows = filterRowsByCalendarDay(data || [], date, timezoneIana, 'CreatedAt');
  return filterEducationLogsOnly(dayRows);
}

export async function getWeightRecordsForDate(userId, date, timezoneIana = IANA_IST) {
  const uid = parseUserId(userId);
  if (!uid) return [];
  const db = getMysqlClient();
  let query = db
    .from('weight_records_table')
    .select('Weight, CreatedAt')
    .eq('UserId', uid)
    .or('IsDeleted.is.null,IsDeleted.eq.0,IsDeleted.eq.false');
  query = applyDayFilterWidened(query, 'CreatedAt', date, timezoneIana);
  const { data, error } = await query;
  if (error) {
    logger.error('[wellness-score.repo] weight records failed', { userId: uid, date, err: error.message });
    return [];
  }
  return filterRowsByCalendarDay(data || [], date, timezoneIana, 'CreatedAt');
}

export async function getPreviousWeightBeforeDate(userId, date, timezoneIana = IANA_IST) {
  const uid = parseUserId(userId);
  if (!uid) return null;
  const db = getMysqlClient();
  let query = db
    .from('weight_records_table')
    .select('Weight, CreatedAt')
    .eq('UserId', uid)
    .or('IsDeleted.is.null,IsDeleted.eq.0,IsDeleted.eq.false');
  query = applyBeforeDayFilter(query, 'CreatedAt', date, timezoneIana);
  const { data, error } = await query
    .order('CreatedAt', { ascending: false })
    .limit(1);
  if (error) {
    logger.error('[wellness-score.repo] previous weight failed', { userId: uid, date, err: error.message });
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

export async function upsertDailyScore({
  userId,
  scoreDate,
  totalEarned,
  totalPossible,
  percentage,
  goalMode,
  parameters,
}) {
  const uid = parseUserId(userId);
  if (!uid) return null;
  const db = getMysqlClient();
  const now = nowUtc();
  const row = {
    user_id: uid,
    score_date: scoreDate,
    total_earned: Math.max(0, Number(totalEarned) || 0),
    total_possible: Math.max(0, Number(totalPossible) || 0),
    percentage: Math.max(0, Math.min(100, Number(percentage) || 0)),
    goal_mode: goalMode || 'loss',
    parameters: parameters || [],
    computed_at: now,
  };
  const { data, error } = await db
    .from('wellness_score_daily_table')
    .upsert(row, { onConflict: 'user_id,score_date' })
    .select('user_id, score_date, total_earned, total_possible, percentage, goal_mode, parameters, computed_at')
    .single();
  if (error) {
    logger.error('[wellness-score.repo] daily score upsert failed', {
      userId: uid,
      scoreDate,
      err: error.message,
    });
    return null;
  }
  bustRaceLeaderboardCaches();
  return data;
}

export async function getStoredScoresInRange(userId, startDate, endDate) {
  const uid = parseUserId(userId);
  if (!uid) return [];
  const db = getMysqlClient();
  const { data, error } = await db
    .from('wellness_score_daily_table')
    .select('score_date, total_earned, total_possible, percentage, goal_mode, parameters, computed_at')
    .eq('user_id', uid)
    .gte('score_date', startDate)
    .lte('score_date', endDate)
    .order('score_date', { ascending: true });
  if (error) {
    logger.error('[wellness-score.repo] daily score range fetch failed', {
      userId: uid,
      startDate,
      endDate,
      err: error.message,
    });
    return [];
  }
  return data || [];
}

let shareBaselineSchemaPromise = null;

async function ensureShareBaselineColumns() {
  if (!shareBaselineSchemaPromise) {
    shareBaselineSchemaPromise = (async () => {
      const prisma = getPrisma();
      const alters = [
        'ALTER TABLE wellness_score_daily_table ADD COLUMN last_shared_earned INT NULL',
        'ALTER TABLE wellness_score_daily_table ADD COLUMN prev_shared_earned INT NULL',
        'ALTER TABLE wellness_score_daily_table ADD COLUMN shared_at DATETIME NULL',
      ];
      for (const sql of alters) {
        try {
          await prisma.$executeRawUnsafe(sql);
        } catch (err) {
          if (!/Duplicate column|1060/i.test(String(err?.message || ''))) {
            throw err;
          }
        }
      }
      return true;
    })().catch((err) => {
      shareBaselineSchemaPromise = null;
      logger.warn('[wellness-score.repo] share baseline schema check skipped', {
        err: err?.message || String(err),
      });
      return false;
    });
  }
  return shareBaselineSchemaPromise;
}

export async function getDailyShareBaseline(userId, scoreDate) {
  const uid = parseUserId(userId);
  if (!uid || !scoreDate) return null;
  const ready = await ensureShareBaselineColumns();
  if (!ready) return null;
  try {
    const rows = await getPrisma().$transaction(async (tx) => {
      await tx.$executeRawUnsafe("SET time_zone = '+00:00'");
      return tx.$queryRawUnsafe(
        `SELECT last_shared_earned, prev_shared_earned, shared_at
         FROM wellness_score_daily_table
         WHERE user_id = ? AND score_date = ?
         LIMIT 1`,
        uid,
        scoreDate,
      );
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return null;
    return formatShareBaselineState({
      ymd: scoreDate,
      lastSharedEarned: row.last_shared_earned,
      prevSharedEarned: row.prev_shared_earned,
      sharedAt: row.shared_at,
    });
  } catch (err) {
    logger.warn('[wellness-score.repo] share baseline read failed', {
      userId: uid,
      scoreDate,
      err: err?.message || String(err),
    });
    return null;
  }
}

export async function recordDailyShareBaseline({ userId, scoreDate, earned }) {
  const uid = parseUserId(userId);
  const currentEarned = normalizeShareEarned(earned);
  if (!uid || !scoreDate || currentEarned == null) return null;
  const ready = await ensureShareBaselineColumns();
  if (!ready) return null;

  const now = new Date();
  return getPrisma().$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET time_zone = '+00:00'");
    const rows = await tx.$queryRawUnsafe(
      `SELECT id, last_shared_earned, prev_shared_earned, shared_at
       FROM wellness_score_daily_table
       WHERE user_id = ? AND score_date = ?
       LIMIT 1
       FOR UPDATE`,
      uid,
      scoreDate,
    );
    const existing = Array.isArray(rows) ? rows[0] : null;
    const next = computeNextShareBaseline({
      existingLast: existing?.last_shared_earned ?? null,
      existingPrev: existing?.prev_shared_earned ?? null,
      earned: currentEarned,
    });

    if (existing) {
      if (!next.changed) {
        return formatShareBaselineState({
          ymd: scoreDate,
          lastSharedEarned: existing.last_shared_earned,
          prevSharedEarned: existing.prev_shared_earned,
          sharedAt: existing.shared_at,
        });
      }
      await tx.$executeRawUnsafe(
        `UPDATE wellness_score_daily_table
         SET last_shared_earned = ?, prev_shared_earned = ?, shared_at = ?
         WHERE id = ?`,
        next.last,
        next.prev,
        now,
        existing.id,
      );
      return formatShareBaselineState({
        ymd: scoreDate,
        lastSharedEarned: next.last,
        prevSharedEarned: next.prev,
        sharedAt: now,
      });
    }

    await tx.$executeRawUnsafe(
      `INSERT INTO wellness_score_daily_table (
         user_id, score_date, total_earned, total_possible, percentage,
         goal_mode, parameters, computed_at, last_shared_earned, prev_shared_earned, shared_at
       ) VALUES (?, ?, ?, 0, 0, 'loss', '[]', ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         prev_shared_earned = IF(last_shared_earned IS NULL OR last_shared_earned = VALUES(last_shared_earned), prev_shared_earned, last_shared_earned),
         last_shared_earned = VALUES(last_shared_earned),
         shared_at = VALUES(shared_at)`,
      uid,
      scoreDate,
      currentEarned,
      now,
      next.last,
      next.prev,
      now,
    );
    return formatShareBaselineState({
      ymd: scoreDate,
      lastSharedEarned: next.last,
      prevSharedEarned: next.prev,
      sharedAt: now,
    });
  });
}
