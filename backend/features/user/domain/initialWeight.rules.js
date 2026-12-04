/**
 * Profile Initial Weight is the member's weight when they joined the community.
 * The date shown is that join date, not the time a later weight was posted.
 */
import {
  IANA_IST,
  normalizeStoredTimestampToUtcIso,
  timestampToCalendarYmd,
} from '../../../shared/lib/datetime/index.js';

const JOIN_DATE_YMD = /^\d{4}-\d{2}-\d{2}$/;

function calendarYmd(createdAt) {
  if (createdAt == null || createdAt === '') return null;
  try {
    const utcIso = normalizeStoredTimestampToUtcIso(createdAt, IANA_IST);
    return timestampToCalendarYmd(utcIso, IANA_IST);
  } catch {
    return null;
  }
}

function weightKg(row) {
  const value = parseFloat(row?.Weight);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function byCreatedAtAsc(a, b) {
  return String(a.utcIso).localeCompare(String(b.utcIso));
}

/**
 * Pick the weight that belongs to the community join date.
 *
 * 1. A weight logged on the join day (the earliest that day).
 * 2. Otherwise the latest weight logged before the join day.
 * 3. Otherwise the earliest weight logged after the join day.
 *
 * @param {string|null|undefined} joinDateYmd `YYYY-MM-DD`
 * @param {Array<{ Weight?: unknown, CreatedAt?: unknown }>|null|undefined} rows
 * @returns {{ weightKg: number, date: string, matchedOn: 'day'|'before'|'after' }|null}
 */
export function resolveInitialWeightAtCommunityJoin(joinDateYmd, rows) {
  const joinDate = String(joinDateYmd || '').trim();
  if (!JOIN_DATE_YMD.test(joinDate)) return null;

  const annotated = (Array.isArray(rows) ? rows : []).flatMap((row) => {
    const kg = weightKg(row);
    const ymd = calendarYmd(row?.CreatedAt);
    if (kg == null || !ymd) return [];
    let utcIso = ymd;
    try {
      utcIso = normalizeStoredTimestampToUtcIso(row.CreatedAt, IANA_IST);
    } catch {
      utcIso = ymd;
    }
    return [{ kg, ymd, utcIso }];
  });
  if (annotated.length === 0) return null;

  const onDay = annotated.filter((item) => item.ymd === joinDate).sort(byCreatedAtAsc);
  const before = annotated
    .filter((item) => item.ymd < joinDate)
    .sort((a, b) => b.ymd.localeCompare(a.ymd) || b.utcIso.localeCompare(a.utcIso));
  const after = annotated
    .filter((item) => item.ymd > joinDate)
    .sort(byCreatedAtAsc);

  if (onDay[0]) return { weightKg: onDay[0].kg, date: joinDate, matchedOn: 'day' };
  if (before[0]) return { weightKg: before[0].kg, date: joinDate, matchedOn: 'before' };
  if (after[0]) return { weightKg: after[0].kg, date: joinDate, matchedOn: 'after' };
  return null;
}
