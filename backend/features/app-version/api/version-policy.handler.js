/**
 * GET /api/app/version-policy — evaluate client version against server policy.
 */
import {
  evaluateVersionGate,
  resolveEffectiveMinVersion,
} from '../domain/version.rules.js';
import {
  loadVersionPolicyConfig,
  resolvePolicyForPlatform,
} from '../domain/version-policy.config.js';

/**
 * @param {{
 *   clientVersion: string,
 *   platform?: string|null,
 *   versionCode?: number|null,
 * }} input
 */
export function getVersionPolicy(input) {
  const config = loadVersionPolicyConfig();
  const platform = String(input.platform || 'android').trim().toLowerCase();
  const gate = resolvePolicyForPlatform(config, platform);

  if (!gate.enabled) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        data: {
          enabled: false,
          status: 'ok',
          platform,
          clientVersion: input.clientVersion,
        },
      },
    };
  }

  const enforceForClient = platform === 'web' ? gate.enforceWeb : true;

  const effectiveMinVersion = resolveEffectiveMinVersion({
    minRequiredVersion: gate.minRequiredVersion,
    graceMinVersion: gate.graceMinVersion,
    graceUntil: gate.graceUntil,
  });

  let status = evaluateVersionGate({
    clientVersion: input.clientVersion,
    latestVersion: gate.latestVersion,
    recommendedVersion: gate.recommendedVersion,
    minRequiredVersion: gate.minRequiredVersion,
    graceMinVersion: gate.graceMinVersion,
    graceUntil: gate.graceUntil,
  });

  if (
    enforceForClient
    && (platform === 'android' || platform === 'ios')
    && gate.minBuildCode != null
    && input.versionCode != null
    && input.versionCode < gate.minBuildCode
    && status !== 'update_required'
  ) {
    status = 'update_required';
  }

  if (!enforceForClient) {
    status = 'ok';
  }

  const softMessage =
    'A new version of Wellness Valley is available with improvements and fixes.';

  return {
    httpStatus: 200,
    body: {
      success: true,
      data: {
        enabled: true,
        status,
        clientVersion: input.clientVersion,
        latestVersion: gate.latestVersion,
        recommendedVersion: gate.recommendedVersion,
        minRequiredVersion: gate.minRequiredVersion,
        effectiveMinVersion,
        graceMinVersion: gate.graceMinVersion,
        graceUntil: gate.graceUntil,
        enforceWeb: gate.enforceWeb,
        platform,
        storeUrl: gate.storeUrl,
        messages: {
          required: gate.forceUpdateMessage,
          recommended: softMessage,
        },
      },
    },
  };
}
