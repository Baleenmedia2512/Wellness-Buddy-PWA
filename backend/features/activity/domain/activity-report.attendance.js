/**
 * Activity Report attendance filter — posted (logged) vs not posted (no log).
 * Missing / unknown values stay `posted` so older clients keep the legacy table.
 * Legacy aliases: `attended` / `not_attended` still normalize correctly.
 */

import { excludeHiddenActivityReportUserIds } from './activity-report.hidden-users.js';
import {
  IANA_IST,
  timestampToCalendarYmd,
  timeOfDayInTimezone,
} from '../../../shared/lib/datetime/index.js';
import {
  normalizeActivityCreatedAt,
  resolveFoodTimestamp,
} from '../../../shared/lib/datetime/foodTimestamp.js';
import { resolveTimezoneFromMap } from '../../user/domain/userTimezone.js';
import { resolveQrAttendanceTimestamp } from './qr-attendance.rules.js';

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
  'attendance',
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

function resolveCandidateTimestamp(rawCreatedAt, timezoneIana, foodTimestamp) {
  if (rawCreatedAt == null || rawCreatedAt === '') return null;
  try {
    if (foodTimestamp) {
      const { utcIso, calendarYmd, timeOfDay } = resolveFoodTimestamp(rawCreatedAt, timezoneIana);
      const instantMs = Date.parse(utcIso);
      if (!Number.isFinite(instantMs)) return null;
      return { instantMs, date: calendarYmd, time: timeOfDay };
    }
    const utcIso = normalizeActivityCreatedAt(rawCreatedAt);
    const instantMs = Date.parse(utcIso);
    if (!Number.isFinite(instantMs)) return null;
    return {
      instantMs,
      date: timestampToCalendarYmd(utcIso, timezoneIana),
      time: timeOfDayInTimezone(utcIso, timezoneIana),
    };
  } catch {
    return null;
  }
}

/**
 * Pick each member's earliest post per calendar day across the union of the 7
 * Activity Report categories (weight, education, breakfast, lunch, dinner,
 * water, exercise). Returns rows sorted newest-first for the detail table.
 *
 * @param {object} input
 * @returns {Array<{
 *   userId: number,
 *   date: string,
 *   time: string,
 *   instantMs: number,
 *   city: string|null,
 *   village: string|null,
 *   clubName: string|null,
 *   nutritionCenterId: number|string|null,
 * }>}
 */
export function collectAttendanceFirstPostsPerMemberPerDay({
  weightRecords = [],
  educationRecords = [],
  breakfastRecords = [],
  lunchRecords = [],
  dinnerRecords = [],
  waterRecords = [],
  stepRecords = [],
  watchRecords = [],
  qrAttendanceRecords = [],
  timezoneIana = IANA_IST,
  timezoneByUserId = null,
} = {}) {
  /** @type {Map<string, object>} */
  const earliestByUserDay = new Map();

  const consider = (rawUserId, rawCreatedAt, {
    foodTimestamp = false,
    city = null,
    village = null,
    clubName = null,
    nutritionCenterId = null,
  } = {}) => {
    const uid = Number.parseInt(rawUserId, 10);
    if (!Number.isFinite(uid)) return;
    const tz = resolveTimezoneFromMap(timezoneByUserId, uid, timezoneIana);
    const resolved = resolveCandidateTimestamp(rawCreatedAt, tz, foodTimestamp);
    if (!resolved) return;

    const key = `u:${uid}|${resolved.date}`;
    const existing = earliestByUserDay.get(key);
    if (!existing || resolved.instantMs < existing.instantMs) {
      earliestByUserDay.set(key, {
        userId: uid,
        date: resolved.date,
        time: resolved.time,
        instantMs: resolved.instantMs,
        city: city || null,
        village: village || null,
        clubName: clubName || null,
        nutritionCenterId: nutritionCenterId ?? null,
        isQr: false,
        sponsorUserId: null,
        qrName: null,
        qrPhone: null,
      });
    }
  };

  for (const r of weightRecords || []) {
    consider(r.UserId, r.CreatedAt, {
      city: r.City,
      village: r.Village,
      clubName: r.CenterName,
      nutritionCenterId: r.NutritionCenterId,
    });
  }
  for (const r of educationRecords || []) {
    consider(r.UserId, r.CreatedAt, {
      city: r.City,
      village: r.Village,
      clubName: r.center_name,
      nutritionCenterId: r.nutrition_center_id,
    });
  }
  for (const r of [...(breakfastRecords || []), ...(lunchRecords || []), ...(dinnerRecords || []), ...(waterRecords || [])]) {
    consider(r.UserID ?? r.UserId, r.CreatedAt, {
      foodTimestamp: true,
      city: r.City,
      village: r.Village,
      clubName: r.CenterName,
      nutritionCenterId: r.NutritionCenterId,
    });
  }
  for (const r of stepRecords || []) {
    consider(r.UserId, r.CreatedAt);
  }
  for (const r of watchRecords || []) {
    consider(r.UserId, r.CreatedAt, {
      city: r.City,
      village: r.Village,
      clubName: r.center_name,
      nutritionCenterId: r.nutrition_center_id,
    });
  }
  for (const r of qrAttendanceRecords || []) {
    const matchedId = Number.parseInt(r?.MatchedUserId, 10);
    const hasMatched = Number.isFinite(matchedId) && matchedId > 0;
    const sponsorId = Number.parseInt(r?.SponsorUserId, 10);
    const tz = hasMatched
      ? resolveTimezoneFromMap(timezoneByUserId, matchedId, timezoneIana)
      : resolveTimezoneFromMap(timezoneByUserId, sponsorId, timezoneIana);
    const resolved = resolveQrAttendanceTimestamp(r?.CreatedAt, tz);
    if (!resolved) continue;

    const phoneKey = String(r?.NormalizedPhone || r?.Phone || '').trim();
    const key = hasMatched
      ? `u:${matchedId}|${resolved.date}`
      : `qr:${phoneKey || r?.Id || resolved.instantMs}|${resolved.date}`;
    const existing = earliestByUserDay.get(key);
    if (!existing || resolved.instantMs < existing.instantMs) {
      earliestByUserDay.set(key, {
        userId: hasMatched ? matchedId : null,
        date: resolved.date,
        time: resolved.time,
        instantMs: resolved.instantMs,
        city: r?.City || null,
        village: r?.Village || null,
        clubName: r?.ClubName || null,
        nutritionCenterId: null,
        isQr: true,
        sponsorUserId: Number.isFinite(sponsorId) ? sponsorId : null,
        qrName: r?.Name || null,
        qrPhone: r?.Phone || null,
      });
    }
  }

  /** @type {Map<string, { clubName: string|null, nutritionCenterId: number|string|null }>} */
  const educationClubByUserDay = new Map();
  for (const r of educationRecords || []) {
    const uid = Number.parseInt(r.UserId, 10);
    if (!Number.isFinite(uid)) continue;
    if (!r.center_name && !r.nutrition_center_id) continue;
    const tz = resolveTimezoneFromMap(timezoneByUserId, uid, timezoneIana);
    const resolved = resolveCandidateTimestamp(r.CreatedAt, tz, false);
    if (!resolved) continue;
    const key = `u:${uid}|${resolved.date}`;
    if (!educationClubByUserDay.has(key)) {
      educationClubByUserDay.set(key, {
        clubName: r.center_name || null,
        nutritionCenterId: r.nutrition_center_id ?? null,
      });
    }
  }

  for (const [key, row] of earliestByUserDay.entries()) {
    if (row.userId == null) continue;
    const eduClub = educationClubByUserDay.get(key);
    if (eduClub) {
      row.clubName = eduClub.clubName;
      row.nutritionCenterId = eduClub.nutritionCenterId;
    }
  }

  return [...earliestByUserDay.values()].sort((a, b) => b.instantMs - a.instantMs);
}
