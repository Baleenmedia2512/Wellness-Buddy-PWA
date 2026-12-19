/**
 * Gauges repository — `gauges_daily_table` (one row per user per business date).
 */
import { getPrisma } from '../../../shared/lib/prisma.js';
import logger from '../../../shared/lib/logger.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS gauges_daily_table (
  Id          BIGINT   NOT NULL AUTO_INCREMENT,
  UserId      BIGINT   NOT NULL,
  EntryDate   DATE     NOT NULL,
  Invites     INT      NULL,
  Day1        INT      NULL,
  Day2        INT      NULL,
  Day3        INT      NULL,
  Registered  INT      NULL,
  CreatedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UpdatedAt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  UNIQUE KEY uq_gauges_user_date (UserId, EntryDate)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let ensurePromise = null;

async function ensureTable() {
  if (!ensurePromise) {
    ensurePromise = getPrisma()
      .$executeRawUnsafe(CREATE_TABLE_SQL)
      .catch((error) => {
        ensurePromise = null;
        logger.warn('gauges_daily_table could not be prepared', {
          message: error?.message || String(error),
        });
        throw error;
      });
  }
  return ensurePromise;
}

function toCount(val) {
  if (val == null) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * @param {number} userId
 * @param {string} startYmd
 * @param {string} endYmd
 * @returns {Promise<Array<{ date: string, invites: number|null, day1: number|null, day2: number|null, day3: number|null, registered: number|null }>>}
 */
export async function findGaugesInRange(userId, startYmd, endYmd) {
  await ensureTable();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT DATE_FORMAT(EntryDate, '%Y-%m-%d') AS EntryDate,
            Invites, Day1, Day2, Day3, Registered
     FROM gauges_daily_table
     WHERE UserId = ? AND EntryDate BETWEEN ? AND ?`,
    Number(userId),
    startYmd,
    endYmd,
  );
  return (rows || []).map((row) => ({
    date: String(row.EntryDate),
    invites: toCount(row.Invites),
    day1: toCount(row.Day1),
    day2: toCount(row.Day2),
    day3: toCount(row.Day3),
    registered: toCount(row.Registered),
  }));
}

/**
 * Raw rows for a few users over a date range (Reports → Gauges member cards).
 * @param {number[]} userIds keep this small (a handful of members)
 * @param {string} startYmd
 * @param {string} endYmd
 * @returns {Promise<Array<{ userId: number, date: string, invites: number|null, day1: number|null, day2: number|null, day3: number|null, registered: number|null }>>}
 */
export async function findGaugesForUsersInRange(userIds, startYmd, endYmd) {
  const ids = [...new Set((userIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  if (ids.length === 0) return [];
  await ensureTable();
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT UserId, DATE_FORMAT(EntryDate, '%Y-%m-%d') AS EntryDate,
            Invites, Day1, Day2, Day3, Registered
     FROM gauges_daily_table
     WHERE UserId IN (${placeholders}) AND EntryDate BETWEEN ? AND ?`,
    ...ids,
    startYmd,
    endYmd,
  );
  return (rows || []).map((row) => ({
    userId: Number(row.UserId),
    date: String(row.EntryDate),
    invites: toCount(row.Invites),
    day1: toCount(row.Day1),
    day2: toCount(row.Day2),
    day3: toCount(row.Day3),
    registered: toCount(row.Registered),
  }));
}

/** One round trip for normal teams; the (UserId, EntryDate) key serves the IN list. */
const USER_ID_CHUNK = 5000;

/**
 * Which of these users have at least one non-empty entry in the range.
 * @param {number[]} userIds
 * @param {string} startYmd
 * @param {string} endYmd
 * @returns {Promise<Set<number>>}
 */
export async function findUserIdsWithGaugesInRange(userIds, startYmd, endYmd) {
  const ids = [...new Set((userIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))];
  const result = new Set();
  if (ids.length === 0) return result;
  await ensureTable();

  const chunks = [];
  for (let i = 0; i < ids.length; i += USER_ID_CHUNK) chunks.push(ids.slice(i, i + USER_ID_CHUNK));
  const results = await Promise.all(chunks.map((chunk) => getPrisma().$queryRawUnsafe(
    `SELECT DISTINCT UserId
     FROM gauges_daily_table
     WHERE UserId IN (${chunk.map(() => '?').join(', ')}) AND EntryDate BETWEEN ? AND ?
       AND (Invites IS NOT NULL OR Day1 IS NOT NULL OR Day2 IS NOT NULL
            OR Day3 IS NOT NULL OR Registered IS NOT NULL)`,
    ...chunk,
    startYmd,
    endYmd,
  )));
  for (const rows of results) {
    for (const row of rows || []) result.add(Number(row.UserId));
  }
  return result;
}

/**
 * Insert or replace one day's counts.
 * @param {number} userId
 * @param {string} dateYmd
 * @param {{ invites: number|null, day1: number|null, day2: number|null, day3: number|null, registered: number|null }} values
 */
export async function upsertGaugesDay(userId, dateYmd, values) {
  await ensureTable();
  await getPrisma().$executeRawUnsafe(
    `INSERT INTO gauges_daily_table (UserId, EntryDate, Invites, Day1, Day2, Day3, Registered)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       Invites = VALUES(Invites),
       Day1 = VALUES(Day1),
       Day2 = VALUES(Day2),
       Day3 = VALUES(Day3),
       Registered = VALUES(Registered)`,
    Number(userId),
    dateYmd,
    values.invites,
    values.day1,
    values.day2,
    values.day3,
    values.registered,
  );
}
