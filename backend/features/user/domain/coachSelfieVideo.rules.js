/**
 * Profile "selfie with coach" video.
 * Additive on team_table: older apps ignore coachSelfieVideoUrl.
 * The file is a storage path, never base64 on the profile row.
 */

export const COACH_SELFIE_MAX_SECONDS = 30;
/** Float slack for players that report 30.0 as 30.04. */
export const COACH_SELFIE_MAX_SECONDS_SLACK = 30.5;
/** Assembled upload cap after client compression (any source size/format). */
export const COACH_SELFIE_MAX_BYTES = 22 * 1024 * 1024;
export const COACH_SELFIE_MAX_CHUNK_BASE64_LEN = Math.floor(3.5 * 1024 * 1024);

const SESSION_RE = /^[0-9a-f-]{36}$/i;

export function coachSelfieVideoPath(userId, sessionId) {
  return `${Number(userId)}/coach_selfie_${sessionId}.mp4`;
}

export function isCoachSelfieSessionId(sessionId) {
  return typeof sessionId === 'string' && SESSION_RE.test(sessionId);
}

export function isCoachSelfieVideoPath(path, userId) {
  if (typeof path !== 'string' || !path) return false;
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid < 1) return false;
  const match = path.match(/^(\d+)\/coach_selfie_([0-9a-f-]{36})\.mp4$/i);
  if (!match) return false;
  return Number(match[1]) === uid;
}

/**
 * @param {number} seconds
 * @returns {boolean}
 */
export function isCoachSelfieDurationAllowed(seconds) {
  return Number.isFinite(seconds)
    && seconds > 0
    && seconds <= COACH_SELFIE_MAX_SECONDS_SLACK;
}
