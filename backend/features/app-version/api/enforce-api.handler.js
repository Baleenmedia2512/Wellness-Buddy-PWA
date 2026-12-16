/**
 * HTTP helper: reject critical API requests when the client app is too old.
 *
 * Does NOT apply to /api/app/version-policy (clients must still be able to
 * ask for policy). Wire into auth / session / profile entry points.
 *
 * Returns true when a 426 response was already sent.
 */
import {
  getClientAppPlatform,
  getClientAppVersion,
  getClientAppVersionCode,
} from '../../../shared/lib/client-app-version.js';
import {
  loadVersionPolicyConfig,
  resolvePolicyForPlatform,
} from '../domain/version-policy.config.js';
import { evaluateApiVersionEnforcement } from '../domain/enforce-api.rules.js';

export const APP_UPDATE_REQUIRED_CODE = 'APP_UPDATE_REQUIRED';
export const APP_UPDATE_HTTP_STATUS = 426;

/**
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @returns {boolean} true if request was rejected
 */
export function rejectIfAppVersionTooOld(req, res) {
  const config = loadVersionPolicyConfig();
  const platform = getClientAppPlatform(req);
  const gate = resolvePolicyForPlatform(config, platform);
  const clientVersion = getClientAppVersion(req);
  const clientVersionCode = getClientAppVersionCode(req);

  const verdict = evaluateApiVersionEnforcement({
    enforceApi: gate.enforceApi,
    policyEnabled: gate.enabled,
    platform,
    clientVersion,
    minRequiredVersion: gate.minRequiredVersion,
    graceMinVersion: gate.graceMinVersion,
    graceUntil: gate.graceUntil,
    minBuildCode: gate.minBuildCode,
    clientVersionCode,
  });

  if (!verdict.blocked) return false;

  res.status(APP_UPDATE_HTTP_STATUS).json({
    success: false,
    code: APP_UPDATE_REQUIRED_CODE,
    message: gate.forceUpdateMessage,
    data: {
      status: 'update_required',
      platform: platform || 'shared',
      clientVersion: clientVersion || null,
      minRequiredVersion: gate.minRequiredVersion,
      effectiveMinVersion: verdict.effectiveMinVersion,
      reason: verdict.reason,
      storeUrl: gate.storeUrl,
      messages: {
        required: gate.forceUpdateMessage,
      },
    },
  });
  return true;
}
