/**
 * Shared API fetch — attaches X-App-Version so the backend can gate
 * version-aware feature flags and APP_VERSION_ENFORCE_API.
 *
 * Prefer this over raw fetch() for backend calls that may eventually
 * use version-gated behaviour.
 */
import { getApiBaseUrl } from '../../config/api.config.js';
import { getAppVersionForPlatform } from '../../config/version.js';
import { getClientPlatform } from './appVersionPolicy.api.js';
import { handlePossibleAppUpdateRequired } from './appVersionEnforce.client.js';

export const APP_VERSION_HEADER = 'X-App-Version';
export const APP_VERSION_CODE_HEADER = 'X-App-Version-Code';
export const APP_PLATFORM_HEADER = 'X-App-Platform';

/**
 * @param {string|null} [platformOverride]
 * @returns {Record<string, string>}
 */
export function getAppVersionHeaders(platformOverride = null) {
  const platform = platformOverride || getClientPlatform();
  const { version, versionCode } = getAppVersionForPlatform(platform);
  return {
    [APP_VERSION_HEADER]: String(version || ''),
    [APP_VERSION_CODE_HEADER]: String(versionCode ?? ''),
    [APP_PLATFORM_HEADER]: String(platform || 'web'),
  };
}

/**
 * @param {string} pathOrUrl - Absolute URL or path relative to API base
 * @param {RequestInit & { apiBaseUrl?: string }} [options]
 * @returns {Promise<Response>}
 */
export async function apiFetch(pathOrUrl, options = {}) {
  const { apiBaseUrl, headers, ...rest } = options;
  const base = (apiBaseUrl || getApiBaseUrl()).replace(/\/+$/, '');
  const url = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : `${base}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

  const mergedHeaders = {
    ...getAppVersionHeaders(),
    ...(headers || {}),
  };

  const res = await fetch(url, {
    ...rest,
    headers: mergedHeaders,
  });

  // Peek 426 bodies without consuming the stream for callers that need .json().
  if (res.status === 426) {
    try {
      const clone = res.clone();
      const body = await clone.json().catch(() => ({}));
      handlePossibleAppUpdateRequired(res, body);
    } catch {
      handlePossibleAppUpdateRequired(res, {});
    }
  }

  return res;
}
