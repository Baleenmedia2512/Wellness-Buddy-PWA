/**
 * Extract the client app version from an HTTP request.
 *
 * Preferred: header `X-App-Version` (or `x-app-version`).
 * Fallback: query/body `appVersion` / `clientVersion` / `version`.
 *
 * Handlers that gate behaviour with `isEnabledForAppVersion` MUST pass
 * the value returned here into that helper.
 *
 * @param {{ headers?: object, query?: object, body?: object }} req
 * @returns {string|null}
 */
export function getClientAppVersion(req) {
  if (!req || typeof req !== 'object') return null;

  const headers = req.headers || {};
  const headerRaw =
    headers['x-app-version']
    ?? headers['X-App-Version']
    ?? headers['X-APP-VERSION'];
  if (headerRaw != null && String(headerRaw).trim() !== '') {
    return String(headerRaw).trim();
  }

  const query = req.query || {};
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const fallback =
    query.appVersion
    ?? query.clientVersion
    ?? query.version
    ?? body.appVersion
    ?? body.clientVersion
    ?? body.version
    ?? null;

  if (fallback == null || String(fallback).trim() === '') return null;
  return String(fallback).trim();
}

/**
 * Normalize an app platform value into `'android'`, `'ios'`, `'web'`, or `null`.
 *
 * @param {unknown} raw
 * @returns {'android'|'ios'|'web'|null}
 */
export function normalizeAppPlatform(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  if (!s) return null;
  if (s === 'android') return 'android';
  if (s === 'ios' || s === 'iphone' || s === 'ipad' || s === 'darwin') return 'ios';
  if (s === 'web' || s === 'pwa' || s === 'browser') return 'web';
  return null;
}

function inferPlatformFromUserAgent(uaRaw) {
  const ua = String(uaRaw || '').toLowerCase();
  if (!ua) return null;
  if (/iphone|ipad|ipod|cfnetwork|darwin/.test(ua)) return 'ios';
  if (/android|dalvik|okhttp/.test(ua)) return 'android';
  return null;
}

/**
 * Extract the client platform (`'android' | 'ios' | 'web' | null`) from a request.
 * Checks `X-App-Platform` header first, then `query`/`body` `platform`/`os`,
 * and finally falls back to User-Agent detection for legacy store builds.
 *
 * @param {{ headers?: object, query?: object, body?: object }} req
 * @returns {'android'|'ios'|'web'|null}
 */
export function getClientAppPlatform(req) {
  if (!req || typeof req !== 'object') return null;
  const headers = req.headers || {};
  const headerRaw =
    headers['x-app-platform']
    ?? headers['X-App-Platform']
    ?? headers['X-APP-PLATFORM'];
  const fromHeader = normalizeAppPlatform(headerRaw);
  if (fromHeader) return fromHeader;

  const query = req.query || {};
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const fromParam = normalizeAppPlatform(
    query.platform ?? query.os ?? body.platform ?? body.os ?? null,
  );
  if (fromParam) return fromParam;

  return inferPlatformFromUserAgent(headers['user-agent'] ?? headers['User-Agent']);
}

/**
 * Extract integer build/version code from `X-App-Version-Code` or query/body.
 *
 * @param {{ headers?: object, query?: object, body?: object }} req
 * @returns {number|null}
 */
export function getClientAppVersionCode(req) {
  if (!req || typeof req !== 'object') return null;
  const headers = req.headers || {};
  const query = req.query || {};
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const raw =
    headers['x-app-version-code']
    ?? headers['X-App-Version-Code']
    ?? headers['X-APP-VERSION-CODE']
    ?? query.versionCode
    ?? query.version_code
    ?? query.buildNumber
    ?? body.versionCode
    ?? body.version_code
    ?? body.buildNumber
    ?? null;
  if (raw == null || String(raw).trim() === '') return null;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
