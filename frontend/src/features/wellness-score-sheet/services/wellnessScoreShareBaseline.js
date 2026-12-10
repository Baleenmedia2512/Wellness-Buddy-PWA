/**
 * Remembers each member's wellness score from their previous post so the next
 * WhatsApp share can show how much it went up / down (arrow + points).
 * Local only (per device); resets by IST day, see advanceWellnessScoreBaseline.
 */
import storage from '../../../shared/lib/storage';
import { advanceWellnessScoreBaseline } from '../domain/wellnessScoreShareCaption';

const KEY_PREFIX = 'wellnessScore.shareBaseline.';

function readState(key) {
  const raw = storage.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn('[wellnessScoreShareBaseline] ignoring unreadable baseline:', err?.message || err);
    return null;
  }
}

/**
 * @param {number|string|null} userId
 * @param {string} ymd IST business date
 * @param {unknown} earned current earned points
 * @returns {number|null} change vs previous post, or null when there is nothing to compare
 */
export function resolveWellnessScoreShareDelta(userId, ymd, earned) {
  if (userId == null || userId === '' || !ymd) return null;
  const key = `${KEY_PREFIX}${userId}`;
  const { state, delta } = advanceWellnessScoreBaseline(readState(key), ymd, earned);
  if (state) storage.set(key, JSON.stringify(state));
  return delta;
}
