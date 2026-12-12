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

function normalizeShareBaselineCandidate(candidate, ymd) {
  if (!candidate || typeof candidate !== 'object' || candidate.ymd !== ymd) {
    return null;
  }
  const last = candidate.last == null || candidate.last === ''
    ? NaN
    : Math.round(Number(candidate.last));
  if (!Number.isFinite(last)) return null;
  const prevRaw = candidate.prev == null || candidate.prev === ''
    ? NaN
    : Math.round(Number(candidate.prev));
  const prev = Number.isFinite(prevRaw) ? prevRaw : null;
  const sharedAtRaw = candidate.sharedAt == null || candidate.sharedAt === ''
    ? NaN
    : Number(candidate.sharedAt);
  const sharedAt = Number.isFinite(sharedAtRaw) && sharedAtRaw > 0 ? sharedAtRaw : null;
  return {
    ymd,
    last,
    prev,
    ...(sharedAt != null ? { sharedAt } : {}),
  };
}

/**
 * Merge local-device and DB share baselines for one IST/business date.
 * Keeps whichever post is newer by sharedAt; when timestamps tie or are missing
 * on legacy entries, avoids dropping a known `prev` for the same `last`.
 *
 * @param {object|null|undefined} localState
 * @param {object|null|undefined} remoteState
 * @param {string} ymd
 * @returns {{ ymd: string, last: number, prev: number|null, sharedAt?: number }|null}
 */
export function mergeWellnessScoreShareBaseline(localState, remoteState, ymd) {
  if (!ymd) return null;
  const local = normalizeShareBaselineCandidate(localState, ymd);
  const remote = normalizeShareBaselineCandidate(remoteState, ymd);
  if (!local) return remote;
  if (!remote) return local;

  const localTs = local.sharedAt ?? 0;
  const remoteTs = remote.sharedAt ?? 0;
  if (remoteTs > localTs) {
    if (remote.last === local.last && remote.prev == null && local.prev != null) {
      return { ...remote, prev: local.prev };
    }
    return remote;
  }
  if (localTs > remoteTs) {
    if (local.last === remote.last && local.prev == null && remote.prev != null) {
      return { ...local, prev: remote.prev };
    }
    return local;
  }
  if (remote.prev != null && local.prev == null) return remote;
  return local;
}
