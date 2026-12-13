/**
 * Client-side 4-digit PIN & Reset PIN link helpers (pure — no React/Capacitor I/O).
 */

export const PIN_LENGTH = 4;

/**
 * @param {unknown} pin
 * @returns {boolean}
 */
export function isValidPin(pin) {
  return typeof pin === 'string' && /^\d{4}$/.test(pin);
}

/**
 * Validate new PIN + confirmation pair on the client before submitting.
 * @param {string} pin
 * @param {string} confirmPin
 * @returns {{ ok: boolean, message?: string }}
 */
export function validatePinPair(pin, confirmPin) {
  const p = String(pin || '').trim();
  const c = String(confirmPin || '').trim();
  if (!isValidPin(p)) {
    return { ok: false, message: 'Please enter a 4-digit numeric PIN.' };
  }
  if (!isValidPin(c)) {
    return { ok: false, message: 'Please confirm your 4-digit PIN.' };
  }
  if (p !== c) {
    return { ok: false, message: 'PINs do not match. Please try again.' };
  }
  return { ok: true };
}

/**
 * Extract a PIN reset token from either:
 *   - Native deep link: wellnessvalley://auth/reset-pin?token=...
 *   - Web return URL:   https://.../?resetPinToken=... or .../auth/reset-pin?token=...
 *
 * @param {string|null|undefined} rawUrl
 * @returns {string|null}
 */
export function extractResetPinTokenFromUrl(rawUrl) {
  const text = String(rawUrl || '').trim();
  if (!text) return null;

  const isDeepLink = /^wellnessvalley:\/\/auth\/reset-pin(?:\?|#|$)/i.test(text);
  const hasWebParam = /[?&](?:resetPinToken|reset_pin_token)=/i.test(text);
  const isResetPath = /\/auth\/reset-pin(?:\?|#|$)/i.test(text);

  if (!isDeepLink && !hasWebParam && !isResetPath) return null;

  try {
    const parsed = new URL(text);
    const token =
      parsed.searchParams.get('resetPinToken')
      || parsed.searchParams.get('reset_pin_token')
      || parsed.searchParams.get('token')
      || '';
    const trimmed = token.trim();
    return trimmed.length >= 16 ? trimmed : null;
  } catch {
    const match = /[?&](?:resetPinToken|reset_pin_token|token)=([^&#]+)/i.exec(text);
    if (!match) return null;
    try {
      const decoded = decodeURIComponent(match[1]).trim();
      return decoded.length >= 16 ? decoded : null;
    } catch {
      return null;
    }
  }
}

/**
 * Read a `resetPinToken` from window.location.search (Web) and strip it from the URL
 * so refreshing doesn't replay a consumed token.
 * @returns {string|null}
 */
export function consumeResetPinTokenFromWindow() {
  if (typeof window === 'undefined' || !window.location) return null;
  const token = extractResetPinTokenFromUrl(window.location.href);
  if (!token) return null;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('resetPinToken');
    url.searchParams.delete('reset_pin_token');
    if (/\/auth\/reset-pin\/?$/i.test(url.pathname)) {
      url.searchParams.delete('token');
    }
    window.history?.replaceState?.({}, '', url.toString());
  } catch {
    /* ignore history errors in restricted WebViews */
  }
  return token;
}

/**
 * Mask a phone number for display on the PIN screen (e.g. "+91 ••••••3211").
 * @param {string} phone
 * @returns {string}
 */
export function maskPhoneDisplay(phone) {
  const clean = String(phone || '').trim();
  if (clean.length <= 4) return clean;
  const tail = clean.slice(-4);
  if (clean.startsWith('+') && clean.length > 10) {
    const dial = clean.slice(0, clean.length - 10);
    return `${dial} ••••••${tail}`;
  }
  return `••••••${tail}`;
}
