import { createEntitlementStore } from '../domain/entitlementStore';
import { fetchReportAccess } from '../../reports/services/reportAccessApi';
import { addAppStateListener } from '../../../shared/services/nativeLifecycle/index.js';

const ENTITLEMENT_KEY = 'wv.entitlement.v1';

function entitlementStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readEntitlementMap() {
  try {
    const raw = entitlementStorage()?.getItem(ENTITLEMENT_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** One shared trial / report answer for every screen. */
export const entitlementStore = createEntitlementStore({
  recall(userId) {
    const row = readEntitlementMap()[String(userId)];
    return row && typeof row === 'object' ? row : null;
  },
  remember(userId, status) {
    const box = entitlementStorage();
    if (!box) return;
    const all = readEntitlementMap();
    all[String(userId)] = status;
    box.setItem(ENTITLEMENT_KEY, JSON.stringify(all));
  },
  loadStatus: async (userId) => {
    const report = await fetchReportAccess(userId);
    return {
      entitlementPacket: true,
      reportConfirmed: report != null,
      report,
    };
  },
});

const watchCounts = new Map();
let foregroundAttached = false;

function refreshWatchedUsers() {
  watchCounts.forEach((_count, userId) => {
    entitlementStore.load(userId, { force: true });
  });
}

function attachForegroundRefresh() {
  if (foregroundAttached || typeof document === 'undefined') return;
  foregroundAttached = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshWatchedUsers();
  });
  addAppStateListener((state) => {
    if (state?.isActive) refreshWatchedUsers();
  }).catch(() => {});
}

/** Refresh this member when the app returns. Several screens share one listener. */
export function watchEntitlementUser(userId) {
  const key = String(userId || '').trim();
  if (!key) return () => {};
  attachForegroundRefresh();
  watchCounts.set(key, (watchCounts.get(key) || 0) + 1);
  return () => {
    const next = (watchCounts.get(key) || 1) - 1;
    if (next <= 0) watchCounts.delete(key);
    else watchCounts.set(key, next);
  };
}
