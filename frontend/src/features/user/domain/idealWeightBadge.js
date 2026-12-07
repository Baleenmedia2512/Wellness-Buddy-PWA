/**
 * Home Ideal Weight badge: at-ideal tick vs estimated days remaining.
 * Pace uses personal kg change since community join / initial-weight date.
 * Fallback pace: 0.5 kg/week when personal pace is unavailable.
 */

/** Healthy fallback when join progress cannot be paced yet. */
export const FALLBACK_KG_PER_DAY = 0.5 / 7;

const HYSTERESIS_KG = 0.5;
const MIN_PROGRESS_KG = 0.1;
const MIN_ELAPSED_DAYS = 1;
const MAX_DAYS_LABEL = 999;

/**
 * @param {number|string|null|undefined} heightCm
 * @returns {{ idealMin: number, idealMax: number }|null}
 */
export function computeIdealWeightRange(heightCm) {
  const h = parseFloat(heightCm);
  if (!Number.isFinite(h) || h < 50 || h > 250) return null;
  const m = h / 100;
  return {
    idealMin: parseFloat((19 * m * m).toFixed(2)),
    idealMax: parseFloat((23 * m * m).toFixed(2)),
  };
}

/**
 * Parse join / initial-weight dates from profile (ISO, yyyy-MM-dd, dd/mm/yyyy).
 * @param {string|Date|null|undefined} value
 * @returns {Date|null} UTC midnight of that calendar day
 */
export function parseBadgeStartDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(Date.UTC(
      value.getUTCFullYear(),
      value.getUTCMonth(),
      value.getUTCDate(),
    ));
  }
  const text = String(value ?? '').trim();
  if (!text) return null;

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return new Date(Date.UTC(y, m - 1, d));
  }

  const dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    return new Date(Date.UTC(y, m - 1, d));
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate(),
  ));
}

/**
 * Whole days from start → now (IST calendar-friendly via UTC date parts of inputs).
 * @param {Date} start
 * @param {Date} [now]
 */
export function daysBetweenUtcDates(start, now = new Date()) {
  if (!(start instanceof Date) || Number.isNaN(start.getTime())) return null;
  const end = new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  ));
  const ms = end.getTime() - start.getTime();
  if (ms < 0) return 0;
  return Math.floor(ms / (24 * 60 * 60 * 1000));
}

/**
 * @param {{ heightCm?: *, weightKg?: *, weightGoalMode?: * }} input
 * @returns {boolean}
 */
export function isIdealWeightProfile(input = {}) {
  if (input?.weightGoalMode === 'maintain') return true;
  const range = computeIdealWeightRange(input.heightCm ?? input.height);
  const w = parseFloat(
    input.latestWeight != null
      ? input.latestWeight
      : (input.weightKg != null
        ? input.weightKg
        : input.lastWeight),
  );
  if (!range || !Number.isFinite(w) || w <= 0) return false;
  return w >= range.idealMin - HYSTERESIS_KG && w <= range.idealMax + HYSTERESIS_KG;
}

/**
 * @param {number} days
 * @returns {string}
 */
export function formatDaysRemainingLabel(days) {
  const n = Math.ceil(Number(days));
  if (!Number.isFinite(n) || n < 1) return '1d+';
  return `${Math.min(n, MAX_DAYS_LABEL)}d+`;
}

/**
 * Estimate days left to ideal weight from personal pace since join.
 *
 * @param {{
 *   heightCm?: number|string|null,
 *   currentWeightKg?: number|string|null,
 *   initialWeightKg?: number|string|null,
 *   startDate?: string|Date|null,
 *   weightGoalMode?: string|null,
 *   now?: Date,
 *   fallbackKgPerDay?: number,
 * }} input
 * @returns {{
 *   status: 'reached'|'above'|'below'|null,
 *   showBadge: boolean,
 *   showTick: boolean,
 *   remainingKg: number|null,
 *   estimatedDays: number|null,
 *   daysLabel: string|null,
 * }}
 */
export function buildIdealWeightBadgeState(input = {}) {
  const {
    heightCm,
    currentWeightKg,
    initialWeightKg,
    startDate,
    weightGoalMode,
    now = new Date(),
    fallbackKgPerDay = FALLBACK_KG_PER_DAY,
  } = input;

  if (weightGoalMode === 'maintain') {
    return {
      status: 'reached',
      showBadge: true,
      showTick: true,
      remainingKg: 0,
      estimatedDays: null,
      daysLabel: null,
    };
  }

  const range = computeIdealWeightRange(heightCm);
  const current = parseFloat(currentWeightKg);
  if (!range || !Number.isFinite(current) || current <= 0) {
    return {
      status: null,
      showBadge: false,
      showTick: false,
      remainingKg: null,
      estimatedDays: null,
      daysLabel: null,
    };
  }

  const isLoss = current > range.idealMax + HYSTERESIS_KG;
  const isGain = current < range.idealMin - HYSTERESIS_KG;

  if (!isLoss && !isGain) {
    return {
      status: 'reached',
      showBadge: true,
      showTick: true,
      remainingKg: 0,
      estimatedDays: null,
      daysLabel: null,
    };
  }

  const target = isLoss ? range.idealMax : range.idealMin;
  const remainingKg = parseFloat(Math.abs(current - target).toFixed(1));
  const status = isLoss ? 'above' : 'below';

  const initial = parseFloat(initialWeightKg);
  const start = parseBadgeStartDate(startDate);
  const elapsedDays = start ? daysBetweenUtcDates(start, now) : null;

  let kgPerDay = fallbackKgPerDay;
  if (
    Number.isFinite(initial)
    && initial > 0
    && elapsedDays != null
    && elapsedDays >= MIN_ELAPSED_DAYS
  ) {
    // Only count progress toward the ideal band.
    const towardIdeal = isLoss
      ? initial - current
      : current - initial;
    if (towardIdeal >= MIN_PROGRESS_KG) {
      kgPerDay = towardIdeal / elapsedDays;
    }
  }

  if (!Number.isFinite(kgPerDay) || kgPerDay <= 0) {
    kgPerDay = fallbackKgPerDay;
  }

  const estimatedDays = Math.max(1, Math.ceil(remainingKg / kgPerDay));
  const daysLabel = formatDaysRemainingLabel(estimatedDays);

  return {
    status,
    showBadge: true,
    showTick: false,
    remainingKg,
    estimatedDays,
    daysLabel,
  };
}
