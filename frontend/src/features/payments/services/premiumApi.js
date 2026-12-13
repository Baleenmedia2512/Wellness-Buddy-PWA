import { apiFetch } from '../../../shared/services/apiFetch.js';
import {
  parsePendingPremiumOrder,
  shouldKeepPendingPremiumOrder,
} from '../domain/pendingPremiumOrder.js';
import { classifyPremiumConfirmOutcome } from '../domain/externalPremiumCheckout.rules.js';
import { normalizePremiumQuote } from '../domain/premiumPlan.js';

const PENDING_KEY = 'wv.pendingPremiumOrder';
const inFlightConfirms = new Map();

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Remember an order that Cashfree is about to take payment for. */
export function savePendingPremiumOrder({ userId, orderId }) {
  try {
    storage()?.setItem(PENDING_KEY, JSON.stringify({ userId, orderId, startedAt: Date.now() }));
  } catch {
    // Storage full or blocked: payment still works, only late confirm is lost.
  }
}

function clearPendingPremiumOrder() {
  try {
    storage()?.removeItem(PENDING_KEY);
  } catch {
    // ignore
  }
}

function readPendingPremiumOrder(userId) {
  const pending = parsePendingPremiumOrder(storage()?.getItem(PENDING_KEY), Date.now());
  if (!pending) {
    clearPendingPremiumOrder();
    return null;
  }
  return pending.userId === String(userId) ? pending : null;
}

/** Ask the server to check one order with Cashfree. Deduplicated per orderId. Never throws. */
async function confirmPremiumOrder({ userId, orderId }) {
  const key = `${String(userId)}:${String(orderId)}`;
  if (inFlightConfirms.has(key)) {
    return inFlightConfirms.get(key);
  }
  const promise = (async () => {
    try {
      const response = await apiFetch('/api/payments/confirm-premium-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, orderId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.data) return null;
      return { premium: body.data.premium === true, status: String(body.data.status || '') };
    } catch {
      return null;
    } finally {
      inFlightConfirms.delete(key);
    }
  })();
  inFlightConfirms.set(key, promise);
  return promise;
}

/**
 * Confirm one specific order (e.g. from a deep-link return) and classify the outcome.
 * Updates pending order storage so failed/paid orders are cleared and pending ones retry later.
 * @param {{ userId: string|number, orderId: string }} input
 * @returns {Promise<{ outcome: 'paid'|'pending'|'failed'|'network_error', premium: boolean, status: string }>}
 */
export async function confirmPremiumOrderById({ userId, orderId }) {
  const cleanOrderId = String(orderId || '').trim();
  if (!cleanOrderId) {
    return { outcome: 'failed', premium: false, status: '' };
  }
  const answer = await confirmPremiumOrder({ userId, orderId: cleanOrderId });
  const outcome = classifyPremiumConfirmOutcome(answer);
  if (answer && !shouldKeepPendingPremiumOrder(answer)) {
    const current = readPendingPremiumOrder(userId);
    if (!current || current.orderId === cleanOrderId) {
      clearPendingPremiumOrder();
    }
  }
  return {
    outcome,
    premium: answer?.premium === true,
    status: String(answer?.status || ''),
  };
}

/**
 * Confirm the payment this device started, if any.
 * @param {string|number} userId
 * @returns {Promise<boolean>} true when the server confirmed the payment
 */
export async function confirmPendingPremiumOrder(userId) {
  const pending = readPendingPremiumOrder(userId);
  if (!pending) return false;
  const { outcome, premium } = await confirmPremiumOrderById({
    userId,
    orderId: pending.orderId,
  });
  if (outcome === 'network_error') return false; // Network problem: keep it and try next time.
  return premium;
}

/** True while this device has a started payment that is not confirmed yet. */
export function hasPendingPremiumOrder(userId) {
  return readPendingPremiumOrder(userId) != null;
}

/**
 * Premium price for this member's Community Position (base + GST).
 * @param {string|number} userId
 * @returns {Promise<{ quote: object|null, message: string }>}
 */
export async function fetchPremiumQuote(userId) {
  try {
    const response = await apiFetch(
      `/api/payments/premium-quote?userId=${encodeURIComponent(userId)}`,
      { method: 'GET', cache: 'no-store' },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        quote: null,
        message: body?.message || body?.error?.message || 'Could not load Premium price',
      };
    }
    const quote = normalizePremiumQuote(body?.data);
    if (!quote) {
      return { quote: null, message: 'Could not load Premium price' };
    }
    return { quote, message: '' };
  } catch {
    return { quote: null, message: 'Could not load Premium price' };
  }
}

/**
 * Active Premium window for this member.
 * @param {string|number} userId
 * @returns {Promise<{
 *   premium: boolean,
 *   daysLeft: number|null,
 *   expiresAt: string|null,
 *   expiresAtDisplay: string|null,
 *   showExpiryWarning: boolean,
 * }|null>} null when the server could not be reached.
 * `confirmed: false` is a network or database failure, not a Free member.
 */
export async function fetchPremiumStatus(userId) {
  try {
    const response = await apiFetch(
      `/api/payments/premium-status?userId=${encodeURIComponent(userId)}`,
      { method: 'GET', cache: 'no-store' },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body?.data?.premium !== 'boolean') {
      return { confirmed: false, status: null };
    }
    if (body.data.lookupOk === false) return { confirmed: false, status: null };
    return {
      confirmed: true,
      status: {
        premium: body.data.premium === true,
        daysLeft: Number.isFinite(Number(body.data.daysLeft)) ? Number(body.data.daysLeft) : null,
        expiresAt: typeof body.data.expiresAt === 'string' && body.data.expiresAt.trim()
          ? body.data.expiresAt.trim()
          : null,
        expiresAtDisplay: typeof body.data.expiresAtDisplay === 'string' && body.data.expiresAtDisplay.trim()
          ? body.data.expiresAtDisplay.trim()
          : null,
        showExpiryWarning: body.data.showExpiryWarning === true,
      },
    };
  } catch {
    return { confirmed: false, status: null };
  }
}
