/**
 * 4-digit PIN authentication & email-verified PIN reset service.
 *
 * Security invariants:
 *   - PINs are hashed with bcrypt (cost 10); never stored or logged in plain text.
 *   - Setting an initial PIN requires a valid HMAC-signed `pinSetupToken` minted by verify-otp.
 *   - Resetting a PIN requires a valid single-use email verification link (SHA-256 hash in DB)
 *     that has been verified (`email_verified_at IS NOT NULL`) before `reset-pin` succeeds.
 *   - Brute-force protection: 5 failed PIN attempts lock PIN login for 15 minutes.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import * as authRepo from './auth.repository.js';
import * as pinRepo from './pin.repository.js';
import {
  consentGateOn,
  stampAcceptedConsent,
  toAuthUserPayload,
} from './auth.service.js';
import { syncUserTimezoneIfChanged } from '../user/timezone-sync.service.js';
import { sendTransactionalMail } from '../../shared/lib/smtp-mail.js';
import logger from '../../shared/lib/logger.js';
import { maskPhoneForLog } from './domain/mdt-phone.rules.js';
import {
  MAX_FAILED_RESET_OTP_ATTEMPTS,
  PIN_RESET_OTP_TTL_MS,
  buildPinResetOtpEmail,
  evaluatePinLockout,
  generatePinResetOtp,
  hashPinResetOtp,
  hashPinResetToken,
  maskEmailAddress,
  matchesPinResetOtpHash,
  nextLockoutAfterFailure,
  sanitizeWebReturnUrl,
  signPinResetSessionToken,
  toE164PhoneForClient,
  verifyPinResetSessionToken,
  verifyPinSetupToken,
} from './domain/pin.rules.js';

const BCRYPT_ROUNDS = 10;
const failedResetOtpAttempts = new Map();

function getSmtpConfigGaps() {
  const gaps = [];
  if (!process.env.SMTP_USER) gaps.push('SMTP_USER');
  if (!process.env.SMTP_PASS) gaps.push('SMTP_PASS');
  return gaps;
}

/**
 * Determine whether a phone number should authenticate via 4-digit PIN
 * (existing user with PIN) or via SMS OTP (new user or existing user without PIN).
 */
export async function checkLoginMethod({ recipient }) {
  const userInfo = await authRepo.findUserByPhone(recipient);
  if (!userInfo) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        mode: 'otp_register',
        userExists: false,
        hasPin: false,
      },
    };
  }

  const hasPin = await pinRepo.hasUserPin(userInfo.UserId);
  return {
    httpStatus: 200,
    body: {
      success: true,
      mode: hasPin ? 'pin' : 'otp_setup_pin',
      userExists: true,
      hasPin,
    },
  };
}

/**
 * Authenticate an existing user using their mobile number and 4-digit PIN.
 */
export async function loginWithPin(input) {
  const { recipient, pin } = input;
  const userInfo = await authRepo.findUserByPhone(recipient);
  if (!userInfo) {
    return {
      httpStatus: 401,
      body: { success: false, message: 'Invalid mobile number or PIN.' },
    };
  }

  const cred = await pinRepo.getPinCredential(userInfo.UserId);
  if (!cred || !cred.pin_hash) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        code: 'PIN_NOT_SET',
        message: 'PIN is not set for this account. Please verify with OTP to create your PIN.',
      },
    };
  }

  const now = Date.now();
  const lockout = evaluatePinLockout({ lockedUntil: cred.locked_until, now });
  if (lockout.locked) {
    return {
      httpStatus: 429,
      body: {
        success: false,
        code: 'PIN_LOCKED',
        message: `Too many incorrect PIN attempts. Try again in ${lockout.remainingMinutes} minute${lockout.remainingMinutes === 1 ? '' : 's'} or reset your PIN.`,
        retryAfterMinutes: lockout.remainingMinutes,
      },
    };
  }

  const matches = await bcrypt.compare(pin, cred.pin_hash);
  if (!matches) {
    const next = nextLockoutAfterFailure({ failedAttempts: cred.failed_attempts, now });
    await pinRepo.recordFailedPinAttempt(userInfo.UserId, next.failedAttempts, next.lockedUntil);
    logger.warn('[pin-login] incorrect PIN', {
      userId: userInfo.UserId,
      phoneHint: maskPhoneForLog(recipient),
      failedAttempts: next.failedAttempts,
      locked: next.locked,
    });
    if (next.locked) {
      return {
        httpStatus: 429,
        body: {
          success: false,
          code: 'PIN_LOCKED',
          message: 'Too many incorrect PIN attempts. Your PIN login is temporarily locked for 15 minutes. Use Forgot PIN to reset it.',
        },
      };
    }
    return {
      httpStatus: 401,
      body: {
        success: false,
        message: `Incorrect PIN. ${next.remainingAttempts} attempt${next.remainingAttempts === 1 ? '' : 's'} remaining.`,
        remainingAttempts: next.remainingAttempts,
      },
    };
  }

  if (Number(cred.failed_attempts || 0) > 0 || cred.locked_until) {
    await pinRepo.clearPinLockout(userInfo.UserId);
  }

  const stamped = await stampAcceptedConsent(userInfo, input);
  await syncUserTimezoneIfChanged(stamped.UserId, input.timezoneIana);

  logger.info('[pin-login] existing user authenticated via PIN', {
    userId: stamped.UserId,
    phoneHint: maskPhoneForLog(recipient),
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'PIN verified successfully',
      isNewUser: false,
      user: toAuthUserPayload(stamped, {
        phone: recipient,
        consentGate: consentGateOn(),
      }),
    },
  };
}

/**
 * Create and store the initial 4-digit PIN immediately after OTP verification.
 */
export async function setPinAfterOtp({ pinSetupToken, pin }) {
  const verified = verifyPinSetupToken(pinSetupToken);
  if (!verified.ok) {
    return {
      httpStatus: 401,
      body: {
        success: false,
        message: verified.reason === 'expired'
          ? 'Your verification session expired. Please verify your mobile number again.'
          : 'Invalid verification session. Please verify your mobile number again.',
      },
    };
  }

  const userInfo = await authRepo.findUserById(verified.userId);
  if (!userInfo) {
    return {
      httpStatus: 404,
      body: { success: false, message: 'Account not found.' },
    };
  }

  const pinHash = await bcrypt.hash(pin, BCRYPT_ROUNDS);
  await pinRepo.upsertUserPin(userInfo.UserId, pinHash);

  logger.info('[set-pin] 4-digit PIN saved securely', {
    userId: userInfo.UserId,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'PIN created successfully.',
      hasPin: true,
    },
  };
}

/**
 * Send a 4-digit OTP to the user's registered email address for in-app PIN reset verification.
 */
export async function requestPinReset({ email, platform, returnUrl }) {
  const smtpGaps = getSmtpConfigGaps();
  if (smtpGaps.length > 0) {
    logger.warn('[forgot-pin] SMTP not configured', { missing: smtpGaps });
    return {
      httpStatus: 503,
      body: {
        success: false,
        message: `Email service misconfigured: set ${smtpGaps.join(', ')} in backend env.`,
      },
    };
  }

  const userInfo = await authRepo.findUserByEmail(email);
  if (!userInfo) {
    return {
      httpStatus: 404,
      body: {
        success: false,
        message: 'No account found with this registered email address.',
      },
    };
  }

  const id = crypto.randomBytes(16).toString('hex');
  const otp = generatePinResetOtp();
  const tokenHash = hashPinResetOtp(id, otp);
  const expiresAt = new Date(Date.now() + PIN_RESET_OTP_TTL_MS);
  const safeReturnUrl = sanitizeWebReturnUrl(returnUrl);
  const targetEmail = userInfo.Email || email;

  await pinRepo.invalidateActivePinResetTokens(userInfo.UserId);
  await pinRepo.insertPinResetToken({
    id,
    userId: userInfo.UserId,
    email: targetEmail,
    tokenHash,
    platform,
    returnUrl: safeReturnUrl,
    expiresAt,
  });

  const expiresMinutes = Math.round(PIN_RESET_OTP_TTL_MS / 60000);
  const mail = buildPinResetOtpEmail({
    otp,
    userName: userInfo.UserName || '',
    expiresMinutes,
  });

  try {
    await sendTransactionalMail({
      to: targetEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  } catch (err) {
    await pinRepo.invalidatePinResetTokenById(id).catch(() => {});
    logger.warn('[forgot-pin] failed to send verification OTP email', {
      userId: userInfo.UserId,
      message: err?.message,
    });
    return {
      httpStatus: 502,
      body: {
        success: false,
        message: 'Failed to send verification code. Please try again.',
      },
    };
  }

  logger.info('[forgot-pin] PIN reset verification OTP sent', {
    userId: userInfo.UserId,
    platform,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Verification code sent to your registered email address.',
      resetSessionId: id,
      maskedEmail: maskEmailAddress(targetEmail),
      expiresMinutes,
    },
  };
}

/**
 * Verify the exact 4-digit OTP sent to the user's registered email in-app.
 * Once verified, marks `email_verified_at` and returns a signed `resetToken`
 * so the user can immediately set a new 4-digit PIN inside the app.
 */
export async function verifyPinResetOtp({ email, otp, resetSessionId }) {
  const row = resetSessionId
    ? await pinRepo.findPinResetTokenById(resetSessionId)
    : await pinRepo.findLatestActivePinResetByEmail(email);

  if (!row || String(row.email || '').trim().toLowerCase() !== String(email || '').trim().toLowerCase()) {
    return {
      httpStatus: 404,
      body: {
        success: false,
        message: 'No active verification code found. Please request a new code.',
      },
    };
  }

  if (row.used_at) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        message: 'This verification code has already been used. Please request a new code.',
      },
    };
  }

  const expiresMs = row.expires_at instanceof Date
    ? row.expires_at.getTime()
    : Date.parse(String(row.expires_at));
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    failedResetOtpAttempts.delete(row.id);
    return {
      httpStatus: 410,
      body: {
        success: false,
        message: 'This verification code has expired. Please request a new code.',
      },
    };
  }

  const matches = matchesPinResetOtpHash(row.token_hash, row.id, otp);
  if (!matches) {
    const attempts = (failedResetOtpAttempts.get(row.id) || 0) + 1;
    if (attempts >= MAX_FAILED_RESET_OTP_ATTEMPTS) {
      failedResetOtpAttempts.delete(row.id);
      await pinRepo.invalidatePinResetTokenById(row.id);
      return {
        httpStatus: 429,
        body: {
          success: false,
          code: 'OTP_ATTEMPTS_EXCEEDED',
          message: 'Too many incorrect codes. Please request a new verification code.',
        },
      };
    }
    failedResetOtpAttempts.set(row.id, attempts);
    const remaining = MAX_FAILED_RESET_OTP_ATTEMPTS - attempts;
    return {
      httpStatus: 400,
      body: {
        success: false,
        message: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
        remainingAttempts: remaining,
      },
    };
  }

  failedResetOtpAttempts.delete(row.id);
  if (!row.email_verified_at) {
    await pinRepo.markPinResetEmailVerified(row.id);
  }

  const resetToken = signPinResetSessionToken({
    resetId: row.id,
    userId: row.user_id,
    email: row.email,
  });
  const userInfo = await authRepo.findUserById(row.user_id).catch(() => null);

  logger.info('[verify-pin-reset] email OTP verified for PIN reset', {
    userId: row.user_id,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      verified: true,
      resetToken,
      maskedEmail: maskEmailAddress(row.email),
      phone: toE164PhoneForClient(userInfo?.PhoneNumber),
    },
  };
}

/**
 * Verify a PIN reset email link token and mark it email-verified.
 * Idempotent until the token expires or is consumed by `completePinReset`.
 */
export async function verifyPinResetEmailLink({ token }) {
  const tokenHash = hashPinResetToken(token);
  const row = await pinRepo.findPinResetTokenByHash(tokenHash);
  if (!row) {
    return {
      httpStatus: 404,
      body: {
        success: false,
        code: 'INVALID_TOKEN',
        message: 'This verification link is invalid. Please request a new PIN reset link.',
      },
    };
  }

  if (row.used_at) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        code: 'TOKEN_USED',
        message: 'This PIN reset link has already been used. Please request a new one if needed.',
      },
    };
  }

  const expiresMs = row.expires_at instanceof Date
    ? row.expires_at.getTime()
    : Date.parse(String(row.expires_at));
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        code: 'TOKEN_EXPIRED',
        message: 'This verification link has expired. Please request a new PIN reset link.',
      },
    };
  }

  if (!row.email_verified_at) {
    await pinRepo.markPinResetEmailVerified(row.id);
  }

  const userInfo = await authRepo.findUserById(row.user_id).catch(() => null);

  return {
    httpStatus: 200,
    body: {
      success: true,
      verified: true,
      maskedEmail: maskEmailAddress(row.email),
      phone: toE164PhoneForClient(userInfo?.PhoneNumber),
      platform: row.platform || 'web',
      returnUrl: row.return_url || null,
    },
  };
}

/**
 * Save a new 4-digit PIN after email verification has succeeded.
 * Supports both the in-app OTP-verified `pinResetSessionToken` and legacy link tokens.
 */
export async function completePinReset({ token, newPin }) {
  let row = null;
  const sessionCheck = verifyPinResetSessionToken(token);
  if (sessionCheck.ok) {
    row = await pinRepo.findPinResetTokenById(sessionCheck.resetId);
    if (row && Number(row.user_id) !== Number(sessionCheck.userId)) {
      row = null;
    }
  } else {
    const tokenHash = hashPinResetToken(token);
    row = await pinRepo.findPinResetTokenByHash(tokenHash);
  }
  if (!row) {
    return {
      httpStatus: 404,
      body: {
        success: false,
        message: 'Your PIN reset session is invalid. Please request a new verification code.',
      },
    };
  }

  if (row.used_at) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        message: 'This PIN reset session has already been used.',
      },
    };
  }

  const expiresMs = row.expires_at instanceof Date
    ? row.expires_at.getTime()
    : Date.parse(String(row.expires_at));
  if (!Number.isFinite(expiresMs) || Date.now() > expiresMs) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        message: 'Your PIN reset session has expired. Please request a new verification code.',
      },
    };
  }

  if (!row.email_verified_at) {
    return {
      httpStatus: 403,
      body: {
        success: false,
        message: 'Email verification is required before resetting your PIN.',
      },
    };
  }

  const claimed = await pinRepo.consumePinResetToken(row.id);
  if (!claimed) {
    return {
      httpStatus: 410,
      body: {
        success: false,
        message: 'This PIN reset session is no longer valid. Please request a new verification code.',
      },
    };
  }

  const pinHash = await bcrypt.hash(newPin, BCRYPT_ROUNDS);
  await pinRepo.upsertUserPin(row.user_id, pinHash);

  const userInfo = await authRepo.findUserById(row.user_id).catch(() => null);

  logger.info('[reset-pin] 4-digit PIN reset completed', {
    userId: row.user_id,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Your 4-digit PIN has been reset successfully. You can now log in with your new PIN.',
      phone: toE164PhoneForClient(userInfo?.PhoneNumber),
    },
  };
}
