/**
 * backend/shared/lib/logger.js
 * ---------------------------------------------------------------------------
 * Shared structured logger for all backend features and API routes.
 *
 * Replaces bare console.log calls per claude.md §1.2.
 *
 * Usage:
 *   import logger from '../../shared/lib/logger.js';
 *   logger.info('Water log saved', { userId, ml });
 *   logger.debug('Query result', { rows: data.length });
 *   logger.warn('Unexpected state', { field, value });
 *   logger.error('DB failure', { err: err.message });
 * ---------------------------------------------------------------------------
 */

const IS_PROD = process.env.NODE_ENV === 'production';

/** ISO-8601 UTC + India wall-clock for ops (stderr / cPanel logs). */
function logTimestamps() {
  const now = new Date();
  return {
    at: now.toISOString(),
    atIst: now.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
    }),
  };
}

function formatMsg(level, msg, meta) {
  const { at, atIst } = logTimestamps();
  const base = `${at} (IST ${atIst}) [${level.toUpperCase()}] ${msg}`;
  return meta ? `${base} ${JSON.stringify(meta)}` : base;
}

const logger = {
  debug: IS_PROD
    ? () => {}
    : (msg, meta) => console.log(formatMsg('debug', msg, meta)),   // eslint-disable-line no-console -- this IS the logger

  info:  (msg, meta) => console.info(formatMsg('info', msg, meta)),   // eslint-disable-line no-console -- this IS the logger

  warn:  (msg, meta) => console.warn(formatMsg('warn', msg, meta)),   // eslint-disable-line no-console -- this IS the logger

  error: (msg, meta) => console.error(formatMsg('error', msg, meta)), // eslint-disable-line no-console -- this IS the logger
};

export default logger;
