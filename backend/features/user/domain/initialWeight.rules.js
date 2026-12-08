/**
 * Profile Initial Weight is the member's weight when they joined the community.
 * The date shown is that join date, not the time a later weight was posted.
 *
 * Coach-approved edits store an override on team_table.InitialWeightKg
 * (unified Profile Save OTP — ADR-0018). Display prefers override over
 * the computed join/oldest log weight.
 */
import {
  IANA_IST,
  normalizeStoredTimestampToUtcIso,
  timestampToCalendarYmd,
} from '../../../shared/lib/datetime/index.js';

export const INITIAL_WEIGHT_MIN_KG = 20;
export const INITIAL_WEIGHT_MAX_KG = 300;

const JOIN_DATE_YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseInitialWeightKg(value) {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/**
 * True when a meaningful Initial Weight already exists (computed or override).
 * @param {unknown} value
 * @param {{ min?: number, max?: number }} [opts]
 * @returns {boolean}
 */
export function isInitialWeightLocked(value, {
  min = INITIAL_WEIGHT_MIN_KG,
  max = INITIAL_WEIGHT_MAX_KG,
} = {}) {
  const n = parseInitialWeightKg(value);
  if (n == null) return false;
  return n >= min && n <= max;
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function initialWeightsDiffer(a, b) {
  const left = parseInitialWeightKg(a);
  const right = parseInitialWeightKg(b);
  if (left == null || right == null) return left !== right;
  return Math.abs(left - right) > 0.01;
}

/**
 * @param {unknown} value
 * @param {{ min?: number, max?: number }} [opts]
 * @returns {{ valid: boolean, value: number|null, message: string }}
 */
export function validateInitialWeightKg(value, {
  min = INITIAL_WEIGHT_MIN_KG,
  max = INITIAL_WEIGHT_MAX_KG,
} = {}) {
  const n = parseInitialWeightKg(value);
  if (n == null) {
    return {
      valid: false,
      value: null,
      message: `Please enter a valid initial weight (${min} - ${max} kg).`,
    };
  }
  if (n < min || n > max) {
    return {
      valid: false,
      value: null,
      message: `Please enter a valid initial weight (${min} - ${max} kg).`,
    };
  }
  return { valid: true, value: n, message: '' };
}

/**
 * Coach-approved override wins over computed join/oldest weight.
 * @param {{
 *   overrideKg?: unknown,
 *   computedKg?: unknown,
 *   computedDate?: unknown,
 * }} input
 * @returns {{ weightKg: number|null, date: unknown, source: 'override'|'computed'|null }}
 */
export function resolveEffectiveInitialWeight({
  overrideKg = null,
  computedKg = null,
  computedDate = null,
} = {}) {
  const override = parseInitialWeightKg(overrideKg);
  if (override != null) {
    return { weightKg: override, date: computedDate, source: 'override' };
  }
  const computed = parseInitialWeightKg(computedKg);
  if (computed != null) {
    return { weightKg: computed, date: computedDate, source: 'computed' };
  }
  return { weightKg: null, date: null, source: null };
}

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
