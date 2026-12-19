/**
 * Gauges UI rules — column order, input cleanup, date labels, live totals.
 * Week / edit-window decisions come from the API (IST on the server).
 */

export const GAUGES_FLAG = 'ff.gauges';

export const GAUGE_COLUMNS = Object.freeze([
  { key: 'invites', label: 'Invites' },
  { key: 'day1', label: 'Day 1' },
  { key: 'day2', label: 'Day 2' },
  { key: 'day3', label: 'Day 3' },
  { key: 'registered', label: 'Registered' },
]);

export const GAUGE_MAX_DIGITS = 4;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Keep digits only, at most GAUGE_MAX_DIGITS (0–9999).
 * @param {unknown} raw
 * @returns {string}
 */
export function sanitizeGaugeInput(raw) {
  return String(raw ?? '').replace(/\D/g, '').slice(0, GAUGE_MAX_DIGITS);
}

/**
 * Input text → API value (empty = not entered).
 * @param {string} text
 * @returns {number|null}
 */
export function gaugeTextToValue(text) {
  const clean = sanitizeGaugeInput(text);
  return clean === '' ? null : Number(clean);
}

/**
 * API value → input text.
 * @param {number|null|undefined} value
 * @returns {string}
 */
export function gaugeValueToText(value) {
  return value == null || !Number.isFinite(Number(value)) ? '' : String(value);
}

/** "Mon 15 Dec" */
export function formatGaugeDayLabel(ymd) {
  const d = parseYmd(ymd);
  if (!d) return String(ymd || '');
  return `${DAY_NAMES[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH_NAMES[d.getUTCMonth()]}`;
}

/** "15 Dec – 21 Dec 2026" (year on both sides when it changes) */
export function formatGaugeWeekRange(startYmd, endYmd) {
  const s = parseYmd(startYmd);
  const e = parseYmd(endYmd);
  if (!s || !e) return '';
  const left = `${s.getUTCDate()} ${MONTH_NAMES[s.getUTCMonth()]}`;
  const right = `${e.getUTCDate()} ${MONTH_NAMES[e.getUTCMonth()]} ${e.getUTCFullYear()}`;
  if (s.getUTCFullYear() !== e.getUTCFullYear()) {
    return `${left} ${s.getUTCFullYear()} – ${right}`;
  }
  return `${left} – ${right}`;
}

/** YYYY-MM-DD shifted by whole days. */
export function shiftYmd(ymd, days) {
  const d = parseYmd(ymd);
  if (!d) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Column totals over the week, using in-progress text for today's row.
 * @param {Array<{ date: string, values: Record<string, number|null> }>} days
 * @param {string|null} draftDate
 * @param {Record<string, string>|null} draft
 * @returns {Record<string, number>}
 */
export function computeGaugeTotals(days, draftDate = null, draft = null) {
  const totals = Object.fromEntries(GAUGE_COLUMNS.map((c) => [c.key, 0]));
  for (const day of days || []) {
    for (const { key } of GAUGE_COLUMNS) {
      const value = draft && day.date === draftDate
        ? gaugeTextToValue(draft[key])
        : day.values?.[key];
      if (value != null && Number.isFinite(Number(value))) totals[key] += Number(value);
    }
  }
  return totals;
}
