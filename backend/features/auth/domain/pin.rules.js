/**
 * 4-digit PIN authentication & email-verified PIN reset rules (pure — no I/O).
 */
import crypto from 'crypto';

export const PIN_LENGTH = 4;
export const MAX_FAILED_PIN_ATTEMPTS = 5;
export const PIN_LOCKOUT_MINUTES = 15;
export const PIN_SETUP_TOKEN_TTL_MS = 15 * 60 * 1000;
export const PIN_RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
export const PIN_RESET_OTP_LENGTH = 4;
export const PIN_RESET_OTP_TTL_MS = 10 * 60 * 1000;
export const PIN_RESET_SESSION_TTL_MS = 15 * 60 * 1000;
export const MAX_FAILED_RESET_OTP_ATTEMPTS = 5;
export const PIN_RESET_VERIFY_PAGE_PATH = '/auth/verify-pin-reset';

const DEFAULT_DEV_BASE = 'http://localhost:3000';
const DEFAULT_PROD_BASE = 'https://wellnessvalley.in';

function pinTokenSecret(env = process.env) {
  return String(
    env.PIN_AUTH_TOKEN_SECRET
    || env.APPROVAL_TOKEN_SECRET
    || env.CRON_SECRET
    || 'wellness-valley-pin-auth-secret',
  );
}

/**
 * True iff `pin` is strictly 4 ASCII digits.
 * @param {unknown} pin
 * @returns {boolean}
 */
export function isValidPin(pin) {
  return typeof pin === 'string' && /^\d{4}$/.test(pin);
}

/**
 * True iff `otp` is exactly PIN_RESET_OTP_LENGTH ASCII digits (email reset code).
 * @param {unknown} otp
 * @returns {boolean}
 */
export function isValidPinResetOtp(otp) {
  return typeof otp === 'string' && new RegExp(`^\\d{${PIN_RESET_OTP_LENGTH}}$`).test(otp);
}

/**
 * Validate a new PIN + confirmation pair.
 * @param {unknown} pin
 * @param {unknown} confirmPin
 * @returns {{ ok: boolean, message?: string }}
 */
export function validatePinPair(pin, confirmPin) {
  const p = String(pin ?? '').trim();
  const c = String(confirmPin ?? '').trim();
  if (!isValidPin(p)) {
    return { ok: false, message: 'PIN must be exactly 4 digits.' };
  }
  if (confirmPin !== undefined && c !== p) {
    return { ok: false, message: 'PINs do not match. Please enter the same 4-digit PIN.' };
  }
  return { ok: true };
}

function signEncoded(encoded, env = process.env) {
  return crypto
    .createHmac('sha256', pinTokenSecret(env))
    .update(encoded)
    .digest('base64url');
}

/**
 * Short-lived HMAC token minted by /api/auth/verify-otp so the user can create
 * their initial 4-digit PIN immediately after OTP verification.
 */
export function signPinSetupToken({ userId, recipient, now = Date.now() }, env = process.env) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) {
    throw new Error('Valid userId is required to sign pinSetupToken');
  }
  const payload = {
    v: 1,
    purpose: 'set_pin',
    uid,
    sub: String(recipient || '').trim(),
    exp: now + PIN_SETUP_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signEncoded(encoded, env);
  return `${encoded}.${sig}`;
}

/**
 * Verify and decode a pinSetupToken.
 * @returns {{ ok: true, userId: number, recipient: string } | { ok: false, reason: string }}
 */
export function verifyPinSetupToken(token, { now = Date.now(), env = process.env } = {}) {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) {
    return { ok: false, reason: 'invalid_format' };
  }
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signEncoded(encoded, env);
  if (sig.length !== expected.length) {
    return { ok: false, reason: 'bad_signature' };
  }
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return { ok: false, reason: 'bad_signature' };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed_payload' };
  }
  if (parsed?.purpose !== 'set_pin' || !Number.isFinite(Number(parsed?.uid)) || Number(parsed.uid) <= 0) {
    return { ok: false, reason: 'invalid_claims' };
  }
  if (typeof parsed.exp !== 'number' || now > parsed.exp) {
    return { ok: false, reason: 'expired' };
  }
  return {
    ok: true,
    userId: Number(parsed.uid),
    recipient: String(parsed.sub || ''),
  };
}

/**
 * Generate a 256-bit cryptographically random reset token (64 hex chars).
 */
export function generatePinResetToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * SHA-256 hex digest persisted in `pin_reset_tokens_table.token_hash`.
 */
export function hashPinResetToken(rawToken) {
  const clean = String(rawToken || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex');
}

/**
 * Constant-time comparison between a stored SHA-256 hash and a raw token.
 */
export function matchesPinResetTokenHash(expectedHash, rawToken) {
  const expected = String(expectedHash || '').trim().toLowerCase();
  const actual = hashPinResetToken(rawToken).toLowerCase();
  if (!expected || !actual || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

/**
 * Generate a 4-digit numeric OTP (1000–9999) for email PIN reset verification.
 */
export function generatePinResetOtp() {
  return String(crypto.randomInt(1000, 10000));
}

/**
 * Keyed HMAC-SHA256 hex digest (64 chars) of an email reset OTP bound to `resetId`.
 */
export function hashPinResetOtp(resetId, otp, env = process.env) {
  const id = String(resetId || '').trim();
  const code = String(otp || '').trim();
  if (!id || !code) return '';
  return crypto
    .createHmac('sha256', pinTokenSecret(env))
    .update(`pin_reset_otp:${id}:${code}`)
    .digest('hex');
}

/**
 * Constant-time comparison for an email PIN reset OTP.
 */
export function matchesPinResetOtpHash(expectedHash, resetId, otp, env = process.env) {
  const expected = String(expectedHash || '').trim().toLowerCase();
  const actual = hashPinResetOtp(resetId, otp, env).toLowerCase();
  if (!expected || !actual || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

/**
 * Short-lived HMAC token minted after the user verifies their email OTP in-app,
 * authorizing POST /api/auth/reset-pin to save a new 4-digit PIN.
 */
export function signPinResetSessionToken(
  { resetId, userId, email, now = Date.now() },
  env = process.env,
) {
  const rid = String(resetId || '').trim();
  const uid = Number(userId);
  if (!rid || !Number.isFinite(uid) || uid <= 0) {
    throw new Error('Valid resetId and userId are required to sign pinResetSessionToken');
  }
  const payload = {
    v: 1,
    purpose: 'reset_pin',
    rid,
    uid,
    email: String(email || '').trim().toLowerCase(),
    exp: now + PIN_RESET_SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signEncoded(encoded, env);
  return `${encoded}.${sig}`;
}

/**
 * Verify and decode a pinResetSessionToken.
 * @returns {{ ok: true, resetId: string, userId: number, email: string } | { ok: false, reason: string }}
 */
export function verifyPinResetSessionToken(token, { now = Date.now(), env = process.env } = {}) {
  const raw = String(token || '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) {
    return { ok: false, reason: 'invalid_format' };
  }
  const encoded = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signEncoded(encoded, env);
  if (sig.length !== expected.length) {
    return { ok: false, reason: 'bad_signature' };
  }
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return { ok: false, reason: 'bad_signature' };
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'malformed_payload' };
  }
  if (
    parsed?.purpose !== 'reset_pin'
    || !parsed?.rid
    || !Number.isFinite(Number(parsed?.uid))
    || Number(parsed.uid) <= 0
  ) {
    return { ok: false, reason: 'invalid_claims' };
  }
  if (typeof parsed.exp !== 'number' || now > parsed.exp) {
    return { ok: false, reason: 'expired' };
  }
  return {
    ok: true,
    resetId: String(parsed.rid),
    userId: Number(parsed.uid),
    email: String(parsed.email || ''),
  };
}

/**
 * Check whether an account is currently locked out from PIN attempts.
 */
export function evaluatePinLockout({ lockedUntil, now = Date.now() } = {}) {
  if (!lockedUntil) return { locked: false, remainingMinutes: 0 };
  const ts = lockedUntil instanceof Date ? lockedUntil.getTime() : Date.parse(String(lockedUntil));
  if (!Number.isFinite(ts) || ts <= now) {
    return { locked: false, remainingMinutes: 0 };
  }
  const remainingMinutes = Math.max(1, Math.ceil((ts - now) / 60000));
  return { locked: true, remainingMinutes };
}

/**
 * Compute the next failure counter & optional lockout deadline after a wrong PIN.
 */
export function nextLockoutAfterFailure({ failedAttempts = 0, now = Date.now() } = {}) {
  const nextAttempts = Number(failedAttempts || 0) + 1;
  if (nextAttempts >= MAX_FAILED_PIN_ATTEMPTS) {
    return {
      failedAttempts: nextAttempts,
      lockedUntil: new Date(now + PIN_LOCKOUT_MINUTES * 60 * 1000),
      locked: true,
      remainingAttempts: 0,
    };
  }
  return {
    failedAttempts: nextAttempts,
    lockedUntil: null,
    locked: false,
    remainingAttempts: MAX_FAILED_PIN_ATTEMPTS - nextAttempts,
  };
}

/**
 * Resolve public backend base URL for email verification links.
 */
export function resolvePinResetBackendBaseUrl(req, env = process.env) {
  const configured = String(
    env.PIN_RESET_BASE_URL
    || env.PUBLIC_API_BASE_URL
    || env.NEXT_PUBLIC_API_BASE_URL
    || env.API_BASE_URL
    || '',
  ).trim();
  if (configured) return configured.replace(/\/+$/, '');

  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim();
  if (host) {
    const protoHeader = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
    const isLocal = /^localhost(?::\d+)?$/i.test(host) || /^127\.0\.0\.1(?::\d+)?$/.test(host);
    const proto = protoHeader || (isLocal ? 'http' : 'https');
    return `${proto}://${host}`.replace(/\/+$/, '');
  }

  return env.NODE_ENV === 'production' ? DEFAULT_PROD_BASE : DEFAULT_DEV_BASE;
}

/**
 * Validate a web returnUrl sent by the frontend so redirects cannot be abused
 * as an open redirect to untrusted domains.
 */
export function sanitizeWebReturnUrl(rawUrl, env = process.env) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const hostname = parsed.hostname.toLowerCase();
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  const isAllowedDomain = isLocal
    || hostname === 'wellnessvalley.in'
    || hostname.endsWith('.wellnessvalley.in')
    || hostname === 'wellnessvalley.app'
    || hostname.endsWith('.wellnessvalley.app')
    || hostname.endsWith('.vercel.app');

  const extraHosts = String(env.ALLOWED_WEB_RETURN_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  if (!isAllowedDomain && !extraHosts.includes(hostname)) {
    return null;
  }

  // Strip any pre-existing query/hash so we append resetPinToken cleanly.
  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') || parsed.origin;
}

export function normalizePlatform(raw) {
  const p = String(raw || '').trim().toLowerCase();
  if (p === 'android' || p === 'ios' || p === 'web') return p;
  return 'web';
}

/**
 * Convert a stored team_table.PhoneNumber (10-digit Indian national or E.164)
 * into E.164 for client PIN login calls (`validatePinLogin` requires E.164).
 */
export function toE164PhoneForClient(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  if (/^\+\d{8,15}$/.test(raw)) return raw;
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length >= 8 && digits.length <= 15) return `+${digits}`;
  return '';
}

export function maskEmailAddress(email) {
  const clean = String(email || '').trim();
  const at = clean.indexOf('@');
  if (at <= 0) return '';
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build transactional email with a 4-digit OTP for in-app PIN reset verification.
 */
export function buildPinResetOtpEmail({ otp, userName = '', expiresMinutes = 10 } = {}) {
  const code = String(otp || '').trim();
  const greeting = userName ? `Hi ${String(userName).trim()},` : 'Hi,';
  const subject = `${code} is your Wellness Valley PIN reset verification code`;
  const text = [
    'Wellness Valley',
    '',
    greeting,
    '',
    'We received a request to reset your 4-digit login PIN.',
    'Enter this verification code in the Wellness Valley app to reset your PIN:',
    '',
    code,
    '',
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    '',
    'If you did not request a PIN reset, you can safely ignore this email.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:Arial,Helvetica,sans-serif;font-size:16px;color:#111111;line-height:1.5;margin:16px">
  <p style="font-weight:700;color:#059669;margin-bottom:12px">Wellness Valley</p>
  <p>${escapeHtml(greeting)}</p>
  <p>We received a request to reset your 4-digit login PIN. Enter this verification code inside the Wellness Valley app to continue:</p>
  <p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:20px 0;color:#064e3b">${escapeHtml(code)}</p>
  <p style="margin-top:16px;font-size:13px;color:#666666">This code expires in ${expiresMinutes} minutes and can only be used once.</p>
  <p style="margin-top:8px;font-size:13px;color:#666666">If you did not request a PIN reset, you can safely ignore this email.</p>
</body>
</html>`;

  return { subject, text, html };
}

/**
 * Build transactional email for PIN reset verification.
 */
export function buildPinResetEmail({ verifyUrl, userName = '', expiresMinutes = 30 } = {}) {
  const url = String(verifyUrl || '').trim();
  const greeting = userName ? `Hi ${String(userName).trim()},` : 'Hi,';
  const subject = 'Verify your email to reset your Wellness Valley PIN';
  const text = [
    'Wellness Valley',
    '',
    greeting,
    '',
    'We received a request to reset your 4-digit login PIN.',
    'Please verify your email address using the link below to open the Reset PIN screen:',
    '',
    url,
    '',
    `This link expires in ${expiresMinutes} minutes and can only be used once.`,
    '',
    'If you did not request a PIN reset, you can safely ignore this email.',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family:Arial,Helvetica,sans-serif;font-size:16px;color:#111111;line-height:1.5;margin:16px">
  <p style="font-weight:700;color:#059669;margin-bottom:12px">Wellness Valley</p>
  <p>${escapeHtml(greeting)}</p>
  <p>We received a request to reset your 4-digit login PIN. Verify your email address to continue to the Reset PIN screen:</p>
  <p style="margin:24px 0">
    <a href="${escapeHtml(url)}" style="display:inline-block;background:#059669;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:10px">
      Verify Email &amp; Reset PIN
    </a>
  </p>
  <p style="font-size:13px;color:#4b5563">Or copy and open this link:<br><a href="${escapeHtml(url)}" style="color:#059669;word-break:break-all">${escapeHtml(url)}</a></p>
  <p style="margin-top:16px;font-size:13px;color:#666666">This link expires in ${expiresMinutes} minutes and can only be used once.</p>
  <p style="margin-top:8px;font-size:13px;color:#666666">If you did not request a PIN reset, you can safely ignore this email.</p>
</body>
</html>`;

  return { subject, text, html };
}
