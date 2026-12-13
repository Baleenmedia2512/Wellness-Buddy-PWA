/**
 * Server-side app version policy — configure via environment variables.
 *
 * Shared defaults (backward-compatible fallback for both platforms):
 *   APP_VERSION_POLICY_ENABLED=true|false (default true)
 *   APP_VERSION_LATEST=3.4.3
 *   APP_VERSION_MIN_REQUIRED=3.4.0
 *   APP_VERSION_RECOMMENDED=3.4.3
 *   APP_VERSION_GRACE_MIN=3.3.0          (optional — lower floor during grace)
 *   APP_VERSION_GRACE_UNTIL=2026-08-31   (optional ISO date; IST-friendly)
 *   APP_VERSION_FORCE_MESSAGE=...          (optional)
 *   APP_VERSION_STORE_ANDROID=https://...
 *   APP_VERSION_STORE_IOS=https://...
 *   APP_VERSION_MIN_ANDROID_CODE=62        (optional hard floor by versionCode)
 *   APP_VERSION_MIN_IOS_BUILD=95           (optional hard floor by CFBundleVersion)
 *   APP_VERSION_ENFORCE_WEB=false          (default false — web PWA lenient)
 *   APP_VERSION_ENFORCE_API=false          (default false — server lock on critical APIs)
 *
 * Independent platform gates (override the shared defaults per store):
 *   Android: APP_VERSION_POLICY_ENABLED_ANDROID, APP_VERSION_LATEST_ANDROID,
 *            APP_VERSION_MIN_REQUIRED_ANDROID, APP_VERSION_RECOMMENDED_ANDROID,
 *            APP_VERSION_GRACE_MIN_ANDROID, APP_VERSION_GRACE_UNTIL_ANDROID,
 *            APP_VERSION_FORCE_MESSAGE_ANDROID, APP_VERSION_ENFORCE_API_ANDROID
 *   iOS:     APP_VERSION_POLICY_ENABLED_IOS, APP_VERSION_LATEST_IOS,
 *            APP_VERSION_MIN_REQUIRED_IOS, APP_VERSION_RECOMMENDED_IOS,
 *            APP_VERSION_GRACE_MIN_IOS, APP_VERSION_GRACE_UNTIL_IOS,
 *            APP_VERSION_FORCE_MESSAGE_IOS, APP_VERSION_ENFORCE_API_IOS
 */

const DEFAULT_STORE_ANDROID =
  'https://play.google.com/store/apps/details?id=com.wellnessvalley.app';

function envStr(key, fallback = '') {
  const v = process.env[key];
  return v != null && String(v).trim() !== '' ? String(v).trim() : fallback;
}

function envBool(key, fallback = false) {
  const v = process.env[key];
  if (v == null || String(v).trim() === '') return fallback;
  return String(v).trim().toLowerCase() === 'true';
}

function envInt(key) {
  const n = Number.parseInt(String(process.env[key] ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function loadPlatformSlice(suffix, shared, { storeUrl, minBuildCode }) {
  const latestVersion = envStr(`APP_VERSION_LATEST${suffix}`, shared.latestVersion);
  const hasPlatformRecommended = envStr(`APP_VERSION_RECOMMENDED${suffix}`, '') !== '';
  const hasPlatformLatest = envStr(`APP_VERSION_LATEST${suffix}`, '') !== '';
  const recommendedVersion = hasPlatformRecommended
    ? envStr(`APP_VERSION_RECOMMENDED${suffix}`, latestVersion)
    : (hasPlatformLatest ? latestVersion : shared.recommendedVersion);

  return {
    enabled: envBool(`APP_VERSION_POLICY_ENABLED${suffix}`, shared.enabled),
    latestVersion,
    minRequiredVersion: envStr(`APP_VERSION_MIN_REQUIRED${suffix}`, shared.minRequiredVersion),
    recommendedVersion,
    graceMinVersion: envStr(`APP_VERSION_GRACE_MIN${suffix}`, shared.graceMinVersion || '') || null,
    graceUntil: envStr(`APP_VERSION_GRACE_UNTIL${suffix}`, shared.graceUntil || '') || null,
    forceUpdateMessage: envStr(`APP_VERSION_FORCE_MESSAGE${suffix}`, shared.forceUpdateMessage),
    enforceApi: envBool(`APP_VERSION_ENFORCE_API${suffix}`, shared.enforceApi),
    enforceWeb: shared.enforceWeb,
    minBuildCode,
    storeUrl,
  };
}

/**
 * @returns {object}
 */
export function loadVersionPolicyConfig() {
  const enabled = envBool('APP_VERSION_POLICY_ENABLED', true);
  const latestVersion = envStr('APP_VERSION_LATEST', '0.0.0');
  const minRequiredVersion = envStr('APP_VERSION_MIN_REQUIRED', '0.0.0');
  const recommendedVersion = envStr('APP_VERSION_RECOMMENDED', latestVersion);
  const graceMinVersion = envStr('APP_VERSION_GRACE_MIN', '') || null;
  const graceUntil = envStr('APP_VERSION_GRACE_UNTIL', '') || null;
  const forceUpdateMessage = envStr(
    'APP_VERSION_FORCE_MESSAGE',
    'Please update Wellness Valley to the latest version to continue.',
  );
  const storeUrlAndroid = envStr('APP_VERSION_STORE_ANDROID', DEFAULT_STORE_ANDROID);
  const storeUrlIos = envStr('APP_VERSION_STORE_IOS', storeUrlAndroid);
  const minAndroidVersionCode = envInt('APP_VERSION_MIN_ANDROID_CODE');
  const minIosBuildNumber = envInt('APP_VERSION_MIN_IOS_BUILD');
  const enforceWeb = envBool('APP_VERSION_ENFORCE_WEB', false);
  // Server-side lock for old APKs/IPAs that never call /api/app/version-policy.
  // Default OFF so rollout stays safe until the store build is live.
  const enforceApi = envBool('APP_VERSION_ENFORCE_API', false);

  const shared = {
    enabled,
    latestVersion,
    minRequiredVersion,
    recommendedVersion,
    graceMinVersion,
    graceUntil,
    forceUpdateMessage,
    storeUrlAndroid,
    storeUrlIos,
    minAndroidVersionCode,
    minIosBuildNumber,
    enforceWeb,
    enforceApi,
  };

  const platforms = {
    android: loadPlatformSlice('_ANDROID', shared, {
      storeUrl: storeUrlAndroid,
      minBuildCode: minAndroidVersionCode,
    }),
    ios: loadPlatformSlice('_IOS', shared, {
      storeUrl: storeUrlIos,
      minBuildCode: minIosBuildNumber,
    }),
    web: {
      enabled,
      latestVersion,
      minRequiredVersion,
      recommendedVersion,
      graceMinVersion,
      graceUntil,
      forceUpdateMessage,
      enforceApi,
      enforceWeb,
      minBuildCode: null,
      storeUrl: storeUrlAndroid,
    },
  };

  return {
    ...shared,
    platforms,
  };
}

/**
 * Resolve the effective policy slice for `'android' | 'ios' | 'web' | null`.
 * Unknown/null platforms use the shared base so gating one store never locks the other.
 *
 * @param {ReturnType<typeof loadVersionPolicyConfig>} config
 * @param {string|null|undefined} platform
 */
export function resolvePolicyForPlatform(config, platform) {
  const p = String(platform || '').trim().toLowerCase();
  if (p === 'ios' && config?.platforms?.ios) return { ...config.platforms.ios, platform: 'ios' };
  if (p === 'android' && config?.platforms?.android) return { ...config.platforms.android, platform: 'android' };
  if (p === 'web' && config?.platforms?.web) return { ...config.platforms.web, platform: 'web' };
  return {
    enabled: config.enabled,
    latestVersion: config.latestVersion,
    minRequiredVersion: config.minRequiredVersion,
    recommendedVersion: config.recommendedVersion,
    graceMinVersion: config.graceMinVersion,
    graceUntil: config.graceUntil,
    forceUpdateMessage: config.forceUpdateMessage,
    enforceApi: config.enforceApi,
    enforceWeb: config.enforceWeb,
    minBuildCode: null,
    storeUrl: p === 'ios' ? config.storeUrlIos : config.storeUrlAndroid,
    platform: p || 'shared',
  };
}
