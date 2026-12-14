/**
 * QR Attendance Logs Repository
 * Stores and queries public QR check-in entries (`qr_attendance_logs_table`).
 */
import { getPrisma } from '../../shared/lib/prisma.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import logger from '../../shared/lib/logger.js';
import { IANA_IST, shiftDateYmd } from '../../shared/lib/datetime/index.js';
import {
  phoneMatchKey,
  resolveQrAttendanceTimestamp,
} from './domain/qr-attendance.rules.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS qr_attendance_logs_table (
  Id                BIGINT       NOT NULL AUTO_INCREMENT,
  Name              VARCHAR(255) NOT NULL,
  Phone             VARCHAR(32)  NOT NULL,
  NormalizedPhone   VARCHAR(20)  NOT NULL,
  SponsorUserId     BIGINT       NOT NULL,
  MatchedUserId     BIGINT       NULL,
  ClubName          VARCHAR(255) NULL,
  City              VARCHAR(255) NULL,
  Village           VARCHAR(255) NULL,
  CreatedAt         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  KEY idx_qr_att_sponsor_created (SponsorUserId, CreatedAt),
  KEY idx_qr_att_matched_created (MatchedUserId, CreatedAt),
  KEY idx_qr_att_phone_created (NormalizedPhone, CreatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let ensurePromise = null;

async function ensureTable() {
  if (!ensurePromise) {
    ensurePromise = getPrisma()
      .$executeRawUnsafe(CREATE_TABLE_SQL)
      .catch((error) => {
        ensurePromise = null;
        logger.warn('qr_attendance_logs_table could not be prepared', {
          message: error?.message || String(error),
        });
        throw error;
      });
  }
  return ensurePromise;
}

function isMissingTableError(err) {
  const code = String(err?.code || err?.meta?.code || '');
  const msg = String(err?.message || '');
  return code === '1146' || /doesn't exist|no such table/i.test(msg);
}

function toSafeNumber(val) {
  if (val == null) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export async function fetchSponsorById(sponsorUserId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('UserId, UserName, CoachId, WorkingPhysicalCentreId, Status')
    .eq('UserId', Number(sponsorUserId))
    .eq('Status', 'Active')
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

/**
 * Find an active team_table user whose PhoneNumber matches the submitted 10-digit suffix.
 */
export async function findActiveUserByPhone(normalizedPhone) {
  const key = phoneMatchKey(normalizedPhone);
  if (!key || key.length < 6) return null;

  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT UserId, UserName, PhoneNumber, CoachId, Role
     FROM team_table
     WHERE Status = 'Active'
       AND PhoneNumber IS NOT NULL
       AND PhoneNumber LIKE ?
     ORDER BY UserId ASC
     LIMIT 25`,
    `%${key.slice(-4)}`,
  );

  for (const row of rows || []) {
    if (phoneMatchKey(row.PhoneNumber) === key) {
      return {
        UserId: toSafeNumber(row.UserId),
        UserName: row.UserName || null,
        PhoneNumber: row.PhoneNumber || null,
        CoachId: toSafeNumber(row.CoachId),
        Role: row.Role || null,
      };
    }
  }
  return null;
}

export async function findLatestKnownCityForUser(userId) {
  if (!userId) return null;
  const db = getMysqlClient();
  const [weightRes, eduRes] = await Promise.all([
    db
      .from('weight_records_table')
      .select('City, Village')
      .eq('UserId', Number(userId))
      .or('IsDeleted.is.null,IsDeleted.eq.0')
      .order('CreatedAt', { ascending: false })
      .limit(1),
    db
      .from('education_logs_table')
      .select('"City", "Village"')
      .eq('"UserId"', String(userId))
      .or('"IsDeleted".is.null,"IsDeleted".eq.0')
      .order('CreatedAt', { ascending: false })
      .limit(1),
  ]);
  const w = weightRes?.data?.[0];
  const e = eduRes?.data?.[0];
  return {
    city: (w?.City && w.City !== 'N/A' ? w.City : null)
      || (e?.City && e.City !== 'N/A' ? e.City : null)
      || null,
    village: (w?.Village && w.Village !== 'N/A' ? w.Village : null)
      || (e?.Village && e.Village !== 'N/A' ? e.Village : null)
      || null,
  };
}

export async function hasQrAttendanceForPhoneOnDate({
  normalizedPhone,
  dateYmd,
  timezoneIana = IANA_IST,
} = {}) {
  const phoneKey = String(normalizedPhone || '').trim();
  if (!phoneKey || !dateYmd) return false;
  await ensureTable();

  const widenedStart = `${shiftDateYmd(dateYmd, -1, IANA_IST)} 00:00:00`;
  const widenedEnd = `${shiftDateYmd(dateYmd, 2, IANA_IST)} 00:00:00`;
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT Id, DATE_FORMAT(CreatedAt, '%Y-%m-%dT%H:%i:%sZ') AS CreatedAt
     FROM qr_attendance_logs_table
     WHERE NormalizedPhone = ?
       AND CreatedAt >= ?
       AND CreatedAt < ?
     ORDER BY Id DESC
     LIMIT 10`,
    phoneKey,
    widenedStart,
    widenedEnd,
  );
  return (rows || []).some((row) => {
    const ts = resolveQrAttendanceTimestamp(row?.CreatedAt, timezoneIana);
    return ts?.date === dateYmd;
  });
}

export async function insertQrAttendance({
  name,
  phone,
  normalizedPhone,
  sponsorUserId,
  matchedUserId = null,
  clubName = null,
  city = null,
  village = null,
}) {
  await ensureTable();
  const prisma = getPrisma();
  const createdAt = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET time_zone = '+00:00'");
    await tx.$executeRawUnsafe(
      `INSERT INTO qr_attendance_logs_table
         (Name, Phone, NormalizedPhone, SponsorUserId, MatchedUserId, ClubName, City, Village, CreatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      name,
      phone,
      normalizedPhone,
      Number(sponsorUserId),
      matchedUserId != null ? Number(matchedUserId) : null,
      clubName || null,
      city || null,
      village || null,
    );
    const inserted = await tx.$queryRawUnsafe(
      `SELECT Id, DATE_FORMAT(CreatedAt, '%Y-%m-%dT%H:%i:%sZ') AS CreatedAtUtc
       FROM qr_attendance_logs_table
       WHERE Id = LAST_INSERT_ID()
       LIMIT 1`,
    );
    return inserted?.[0] || null;
  });

  return {
    id: toSafeNumber(createdAt?.Id),
    createdAtUtc: createdAt?.CreatedAtUtc || new Date().toISOString(),
  };
}

/**
 * Fetch QR attendance rows in [startDate, endDate] (filtered by calendar day in timezoneIana)
 * matching any sponsor in `sponsorUserIds`, any user in `matchedUserIds`,
 * or any ClubName in `clubNames` (club-owner Direct/Full visibility).
 */
export async function fetchQrAttendanceRecords({
  sponsorUserIds = [],
  matchedUserIds = [],
  clubNames = [],
  startDate,
  endDate,
  timezoneIana = IANA_IST,
} = {}) {
  const sponsors = [...new Set((sponsorUserIds || []).map(Number).filter(Number.isFinite))];
  const matched = [...new Set((matchedUserIds || []).map(Number).filter(Number.isFinite))];
  const clubs = [...new Set(
    (clubNames || [])
      .map((name) => String(name || '').trim())
      .filter(Boolean),
  )];
  if (sponsors.length === 0 && matched.length === 0 && clubs.length === 0) return [];

  const widenedStart = `${shiftDateYmd(startDate, -1, IANA_IST)} 00:00:00`;
  const widenedEnd = `${shiftDateYmd(endDate, 2, IANA_IST)} 00:00:00`;

  const clauses = [];
  const params = [];
  if (sponsors.length > 0) {
    clauses.push(`SponsorUserId IN (${sponsors.map(() => '?').join(',')})`);
    params.push(...sponsors);
  }
  if (matched.length > 0) {
    clauses.push(`MatchedUserId IN (${matched.map(() => '?').join(',')})`);
    params.push(...matched);
  }
  if (clubs.length > 0) {
    clauses.push(`ClubName IN (${clubs.map(() => '?').join(',')})`);
    params.push(...clubs);
  }

  const sql = `SELECT
      Id, Name, Phone, NormalizedPhone, SponsorUserId, MatchedUserId,
      ClubName, City, Village,
      DATE_FORMAT(CreatedAt, '%Y-%m-%dT%H:%i:%sZ') AS CreatedAt
    FROM qr_attendance_logs_table
    WHERE (${clauses.join(' OR ')})
      AND CreatedAt >= ?
      AND CreatedAt < ?
    ORDER BY CreatedAt ASC, Id ASC`;
  params.push(widenedStart, widenedEnd);

  try {
    const rows = await getPrisma().$queryRawUnsafe(sql, ...params);
    return (rows || [])
      .map((row) => ({
        Id: toSafeNumber(row.Id),
        Name: row.Name || '',
        Phone: row.Phone || '',
        NormalizedPhone: row.NormalizedPhone || '',
        SponsorUserId: toSafeNumber(row.SponsorUserId),
        MatchedUserId: toSafeNumber(row.MatchedUserId),
        ClubName: row.ClubName || null,
        City: row.City || null,
        Village: row.Village || null,
        CreatedAt: row.CreatedAt,
      }))
      .filter((row) => {
        const ts = resolveQrAttendanceTimestamp(row.CreatedAt, timezoneIana);
        return Boolean(ts && ts.date >= startDate && ts.date <= endDate);
      });
  } catch (err) {
    if (isMissingTableError(err)) return [];
    throw err;
  }
}
