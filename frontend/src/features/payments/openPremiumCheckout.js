import { App } from '@capacitor/app';
import { apiFetch } from '../../shared/services/apiFetch.js';
import { getApiBaseUrl } from '../../config/api.config.js';
import { savePendingPremiumOrder } from './services/premiumApi.js';
import {
  getCheckoutPlatform,
  openExternalUrl,
  startNativeUpiIntent,
} from '../../shared/plugins/cashfreeCheckoutPlugin.js';
import {
  memberCheckoutErrorMessage,
  nativeCheckoutResultForJs,
  shouldFallbackToJsCheckout,
  shouldUseNativeUpiCheckout,
} from './domain/nativePremiumCheckout.rules.js';
import {
  buildPremiumPayPageUrl,
  buildPremiumPaidReturnUrl,
  externalBrowserCheckoutResult,
  resolvePremiumWebOrigin,
  shouldUseExternalWebCheckout,
} from './domain/externalPremiumCheckout.rules.js';

const SDK_SRC = 'https://sdk.cashfree.com/js/v3/cashfree.js';

function loadCashfreeScript() {
  if (typeof window !== 'undefined' && typeof window.Cashfree === 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cashfree-sdk="v3"]');
    const finish = () => {
      if (typeof window.Cashfree === 'function') resolve();
      else reject(new Error('Cashfree could not load'));
    };
    if (existing) {
      existing.addEventListener('load', finish, { once: true });
      existing.addEventListener('error', () => reject(new Error('Cashfree could not load')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = SDK_SRC;
    script.async = true;
    script.dataset.cashfreeSdk = 'v3';
    script.onload = finish;
    script.onerror = () => reject(new Error('Cashfree could not load'));
    document.body.appendChild(script);
  });
}

async function createPremiumSession({ userId, returnUrl, fetchApi }) {
  const response = await fetchApi('/api/payments/create-premium-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, returnUrl }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body?.data?.paymentSessionId) {
    throw new Error(body?.message || 'Payment could not start');
  }
  return body.data;
}

async function openJsModalCheckout({ paymentSessionId, mode, loadScript }) {
  await loadScript();
  const cashfree = window.Cashfree({ mode: mode === 'production' ? 'production' : 'sandbox' });
  const result = await cashfree.checkout({
    paymentSessionId,
    redirectTarget: '_modal',
  });
  if (result?.error) {
    throw new Error(result.error.message || 'Payment could not open');
  }
  return result;
}

async function openSystemBrowser(url, openUrl) {
  const target = String(url || '').trim();
  if (!target) throw new Error('Payment page could not open');
  if (typeof openUrl === 'function') {
    await openUrl(target);
    return;
  }
  try {
    // Android: hand the page to Chrome. window.open stays inside the WebView because
    // wellnessvalley.in is in Capacitor allowNavigation. iOS/web reject UNAVAILABLE.
    await openExternalUrl(target);
    return;
  } catch {
    // Not Android (or older APK without the method) — fall through.
  }
  try {
    await App.openUrl({ url: target });
    return;
  } catch {
    // @capacitor/app v8 removed openUrl — fall through to window.open.
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    // Capacitor iOS/Android hand a target=_blank open to the system browser and
    // return null for the window handle — null is NOT a failure here (and with
    // `noopener` it is always null), so only a thrown error means it failed.
    try {
      window.open(target, '_blank');
      return;
    } catch {
      // fall through to the error below
    }
  }
  throw new Error('Payment page could not open');
}

/**
 * Ask the server for a Premium payment session, then open checkout.
 * Native iOS/Android: system browser → wellnessvalley.in/premium/pay → return to app.
 * Web: Cashfree JS modal. Android may still try native UPI only when external web is off.
 * @param {{ userId: string|number }} input
 * @param {object} [deps]
 */
export async function openPremiumCheckout({ userId }, deps = {}) {
  const fetchApi = deps.apiFetch || apiFetch;
  const savePending = deps.savePendingPremiumOrder || savePendingPremiumOrder;
  const loadScript = deps.loadCashfreeScript || loadCashfreeScript;
  const startNative = deps.startNativeUpiIntent || startNativeUpiIntent;
  const openJs = deps.openJsCheckout || openJsModalCheckout;
  const openBrowser = deps.openExternalBrowser || openSystemBrowser;
  const platformInfo = deps.platformInfo || getCheckoutPlatform();
  const apiBaseUrl = deps.apiBaseUrl || getApiBaseUrl();
  const webOrigin = deps.webOrigin || resolvePremiumWebOrigin(apiBaseUrl);

  const useExternal = shouldUseExternalWebCheckout(platformInfo);
  const returnUrl = useExternal
    ? buildPremiumPaidReturnUrl(webOrigin)
    : (typeof window !== 'undefined' ? window.location.href : '');

  const session = await createPremiumSession({ userId, returnUrl, fetchApi });
  savePending({ userId, orderId: session.orderId });

  if (useExternal) {
    const payUrl = buildPremiumPayPageUrl({
      webOrigin,
      paymentSessionId: session.paymentSessionId,
      orderId: session.orderId,
      mode: session.mode,
      baseAmount: session.baseAmount,
      amount: session.amount,
    });
    if (!payUrl) throw new Error('Payment page could not open');
    await openBrowser(payUrl, deps.openUrl);
    return { orderId: session.orderId, result: externalBrowserCheckoutResult() };
  }

  if (shouldUseNativeUpiCheckout(platformInfo)) {
    try {
      const nativeResult = await startNative({
        paymentSessionId: session.paymentSessionId,
        orderId: session.orderId,
        mode: session.mode,
      });
      return { orderId: session.orderId, result: nativeCheckoutResultForJs(nativeResult) };
    } catch (error) {
      if (!shouldFallbackToJsCheckout(error)) {
        const mapped = new Error(memberCheckoutErrorMessage(error));
        mapped.code = error?.code;
        throw mapped;
      }
    }
  }

  const result = await openJs({
    paymentSessionId: session.paymentSessionId,
    mode: session.mode,
    loadScript,
  });
  return { orderId: session.orderId, result };
}
