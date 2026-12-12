/**
 * Remembers each member's wellness score from their previous post so the next
 * WhatsApp share can show how much it went up / down (arrow + points).
 * Cached locally per device (`localStorage`) and synced with the DB row on
 * `wellness_score_daily_table` so Web ↔ APK / multi-device shares keep the arrow.
 */
import storage from '../../../shared/lib/storage';
import {
  advanceWellnessScoreBaseline,
  mergeWellnessScoreShareBaseline,
} from '../domain/wellnessScoreShareCaption';
import { saveWellnessScoreShareBaseline } from './wellnessScore.api';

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
 * Merge a server-stored share baseline into local device cache.
 *
 * @param {number|string|null} userId
 * @param {{ ymd?: string, last?: number, prev?: number|null, sharedAt?: number }|null|undefined} remoteBaseline
 * @returns {object|null}
 */
export function seedWellnessScoreShareBaseline(userId, remoteBaseline) {
  if (userId == null || userId === '' || !remoteBaseline?.ymd) return null;
  const key = `${KEY_PREFIX}${userId}`;
  const merged = mergeWellnessScoreShareBaseline(
    readState(key),
    remoteBaseline,
    remoteBaseline.ymd,
  );
  if (merged) storage.set(key, JSON.stringify(merged));
  return merged;
}

/**
 * @param {number|string|null} userId
 * @param {string} ymd business date (YYYY-MM-DD)
 * @param {unknown} earned current earned points
 * @param {{ apiBaseUrl?: string, syncRemote?: boolean, nowMs?: number }} [options]
 * @returns {number|null} change vs previous post, or null when there is nothing to compare
 */
export function resolveWellnessScoreShareDelta(
  userId,
  ymd,
  earned,
  { apiBaseUrl, syncRemote = true, nowMs = Date.now() } = {},
) {
  if (userId == null || userId === '' || !ymd) return null;
  const key = `${KEY_PREFIX}${userId}`;
  const previous = readState(key);
  const { state, delta } = advanceWellnessScoreBaseline(previous, ymd, earned);
  const changed = Boolean(
    state
    && (
      !previous
      || previous.ymd !== state.ymd
      || Math.round(Number(previous.last)) !== state.last
      || (previous.prev ?? null) !== (state.prev ?? null)
    ),
  );
  if (state) {
    const persisted = {
      ...state,
      sharedAt: changed
        ? nowMs
        : (Number.isFinite(Number(previous?.sharedAt)) ? Number(previous.sharedAt) : nowMs),
    };
    storage.set(key, JSON.stringify(persisted));
  }
  if (syncRemote && changed && state && Number.isFinite(state.last)) {
    void saveWellnessScoreShareBaseline({
      userId,
      date: ymd,
      earned: state.last,
      apiBaseUrl,
    })
      .then((res) => {
        if (res?.shareBaseline) {
          seedWellnessScoreShareBaseline(userId, res.shareBaseline);
        }
      })
      .catch(() => {});
  }
  return delta;
}
