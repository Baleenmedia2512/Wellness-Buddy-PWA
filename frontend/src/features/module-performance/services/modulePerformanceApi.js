import { apiFetch } from '../../../shared/services/apiFetch';
import { getAppVersionForPlatform } from '../../../config/version';
import { getClientPlatform } from '../../../shared/services/appVersionPolicy.api';
import {
  parseNumericDbUserId,
  readNumericDbUserId,
} from '../../../shared/services/numericDbUserId';
import * as Session from '../../../shared/services/sessionStorage';
import {
  HOME_MODULE_KEY,
  HOME_TAKE_PHOTO_OPEN_CAMERA,
  MODULE_PERFORMANCE_FLAG,
} from '../domain/modulePerformance.rules';
import { isFlagEnabled } from '../../../config/featureFlags';

async function readJson(response) {
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = data?.message || data?.error || `Request failed (${response.status})`;
    const err = new Error(message);
    err.status = response.status;
    err.body = data;
    throw err;
  }
  return data;
}

/**
 * Resolve team_table UserId only (never Firebase uid).
 * @param {unknown} rawUserId
 * @returns {number|null}
 */
function resolveRecorderUserId(rawUserId) {
  return (
    parseNumericDbUserId(rawUserId)
    || readNumericDbUserId(null, Session.getDbUserId())
  );
}

/**
 * Fire-and-forget record of Home Take Photo → camera handoff latency.
 * Never throws to callers (camera path must stay snappy).
 * Uses a URL marker so NetworkStatusNotice does not treat telemetry 5xx
 * as a blocking “Something went wrong” overlay.
 */
export function recordHomeTakePhotoOpenCamera({
  userId,
  durationMs,
  status = 'ok',
  triggerSource = 'user_tap',
  meta = null,
} = {}) {
  if (!isFlagEnabled(MODULE_PERFORMANCE_FLAG)) return;
  const id = resolveRecorderUserId(userId);
  if (!id) return;
  const ms = Number(durationMs);
  if (!Number.isFinite(ms) || ms < 0) return;

  const platform = getClientPlatform();
  const { version } = getAppVersionForPlatform(platform);

  void apiFetch('/api/module-performance/events?telemetry=1', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userId: id,
      moduleKey: HOME_MODULE_KEY,
      actionKey: HOME_TAKE_PHOTO_OPEN_CAMERA,
      durationMs: Math.round(ms),
      status,
      triggerSource,
      platform,
      appVersion: version || null,
      meta: meta && typeof meta === 'object' ? meta : undefined,
    }),
  }).catch(() => {
    // Swallow — telemetry must not surface errors to the capture UX.
  });
}

/**
 * @param {{
 *   viewerUserId: number,
 *   userId: number,
 *   from?: string,
 *   to?: string,
 *   moduleKey?: string,
 *   actionKey?: string,
 *   limit?: number,
 * }} params
 */
export async function fetchModulePerformanceEvents(params) {
  const qs = new URLSearchParams();
  qs.set('viewerUserId', String(params.viewerUserId));
  qs.set('userId', String(params.userId));
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (params.moduleKey) qs.set('moduleKey', params.moduleKey);
  if (params.actionKey) qs.set('actionKey', params.actionKey);
  if (params.limit) qs.set('limit', String(params.limit));
  qs.set('_t', String(Date.now()));

  const response = await apiFetch(`/api/module-performance/events?${qs.toString()}`, {
    cache: 'no-store',
  });
  return readJson(response);
}
