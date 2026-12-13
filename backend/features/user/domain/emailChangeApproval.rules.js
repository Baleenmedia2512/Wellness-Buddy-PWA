/**
 * Coach approval for email changes (ADR-0018 follow-up).
 *
 * Apps >= EMAIL_CHANGE_COACH_MIN_APP_VERSION must have the member's coach
 * approve a new email before it is saved. Older apps and requests with no
 * version keep the existing behaviour (code to the new address only).
 */
import { isAtLeastVersion } from '../../app-version/domain/version.rules.js';

export const EMAIL_CHANGE_COACH_MIN_APP_VERSION = '3.6.0';

/**
 * @param {string|null|undefined} appVersion - from X-App-Version header
 * @returns {boolean}
 */
export function requiresCoachEmailApproval(appVersion) {
  if (appVersion == null || String(appVersion).trim() === '') return false;
  return isAtLeastVersion(appVersion, EMAIL_CHANGE_COACH_MIN_APP_VERSION) === true;
}
