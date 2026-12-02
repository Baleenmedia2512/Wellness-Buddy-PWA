/**
 * Report detail access for one member: 14-day free trial (once), or locked.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import logger from '../../../shared/lib/logger.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { getClientAppVersion } from '../../../shared/lib/client-app-version.js';
import { todayInTimezone, IANA_IST } from '../../../shared/lib/datetime/datetime.js';
import {
  findReportTrialStart,
  insertReportTrialStart,
} from '../data/report-trial.repository.js';
import { getEventProfilePreferences } from '../../user/user.repository.js';
import {
  canSeeReportDetails,
  resolveReportAccess,
  shouldGateReportDetails,
  trialExpiresAtDisplay,
  trialStartIstYmd,
} from '../domain/report-trial.rules.js';

export const COMMUNITY_POSITION_REQUIRED_MESSAGE = 'Fill Community Position on your profile.';

async function readStoredCommunityPosition(userId) {
  const prefs = await getEventProfilePreferences(userId);
  return prefs?.eventLevel;
}

function parseUserId(raw) {
  const userId = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

function accessPayload({ startedAt, todayYmd }) {
  const startYmd = trialStartIstYmd(startedAt);
  const resolved = resolveReportAccess({
    startYmd,
    todayYmd,
  });
  const data = {
    access: resolved.access,
    daysLeft: resolved.daysLeft,
    canSeeDetails: canSeeReportDetails(resolved.access),
  };
  // Extra field. Older apps ignore it. Only an active trial has an end time.
  if (resolved.access === 'trial') {
    const expiresAtDisplay = trialExpiresAtDisplay(startYmd);
    if (expiresAtDisplay) data.expiresAtDisplay = expiresAtDisplay;
  }
  return data;
}

/**
 * @param {{ userId: unknown }} input
 * @param {{
 *   readStart?: Function,
 *   todayYmd?: string,
 * }} [deps]
 */
export async function getReportAccess(input, deps = {}) {
  const readStart = deps.readStart || findReportTrialStart;
  const userId = parseUserId(input.userId);
  if (!userId) throw new ValidationError(400, 'userId is required');

  const todayYmd = deps.todayYmd || todayInTimezone(IANA_IST);
  const startedAt = await readStart(userId);

  return {
    httpStatus: 200,
    body: { ok: true, data: accessPayload({ startedAt, todayYmd }) },
  };
}

/**
 * Start the 14-day trial once. A later tap returns the original window.
 * @param {{ userId: unknown }} input
 * @param {{
 *   readStart?: Function,
 *   saveStart?: Function,
 *   readCommunityPosition?: Function,
 *   todayYmd?: string,
 * }} [deps]
 */
export async function startReportTrial(input, deps = {}) {
  const readStart = deps.readStart || findReportTrialStart;
  const saveStart = deps.saveStart || insertReportTrialStart;
  const readCommunityPosition = deps.readCommunityPosition || readStoredCommunityPosition;
  const userId = parseUserId(input.userId);
  if (!userId) throw new ValidationError(400, 'userId is required');

  const todayYmd = deps.todayYmd || todayInTimezone(IANA_IST);

  let startedAt = await readStart(userId);
  if (!startedAt) {
    const position = await readCommunityPosition(userId);
    if (!String(position || '').trim()) {
      throw new ValidationError(422, COMMUNITY_POSITION_REQUIRED_MESSAGE);
    }
    startedAt = await saveStart(userId);
  }
  if (!startedAt) {
    throw new ValidationError(500, 'The free trial could not be started');
  }

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: accessPayload({ startedAt, todayYmd }),
    },
  };
}

/**
 * New app versions hide report numbers unless this member is in an active trial.
 * Lookup failures hide the numbers. Older apps are not gated.
 * @param {object} req
 * @param {unknown} userId
 * @returns {Promise<boolean>}
 */
export async function shouldHideReportDetails(req, userId) {
  if (!shouldGateReportDetails({
    flagEnabled: isEnabled('ff.report-trial'),
    appVersion: getClientAppVersion(req),
  })) {
    return false;
  }
  try {
    const result = await getReportAccess({ userId });
    return result.body.data.canSeeDetails !== true;
  } catch (error) {
    logger.warn('Report detail gate failed closed', {
      message: error?.message || String(error),
    });
    return true;
  }
}
