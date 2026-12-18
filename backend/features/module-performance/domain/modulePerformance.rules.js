/**
 * Module Performance Monitor — pure rules (no I/O).
 */

export const MODULE_PERFORMANCE_FLAG = 'ff.module-performance';

export const MODULE_KEYS = Object.freeze(['home']);
export const ACTION_KEYS = Object.freeze(['home.take_photo.open_camera']);

export const MAX_DURATION_MS = 120_000;
export const MAX_LIST_LIMIT = 200;
export const DEFAULT_LIST_LIMIT = 50;

/**
 * @param {unknown} raw
 * @returns {number}
 */
export function parsePositiveInt(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return Math.trunc(n);
}

/**
 * @param {unknown} role
 * @returns {boolean}
 */
export function isAdminLikeRole(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'admin' || r === 'developer';
}

/**
 * @param {unknown} role
 * @returns {boolean}
 */
export function canUseTeamViewer(role) {
  const r = String(role || '').trim().toLowerCase();
  return (
    r === 'admin'
    || r === 'developer'
    || r === 'coach'
    || r === 'upline'
    || r === 'coccoach'
    || r === 'system_admin'
  );
}

/**
 * Normalize a POST body for recording one latency event.
 * @param {unknown} body
 * @returns {{ ok: true, value: object } | { ok: false, message: string }}
 */
export function normalizeRecordEventInput(body) {
  const src = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const userId = parsePositiveInt(src.userId);
  if (!Number.isFinite(userId)) {
    return { ok: false, message: 'userId is required' };
  }

  const moduleKey = String(src.moduleKey || '').trim().toLowerCase();
  if (!MODULE_KEYS.includes(moduleKey)) {
    return { ok: false, message: 'Unsupported moduleKey' };
  }

  const actionKey = String(src.actionKey || '').trim().toLowerCase();
  if (!ACTION_KEYS.includes(actionKey)) {
    return { ok: false, message: 'Unsupported actionKey' };
  }

  const durationMs = Number(src.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > MAX_DURATION_MS) {
    return { ok: false, message: 'durationMs must be between 0 and 120000' };
  }

  const statusRaw = String(src.status || 'ok').trim().toLowerCase();
  const status = ['ok', 'denied', 'error', 'aborted'].includes(statusRaw) ? statusRaw : 'ok';

  const triggerRaw = String(src.triggerSource || 'user_tap').trim().toLowerCase();
  const triggerSource = ['user_tap', 'auto_open'].includes(triggerRaw) ? triggerRaw : 'user_tap';

  const platform = String(src.platform || '').trim().slice(0, 16) || null;
  const appVersion = String(src.appVersion || '').trim().slice(0, 32) || null;

  let metaJson = null;
  if (src.meta != null && typeof src.meta === 'object' && !Array.isArray(src.meta)) {
    try {
      metaJson = JSON.stringify(src.meta);
    } catch {
      metaJson = null;
    }
  }

  return {
    ok: true,
    value: {
      userId,
      moduleKey,
      actionKey,
      durationMs: Math.round(durationMs),
      status,
      triggerSource,
      platform,
      appVersion,
      metaJson,
    },
  };
}

/**
 * Normalize list query filters.
 * @param {Record<string, unknown>} query
 * @returns {{ ok: true, value: object } | { ok: false, message: string }}
 */
export function normalizeListEventsQuery(query) {
  const q = query && typeof query === 'object' ? query : {};
  const viewerUserId = parsePositiveInt(q.viewerUserId);
  if (!Number.isFinite(viewerUserId)) {
    return { ok: false, message: 'viewerUserId is required' };
  }

  const targetUserId = parsePositiveInt(q.userId ?? q.targetUserId);
  if (!Number.isFinite(targetUserId)) {
    return { ok: false, message: 'userId is required' };
  }

  const moduleKey = q.moduleKey != null && String(q.moduleKey).trim()
    ? String(q.moduleKey).trim().toLowerCase()
    : null;
  if (moduleKey && !MODULE_KEYS.includes(moduleKey)) {
    return { ok: false, message: 'Unsupported moduleKey' };
  }

  const actionKey = q.actionKey != null && String(q.actionKey).trim()
    ? String(q.actionKey).trim().toLowerCase()
    : null;
  if (actionKey && !ACTION_KEYS.includes(actionKey)) {
    return { ok: false, message: 'Unsupported actionKey' };
  }

  const fromIso = q.from ? String(q.from).trim() : null;
  const toIso = q.to ? String(q.to).trim() : null;
  if (fromIso && Number.isNaN(Date.parse(fromIso))) {
    return { ok: false, message: 'from must be a valid ISO datetime' };
  }
  if (toIso && Number.isNaN(Date.parse(toIso))) {
    return { ok: false, message: 'to must be a valid ISO datetime' };
  }

  let limit = Number(q.limit);
  if (!Number.isFinite(limit) || limit <= 0) limit = DEFAULT_LIST_LIMIT;
  limit = Math.min(MAX_LIST_LIMIT, Math.trunc(limit));

  return {
    ok: true,
    value: {
      viewerUserId,
      targetUserId,
      moduleKey,
      actionKey,
      fromIso,
      toIso,
      limit,
    },
  };
}

/**
 * Build summary stats for a list of duration samples.
 * @param {Array<{ durationMs: number }>} rows
 */
export function buildDurationSummary(rows) {
  const samples = (rows || [])
    .map((r) => Number(r.durationMs))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (samples.length === 0) {
    return { count: 0, avgMs: null, minMs: null, maxMs: null, p95Ms: null };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, n) => acc + n, 0);
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    count: sorted.length,
    avgMs: Math.round(sum / sorted.length),
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    p95Ms: sorted[p95Index],
  };
}
