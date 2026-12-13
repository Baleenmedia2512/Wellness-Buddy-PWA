/**
 * Format an absolute weight difference in kg (< 1 kg in grams, >= 1 kg in kg).
 *
 * @param {number} absKg
 * @returns {string} e.g. "300 g" or "1.5 kg"
 */
export function formatWeightDeltaAmount(absKg) {
  const n = Number(absKg);
  if (!Number.isFinite(n) || n <= 0) return '';
  const grams = Math.round(n * 1000);
  if (grams < 1000) return `${grams} g`;
  return `${Math.round(n * 100) / 100} kg`;
}
