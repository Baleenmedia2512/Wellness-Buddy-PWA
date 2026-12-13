/**
 * Profile Initial Weight — coach-approved edits via unified Save OTP.
 * Mirrors backend initialWeight.rules.js.
 */

export const INITIAL_WEIGHT_MIN_KG = 20;
export const INITIAL_WEIGHT_MAX_KG = 300;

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
 * @param {unknown} value
 * @returns {boolean}
 */
export function isInitialWeightLocked(value) {
  const n = parseInitialWeightKg(value);
  if (n == null) return false;
  return n >= INITIAL_WEIGHT_MIN_KG && n <= INITIAL_WEIGHT_MAX_KG;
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
