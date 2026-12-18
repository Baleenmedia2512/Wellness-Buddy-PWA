/** Frontend mirror of backend module-performance rules. */

export const MODULE_PERFORMANCE_FLAG = 'ff.module-performance';

export const HOME_MODULE_KEY = 'home';
export const HOME_TAKE_PHOTO_OPEN_CAMERA = 'home.take_photo.open_camera';

export const PERF_MONITOR_DATE_RANGES = Object.freeze([
  Object.freeze({ value: 'today', label: 'Today' }),
  Object.freeze({ value: 'yesterday', label: 'Yesterday' }),
  Object.freeze({ value: 'last7days', label: 'Last 7 Days' }),
  Object.freeze({ value: 'custom', label: 'Custom Date' }),
]);

export const ACTION_LABELS = Object.freeze({
  [HOME_TAKE_PHOTO_OPEN_CAMERA]: 'Home · Take Photo → Camera',
});

/**
 * Build [from, to] ISO bounds for the selected date range + optional time-of-day.
 * Dates are interpreted in the device local timezone (IST on production devices).
 *
 * @param {{
 *   dateRange: string,
 *   customStartDate?: Date|null,
 *   customEndDate?: Date|null,
 *   useCustomTime?: boolean,
 *   startTime?: string,
 *   endTime?: string,
 *   now?: Date,
 * }} opts
 * @returns {{ from: string, to: string } | null}
 */
export function buildPerfMonitorTimeBounds({
  dateRange,
  customStartDate = null,
  customEndDate = null,
  useCustomTime = false,
  startTime = '00:00',
  endTime = '23:59',
  now = new Date(),
}) {
  const dayStart = (d) => {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    return x;
  };
  const dayEnd = (d) => {
    const x = new Date(d);
    x.setHours(23, 59, 59, 999);
    return x;
  };

  let start = null;
  let end = null;
  const today = dayStart(now);

  if (dateRange === 'today') {
    start = dayStart(today);
    end = dayEnd(today);
  } else if (dateRange === 'yesterday') {
    const y = new Date(today);
    y.setDate(y.getDate() - 1);
    start = dayStart(y);
    end = dayEnd(y);
  } else if (dateRange === 'last7days') {
    const s = new Date(today);
    s.setDate(s.getDate() - 6);
    start = dayStart(s);
    end = dayEnd(today);
  } else if (dateRange === 'custom') {
    if (!customStartDate || !customEndDate) return null;
    start = dayStart(customStartDate);
    end = dayEnd(customEndDate);
  } else {
    start = dayStart(today);
    end = dayEnd(today);
  }

  if (useCustomTime) {
    const [sh, sm] = parseHhMm(startTime);
    const [eh, em] = parseHhMm(endTime);
    start.setHours(sh, sm, 0, 0);
    end.setHours(eh, em, 59, 999);
    if (end < start) {
      // Overnight window: keep end on the end date but allow wrap by pushing end +1 day.
      end.setDate(end.getDate() + 1);
    }
  }

  return { from: start.toISOString(), to: end.toISOString() };
}

function parseHhMm(raw) {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return [0, 0];
  const h = Math.min(23, Math.max(0, Number(m[1])));
  const min = Math.min(59, Math.max(0, Number(m[2])));
  return [h, min];
}

/**
 * @param {number|null|undefined} ms
 * @returns {string}
 */
export function formatDurationMs(ms) {
  if (ms == null || !Number.isFinite(Number(ms))) return '—';
  const n = Math.round(Number(ms));
  if (n < 1000) return `${n} ms`;
  return `${(n / 1000).toFixed(2)} s`;
}
