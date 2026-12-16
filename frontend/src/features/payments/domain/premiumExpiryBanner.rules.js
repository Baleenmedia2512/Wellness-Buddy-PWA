/**
 * Home Premium expiry banner copy. Pure.
 * @param {{ daysLeft?: number|null, expiresAtDisplay?: string|null, showRechargePrompt?: boolean }} input
 * @returns {string}
 */
export function buildPremiumExpiryBannerLabel({
  daysLeft = null,
  expiresAtDisplay = null,
  showRechargePrompt = true,
} = {}) {
  const days = Number(daysLeft);
  const when = typeof expiresAtDisplay === 'string' && expiresAtDisplay.trim()
    ? expiresAtDisplay.trim()
    : '';
  const withTime = when ? ` (${when})` : '';
  const suffix = showRechargePrompt ? ' Please recharge.' : '';

  if (!Number.isFinite(days) || days < 1) {
    return `Your current plan expires today${withTime}.${suffix}`;
  }
  if (days === 1) {
    return `Your current plan expires in 1 day${withTime}.${suffix}`;
  }
  return `Your current plan expires in ${days} days${withTime}.${suffix}`;
}
