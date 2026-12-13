/**
 * Aadhaar DOB helpers — age from DOB using IST calendar (matches backend).
 */

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const MIN_AGE = 1;
const MAX_AGE = 120;

/** Today as yyyy-MM-dd in IST. */
export function istTodayIso(now = new Date()) {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * @param {unknown} raw
 * @returns {string} yyyy-MM-dd or '' when empty/incomplete; null when invalid
 */
export function normalizeDateOfBirthIso(raw) {
  if (raw == null || String(raw).trim() === '') return '';
  const text = String(raw).trim();
  let year;
  let month;
  let day;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const dmy = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else if (dmy) {
    day = Number(dmy[1]);
    month = Number(dmy[2]);
    year = Number(dmy[3]);
  } else {
    return null;
  }

  const stamp = Date.UTC(year, month - 1, day);
  const parsed = new Date(stamp);
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return null;
  }

  const [ty, tm, td] = istTodayIso().split('-').map(Number);
  const todayStamp = Date.UTC(ty, tm - 1, td);
  if (stamp > todayStamp) return null;

  const age = ageFromParts(year, month, day, ty, tm, td);
  if (age < MIN_AGE || age > MAX_AGE) return null;

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function ageFromParts(by, bm, bd, ty, tm, td) {
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age;
}

/**
 * @param {string|null|undefined} isoDob
 * @param {Date} [now]
 * @returns {number|null}
 */
export function ageFromDateOfBirth(isoDob, now = new Date()) {
  const iso = normalizeDateOfBirthIso(isoDob);
  if (!iso) return null;
  const [by, bm, bd] = iso.split('-').map(Number);
  const [ty, tm, td] = istTodayIso(now).split('-').map(Number);
  const age = ageFromParts(by, bm, bd, ty, tm, td);
  if (age < MIN_AGE || age > MAX_AGE) return null;
  return age;
}

export const DOB_FIELD_LABEL = 'DOB (as per Aadhaar)';
export const DOB_HINT = 'Enter the date of birth printed on your Aadhaar card.';
export const DOB_DISPLAY_PLACEHOLDER = 'DD/MMM/YYYY';

const DOB_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** yyyy-MM-dd or dd/mm/yyyy → { year, month (1-12), day } without range checks. */
function splitDobParts(text) {
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return { year: iso[1], month: Number(iso[2]), day: Number(iso[3]) };
  const dmy = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (dmy) return { year: dmy[3], month: Number(dmy[2]), day: Number(dmy[1]) };
  return null;
}

/** Stored DOB (yyyy-MM-dd or dd/mm/yyyy) → yyyy-MM-dd, or '' when not a date. */
export function dobToIso(raw) {
  const parts = splitDobParts(String(raw ?? '').trim());
  if (!parts || parts.month < 1 || parts.month > 12) return '';
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

/** Stored DOB → display text DD/MMM/YYYY, e.g. 12/DEC/2003. '' when not a date. */
export function formatDobDisplay(raw) {
  const parts = splitDobParts(String(raw ?? '').trim());
  if (!parts || parts.month < 1 || parts.month > 12) return '';
  return `${String(parts.day).padStart(2, '0')}/${DOB_MONTHS[parts.month - 1]}/${parts.year}`;
}

/**
 * Typed DOB → yyyy-MM-dd. Accepts 12/DEC/2003 (case-insensitive) and 12/12/2003.
 * Returns '' when incomplete or not a real calendar date. Range checks: normalizeDateOfBirthIso.
 */
export function parseDobDisplay(raw) {
  const text = String(raw ?? '').trim().toUpperCase();
  const match = text.match(/^(\d{1,2})[\s/.-]+([A-Z]{3}|\d{1,2})[\s/.-]+(\d{4})$/);
  if (!match) return '';
  const day = Number(match[1]);
  const year = Number(match[3]);
  const month = /^\d+$/.test(match[2])
    ? Number(match[2])
    : DOB_MONTHS.indexOf(match[2]) + 1;
  if (month < 1 || month > 12) return '';
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    return '';
  }
  return `${match[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
