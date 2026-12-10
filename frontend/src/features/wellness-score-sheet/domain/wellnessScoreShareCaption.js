/**
 * WhatsApp caption lines for the member's current wellness score.
 * Used on food / water / education / weight / leaderboard shares.
 *
 * Shares also show how the score moved since the member's previous post
 * (same IST day): "592 / 1000 ⬆️ 40" or "552 / 1000 ⬇️ 20".
 */

export const WELLNESS_SCORE_UP_ARROW = '⬆️';
export const WELLNESS_SCORE_DOWN_ARROW = '⬇️';

/**
 * @param {unknown} earned
 * @param {unknown} possible
 * @param {number|null} [delta] score change vs previous post (rounded points); 0 / null = no arrow
 * @returns {string[]}
 */
export function formatWellnessScoreWhatsAppNoticeLines(earned, possible, delta = null) {
  if (earned == null || possible == null || earned === '' || possible === '') {
    return [];
  }
  const earnedN = Number(earned);
  const possibleN = Number(possible);
  if (!Number.isFinite(earnedN) || !Number.isFinite(possibleN) || possibleN <= 0) {
    return [];
  }
  const scoreLine = `${Math.round(earnedN)} / ${Math.round(possibleN)}`;
  const deltaN = delta == null ? 0 : Number(delta);
  if (!Number.isFinite(deltaN) || deltaN === 0) {
    return ['*Wellness Score*', scoreLine];
  }
  const arrow = deltaN > 0 ? WELLNESS_SCORE_UP_ARROW : WELLNESS_SCORE_DOWN_ARROW;
  return ['*Wellness Score*', `${scoreLine} ${arrow} ${Math.abs(deltaN)}`];
}

/**
 * Baseline for "change since previous post".
 * State is per member: { ymd, last, prev }.
 * - New IST day (or no state): no comparison, the first post of the day has no arrow.
 * - Same score as last time: keep the same comparison (the caption can be rebuilt for one post).
 * - Different score: the old `last` becomes the previous post's score.
 *
 * @param {{ ymd: string, last: number, prev: number|null }|null|undefined} state
 * @param {string} ymd IST business date, YYYY-MM-DD
 * @param {unknown} earned current earned points
 * @returns {{ state: { ymd: string, last: number, prev: number|null }|null, delta: number|null }}
 */
export function advanceWellnessScoreBaseline(state, ymd, earned) {
  const current = earned == null || earned === '' ? NaN : Math.round(Number(earned));
  if (!ymd || !Number.isFinite(current)) {
    return { state: state ?? null, delta: null };
  }
  const sameDay = Boolean(state) && state.ymd === ymd && Number.isFinite(state.last);
  if (!sameDay) {
    return { state: { ymd, last: current, prev: null }, delta: null };
  }
  if (state.last === current) {
    const prev = Number.isFinite(state.prev) ? state.prev : null;
    return { state, delta: prev == null ? null : current - prev };
  }
  return {
    state: { ymd, last: current, prev: state.last },
    delta: current - state.last,
  };
}
