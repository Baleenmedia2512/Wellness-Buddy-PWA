import { createPremiumStatusStore } from '../domain/premiumStatusStore';
import {
  confirmPendingPremiumOrder,
  confirmPremiumOrderById,
  fetchPremiumStatus,
  hasPendingPremiumOrder,
  savePendingPremiumOrder,
} from './premiumApi';
import { extractPremiumReturnFromUrl } from '../domain/externalPremiumCheckout.rules';
import { fetchReportAccess } from '../../reports/services/reportAccessApi';
import { markPremiumSuccessPending } from './premiumSuccess';
import { addAppStateListener } from '../../../shared/services/nativeLifecycle/index.js';

const MEMBERSHIP_KEY = 'wv.premiumMembership.v1';

function membershipStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readMembershipMap() {
  try {
    const raw = membershipStorage()?.getItem(MEMBERSHIP_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const OPTIMISTIC_PREMIUM = {
  premium: true,
  daysLeft: null,
  expiresAt: null,
  expiresAtDisplay: null,
  showExpiryWarning: false,
};

/** One shared Premium and trial answer for every screen. */
export const premiumStatusStore = createPremiumStatusStore({
  recall(userId) {
    const row = readMembershipMap()[String(userId)];
    return row && typeof row === 'object' ? row : null;
  },
  remember(userId, status) {
    const box = membershipStorage();
    if (!box) return;
    const all = readMembershipMap();
    all[String(userId)] = status;
    box.setItem(MEMBERSHIP_KEY, JSON.stringify(all));
  },
  loadStatus: async (userId) => {
    const justPaid = await confirmPendingPremiumOrder(userId);
    if (justPaid) markPremiumSuccessPending(userId);
    const [premium, report] = await Promise.all([
      fetchPremiumStatus(userId),
      fetchReportAccess(userId),
    ]);
    const premiumConfirmed = premium?.confirmed === true || (justPaid && premium?.confirmed !== true);
    return {
      entitlementPacket: true,
      premiumConfirmed,
      premium: premium?.confirmed === true
        ? premium.status
        : (justPaid ? OPTIMISTIC_PREMIUM : null),
      reportConfirmed: report != null,
      report,
    };
  },
  hasPending: hasPendingPremiumOrder,
});

const watchCounts = new Map();
let foregroundAttached = false;

function refreshWatchedUsers() {
  watchCounts.forEach((_count, userId) => {
    premiumStatusStore.load(userId, { force: true });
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

// Orders with a final answer (paid/failed) on this session: never re-processed.
const handledDeepLinkOrders = new Set();
// Orders currently being verified: concurrent returns are ignored.
const inFlightDeepLinkOrders = new Set();
const DEEP_LINK_VERIFY_ATTEMPTS = 3;
const DEEP_LINK_RETRY_DELAY_MS = 2000;

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Handle a return deep link from the external browser (/premium/paid or /premium/cancel).
 * Always verifies payment status with the backend before unlocking Premium,
 * prevents duplicate processing, and updates the shared status store + UI.
 * @param {{ userId: string|number, rawUrl: string, onNotify?: (message: string) => void }} input
 * @returns {Promise<{ handled: boolean, outcome?: string }>}
 */
export async function handlePremiumDeepLinkReturn({ userId, rawUrl, onNotify }) {
  const parsed = extractPremiumReturnFromUrl(rawUrl);
  if (!parsed) return { handled: false };

  const uid = String(userId || '').trim();
  if (!uid) return { handled: true, outcome: 'no_user' };

  if (parsed.type === 'cancel') {
    return { handled: true, outcome: 'cancelled' };
  }

  const orderId = parsed.orderId;
  if (orderId) {
    const dedupeKey = `${uid}:${orderId}`;
    // Block only concurrent duplicates (same order, already in progress) and
    // orders that reached a final answer (paid or failed). Pending / network
    // errors stay retryable so a later return link can verify them again.
    if (handledDeepLinkOrders.has(dedupeKey) || inFlightDeepLinkOrders.has(dedupeKey)) {
      return { handled: true, outcome: 'duplicate' };
    }
    inFlightDeepLinkOrders.add(dedupeKey);
    savePendingPremiumOrder({ userId: uid, orderId });

    try {
      let lastOutcome = 'network_error';
      for (let attempt = 0; attempt < DEEP_LINK_VERIFY_ATTEMPTS; attempt += 1) {
        const result = await confirmPremiumOrderById({ userId: uid, orderId });
        lastOutcome = result.outcome;
        if (lastOutcome === 'paid') {
          handledDeepLinkOrders.add(dedupeKey);
          markPremiumSuccessPending(uid);
          await premiumStatusStore.load(uid, { force: true });
          return { handled: true, outcome: 'paid' };
        }
        if (lastOutcome === 'failed') {
          handledDeepLinkOrders.add(dedupeKey);
          await premiumStatusStore.load(uid, { force: true });
          onNotify?.('Payment was not completed. You can try again anytime.');
          return { handled: true, outcome: 'failed' };
        }
        if (attempt < DEEP_LINK_VERIFY_ATTEMPTS - 1) {
          await waitMs(DEEP_LINK_RETRY_DELAY_MS);
        }
      }

      await premiumStatusStore.load(uid, { force: true });
      if (lastOutcome === 'pending') {
        onNotify?.('Payment is still being confirmed. Premium will unlock automatically once completed.');
      }
      return { handled: true, outcome: lastOutcome };
    } finally {
      inFlightDeepLinkOrders.delete(dedupeKey);
    }
  }

  // Return URL without order_id: fall back to verifying any pending order saved on this device.
  await premiumStatusStore.load(uid, { force: true });
  return { handled: true, outcome: 'refreshed' };
}

/** Drop the blue theme without deleting the saved membership of any member. */
export function clearPremiumThemeClass() {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.remove('premium-theme');
}

/**
 * Paint the saved membership colour before React mounts a gate.
 * Uses the same freshness rules as the home card. Does not write storage.
 */
export function applyCachedPremiumTheme(userId) {
  if (typeof document === 'undefined') return;
  const key = String(userId || '').trim();
  if (!key) {
    clearPremiumThemeClass();
    return;
  }
  const status = premiumStatusStore.getStatus(key);
  if (status?.premium === true) document.documentElement.classList.add('premium-theme');
  else clearPremiumThemeClass();
}
