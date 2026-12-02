/**
 * Shared trial / report entitlement per member.
 * Pure: loader and clock are injected.
 */
import {
  applyEntitlementFreshness,
  blankEntitlement,
  reduceEntitlement,
  snapshotFromStored,
} from './entitlementSnapshot.js';

export const ENTITLEMENT_TTL_MS = 5 * 60 * 1000;

/**
 * @param {{
 *   loadStatus: (userId: string) => Promise<object|null>,
 *   now?: () => number,
 *   recall?: (userId: string) => object|null,
 *   remember?: (userId: string, status: object) => void,
 * }} deps
 */
export function createEntitlementStore({
  loadStatus,
  now = Date.now,
  recall = () => null,
  remember = () => {},
}) {
  const entries = new Map();
  const inflight = new Map();
  const listeners = new Map();

  const keyOf = (userId) => String(userId ?? '').trim();

  function emit(key, status) {
    const set = listeners.get(key);
    if (set) set.forEach((listener) => listener(status));
  }

  function recalled(key) {
    if (!key) return blankEntitlement();
    try {
      const saved = recall(key);
      if (saved && typeof saved === 'object') return snapshotFromStored(saved);
    } catch {
      // A bad saved answer must not block the live check.
    }
    return blankEntitlement();
  }

  function storedStatus(key) {
    return entries.get(key)?.status || recalled(key);
  }

  function getStatus(userId) {
    const key = keyOf(userId);
    return applyEntitlementFreshness(storedStatus(key), now());
  }

  function subscribe(userId, listener) {
    const key = keyOf(userId);
    if (!key) return () => {};
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(listener);
    return () => listeners.get(key)?.delete(listener);
  }

  /**
   * @param {string|number|null} userId
   * @param {{ force?: boolean }} [options]
   * @returns {Promise<object>}
   */
  function load(userId, { force = false } = {}) {
    const key = keyOf(userId);
    if (!key) return Promise.resolve(blankEntitlement());

    const entry = entries.get(key);
    const fresh = entry && now() - entry.checkedAt < ENTITLEMENT_TTL_MS;
    if (!force && fresh && entry.status.reportLoaded === true) {
      return Promise.resolve(getStatus(key));
    }

    const execute = () => (async () => {
      const prior = storedStatus(key);
      try {
        const answer = await loadStatus(key);
        const reduced = reduceEntitlement(prior, answer);
        if (!reduced.write) {
          emit(key, prior);
          return applyEntitlementFreshness(prior, now());
        }
        const status = { ...reduced.status, confirmedAt: now() };
        entries.set(key, { status, checkedAt: now() });
        try { remember(key, status); } catch { /* storage full or blocked */ }
        emit(key, status);
        return applyEntitlementFreshness(status, now());
      } catch {
        emit(key, prior);
        return applyEntitlementFreshness(prior, now());
      }
    })();

    let promise;
    if (inflight.has(key)) {
      if (!force) return inflight.get(key);
      const previous = inflight.get(key);
      promise = previous.then(execute, execute);
    } else {
      promise = execute();
    }
    inflight.set(key, promise);
    promise.finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
    return promise;
  }

  function applyReport(userId, report) {
    const key = keyOf(userId);
    if (!key || !report) return getStatus(userId);
    const reduced = reduceEntitlement(storedStatus(key), {
      entitlementPacket: true,
      reportConfirmed: true,
      report,
    });
    if (!reduced.write) return getStatus(key);
    const status = { ...reduced.status, confirmedAt: now() };
    entries.set(key, { status, checkedAt: now() });
    try { remember(key, status); } catch { /* storage full or blocked */ }
    emit(key, status);
    return getStatus(key);
  }

  return { getStatus, subscribe, load, applyReport };
}
