/**
 * INR GST helpers for payable quotes. Pure: no env or network.
 */

export const DEFAULT_GST_RATE = 0.18;

/**
 * @param {number} rupees
 * @returns {number}
 */
export function roundInrRupees(rupees) {
  return Math.round(Number(rupees));
}

/**
 * @param {unknown} raw
 * @returns {number|null}
 */
export function parseGstRate(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const rate = Number(raw);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) return null;
  return rate;
}

/**
 * @param {number} baseAmount
 * @param {number} [gstRate]
 * @returns {{ baseAmount: number, gstAmount: number, totalAmount: number, gstRate: number }}
 */
export function applyGst(baseAmount, gstRate = DEFAULT_GST_RATE) {
  const base = roundInrRupees(baseAmount);
  const rate = Number(gstRate);
  const gstAmount = roundInrRupees(base * rate);
  const totalAmount = roundInrRupees(base + gstAmount);
  return { baseAmount: base, gstAmount, totalAmount, gstRate: rate };
}
