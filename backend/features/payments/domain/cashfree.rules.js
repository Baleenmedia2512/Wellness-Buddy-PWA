/**
 * Shared Cashfree checkout helpers. Pure: no env, clock, or network.
 */

/**
 * @param {unknown} raw
 * @returns {number|null}
 */
export function parseCashfreeAmount(raw) {
  const amount = Number(raw);
  if (!Number.isFinite(amount)) return null;
  const rounded = Math.round(amount * 100) / 100;
  if (rounded < 1 || rounded > 100000) return null;
  return rounded;
}

/**
 * @param {unknown} envName
 * @returns {string}
 */
export function cashfreeApiBase(envName) {
  return String(envName || '').trim().toLowerCase() === 'production'
    ? 'https://api.cashfree.com'
    : 'https://sandbox.cashfree.com';
}

/**
 * @param {unknown} envName
 * @returns {'sandbox'|'production'}
 */
export function cashfreeCheckoutMode(envName) {
  return String(envName || '').trim().toLowerCase() === 'production'
    ? 'production'
    : 'sandbox';
}

/**
 * Cashfree customer_phone is a 10-digit Indian mobile number.
 * @param {unknown} raw
 * @returns {string|null}
 */
export function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length === 10) return digits;
  return null;
}

/**
 * @param {unknown} raw
 * @returns {string|null}
 */
export function sanitizeReturnUrl(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!/^https?:\/\//i.test(value)) return null;
  if (value.length > 400) return null;
  let host = '';
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return null;
  return value;
}
