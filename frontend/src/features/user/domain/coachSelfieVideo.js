/**
 * Client rules for the profile selfie-with-coach clip.
 * Kept in sync with backend/features/user/domain/coachSelfieVideo.rules.js
 */

export const COACH_SELFIE_MAX_SECONDS = 30;
export const COACH_SELFIE_MAX_SECONDS_SLACK = 30.5;
/** Upload any size; client compresses down to this cap before upload. */
export const COACH_SELFIE_MAX_BYTES = 22 * 1024 * 1024;

export function isCoachSelfieDurationAllowed(seconds) {
  return Number.isFinite(seconds)
    && seconds > 0
    && seconds <= COACH_SELFIE_MAX_SECONDS_SLACK;
}
