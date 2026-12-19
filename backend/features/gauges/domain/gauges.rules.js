/**
 * Gauges — weekly Invites / Day 1–3 attendance / Registered counts per user.
 * Pure rules: week math, edit window, value validation, totals. No I/O.
 *
 * Week = Monday–Sunday business dates (IST, resolved by the caller).
 * Only today's row may be edited; earlier days are read-only, later days locked.
 */

export const GAUGES_FLAG = 'ff.gauges';

export const GAUGE_FIELDS = Object.freeze(['invites', 'day1', 'day2', 'day3', 'registered']);

export const GAUGE_MAX_VALUE = 9999;

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

function ymdToUtcMs(ymd) {
  if (!YMD_RE.test(String(ymd || ''))) return null;
  const ms = Date.parse(`${ymd}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === ymd ? ms : null;
}

function utcMsToYmd(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** @returns {boolean} */
export function isValidYmd(ymd) {
  return ymdToUtcMs(ymd) != null;
}

/**
 * @param {string} ymd
 * @param {number} days
 * @returns {string}
 */
export function addDaysYmd(ymd, days) {
  const ms = ymdToUtcMs(ymd);
  if (ms == null) throw new RangeError(`invalid date: ${ymd}`);
  return utcMsToYmd(ms + days * DAY_MS);
}

/**
 * Monday of the week that contains `ymd`.
 * @param {string} ymd
 * @returns {string}
 */
export function weekStartYmd(ymd) {
  const ms = ymdToUtcMs(ymd);
  if (ms == null) throw new RangeError(`invalid date: ${ymd}`);
  const dow = new Date(ms).getUTCDay(); // 0 = Sunday
  const offset = dow === 0 ? -6 : 1 - dow;
  return utcMsToYmd(ms + offset * DAY_MS);
}

/**
 * Seven dates Monday → Sunday.
 * @param {string} mondayYmd
 * @returns {string[]}
 */
export function weekDatesYmd(mondayYmd) {
  return Array.from({ length: 7 }, (_, i) => addDaysYmd(mondayYmd, i));
}

/**
 * Week to show. Missing / invalid / future request → current week.
 * Any requested date snaps to its Monday.
 * @param {string|null|undefined} requested
 * @param {string} todayYmd
 * @returns {string}
 */
export function resolveWeekStart(requested, todayYmd) {
  const current = weekStartYmd(todayYmd);
  if (!isValidYmd(requested)) return current;
  const monday = weekStartYmd(requested);
  return monday > current ? current : monday;
}

/**
 * @param {string} dateYmd
 * @param {string} todayYmd
 * @returns {boolean}
 */
export function isEditableDate(dateYmd, todayYmd) {
  return Boolean(dateYmd) && dateYmd === todayYmd;
}

/**
 * One count: null when empty, otherwise a whole number 0–GAUGE_MAX_VALUE.
 * @param {unknown} raw
 * @returns {{ ok: true, value: number|null } | { ok: false }}
 */
export function parseGaugeValue(raw) {
  if (raw == null) return { ok: true, value: null };
  const text = String(raw).trim();
  if (text === '') return { ok: true, value: null };
  if (!/^\d+$/.test(text)) return { ok: false };
  const n = Number(text);
  if (!Number.isSafeInteger(n) || n > GAUGE_MAX_VALUE) return { ok: false };
  return { ok: true, value: n };
}

/**
 * Validate the five counts from a save request.
 * @param {Record<string, unknown>|null|undefined} input
 * @returns {{ ok: true, values: Record<string, number|null> } | { ok: false, message: string }}
 */
export function normalizeGaugeValues(input) {
  const src = input && typeof input === 'object' ? input : {};
  const values = {};
  for (const field of GAUGE_FIELDS) {
    const parsed = parseGaugeValue(src[field]);
    if (!parsed.ok) {
      return { ok: false, message: `${field} must be a whole number from 0 to ${GAUGE_MAX_VALUE}` };
    }
    values[field] = parsed.value;
  }
  return { ok: true, values };
}

function emptyValues() {
  return Object.fromEntries(GAUGE_FIELDS.map((f) => [f, null]));
}

/**
 * Week view for the client: 7 days, edit/lock state, column totals.
 * @param {{ weekStart: string, todayYmd: string, rows: Array<{ date: string } & Record<string, number|null>> }} args
 */
export function buildGaugesWeekView({ weekStart, todayYmd, rows }) {
  const byDate = new Map();
  for (const row of rows || []) {
    if (row?.date) byDate.set(row.date, row);
  }
  const totals = Object.fromEntries(GAUGE_FIELDS.map((f) => [f, 0]));
  const days = weekDatesYmd(weekStart).map((date) => {
    const row = byDate.get(date);
    const values = emptyValues();
    for (const field of GAUGE_FIELDS) {
      const n = row ? Number(row[field]) : NaN;
      if (row && row[field] != null && Number.isFinite(n)) {
        values[field] = n;
        totals[field] += n;
      }
    }
    return {
      date,
      isToday: date === todayYmd,
      editable: isEditableDate(date, todayYmd),
      future: date > todayYmd,
      values,
    };
  });
  return {
    weekStart,
    weekEnd: addDaysYmd(weekStart, 6),
    today: todayYmd,
    hasPreviousWeek: true,
    hasNextWeek: weekStart < weekStartYmd(todayYmd),
    days,
    totals,
  };
}
