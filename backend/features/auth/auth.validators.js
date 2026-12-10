import { ValidationError } from '../../shared/lib/ValidationError.js';
import { isValidPhoneE164 } from './domain/contactIdentifier.js';
import {
  isValidOtpForContactType,
  otpValidationMessageForContactType,
} from './domain/otp-length.rules.js';
import { isValidPin, isValidPinResetOtp, normalizePlatform, validatePinPair } from './domain/pin.rules.js';

function normalizeRecipient(raw, contactType) {
  const trimmed = raw ? String(raw).trim() : raw;
  if (!trimmed) return trimmed;
  return contactType === 'email' ? trimmed.toLowerCase() : trimmed;
}

function extractConsent(body) {
  if (!body || typeof body !== 'object') {
    return { consentAccepted: false, consentVersion: '', deviceInfo: '' };
  }
  const deviceInfo = body.deviceInfo != null ? String(body.deviceInfo).trim().slice(0, 500) : '';
  return {
    consentAccepted: body.consentAccepted === true,
    consentVersion: body.consentVersion != null ? String(body.consentVersion).trim() : '',
    // Client may send platform hint; IP is never taken from the body.
    deviceInfo,
  };
}

export function validateSendOtp(body) {
  if (!body) throw new ValidationError(400, 'Recipient is required');
  const contactType = body.contactType || 'phone';
  const recipient = normalizeRecipient(body.recipient, contactType);
  if (!recipient) throw new ValidationError(400, 'Recipient is required');
  if (contactType === 'phone' && !isValidPhoneE164(recipient)) {
    throw new ValidationError(400, 'Invalid phone number');
  }
  return { recipient, contactType, ...extractConsent(body) };
}

export function validateVerifyOtp(body) {
  if (!body) throw new ValidationError(400, 'Recipient and OTP are required');
  const contactType = body.contactType || 'email';
  const recipient = normalizeRecipient(body.recipient, contactType);
  const { otp } = body;
  if (!recipient || !otp) throw new ValidationError(400, 'Recipient and OTP are required');
  if (contactType === 'phone' && !isValidPhoneE164(recipient)) {
    throw new ValidationError(400, 'Invalid phone number');
  }
  if (!isValidOtpForContactType(String(otp).trim(), contactType)) {
    throw new ValidationError(400, otpValidationMessageForContactType(contactType));
  }
  return {
    recipient,
    otp: String(otp),
    contactType,
    purpose: body.purpose || '',
    timezoneIana: body.timezoneIana ?? body.timezone ?? undefined,
    ...extractConsent(body),
    // Populated by the route handler from the HTTP request.
    ipAddress: body.ipAddress != null ? String(body.ipAddress).trim().slice(0, 64) : null,
  };
}

// Firebase Phone Auth validator removed (no Firebase integration configured)

export function validateLoginMethod(body) {
  if (!body) throw new ValidationError(400, 'Mobile number is required');
  const recipient = normalizeRecipient(body.recipient, 'phone');
  if (!recipient || !isValidPhoneE164(recipient)) {
    throw new ValidationError(400, 'Please enter a valid mobile number');
  }
  return { recipient };
}

export function validatePinLogin(body) {
  if (!body) throw new ValidationError(400, 'Mobile number and 4-digit PIN are required');
  const recipient = normalizeRecipient(body.recipient, 'phone');
  const pin = String(body.pin ?? '').trim();
  if (!recipient || !isValidPhoneE164(recipient)) {
    throw new ValidationError(400, 'Please enter a valid mobile number');
  }
  if (!isValidPin(pin)) {
    throw new ValidationError(400, 'PIN must be exactly 4 digits');
  }
  return {
    recipient,
    pin,
    timezoneIana: body.timezoneIana ?? body.timezone ?? undefined,
    ...extractConsent(body),
    ipAddress: body.ipAddress != null ? String(body.ipAddress).trim().slice(0, 64) : null,
  };
}

export function validateSetPin(body) {
  if (!body) throw new ValidationError(400, 'PIN setup session and 4-digit PIN are required');
  const pinSetupToken = String(body.pinSetupToken || '').trim();
  if (!pinSetupToken) {
    throw new ValidationError(400, 'OTP verification session is required to set a PIN');
  }
  const pin = String(body.pin ?? '').trim();
  const confirmPin = body.confirmPin !== undefined ? String(body.confirmPin ?? '').trim() : undefined;
  const pair = validatePinPair(pin, confirmPin);
  if (!pair.ok) throw new ValidationError(400, pair.message);
  return { pinSetupToken, pin, confirmPin: confirmPin ?? pin };
}

export function validateForgotPin(body) {
  if (!body) throw new ValidationError(400, 'Registered email address is required');
  const email = normalizeRecipient(body.email, 'email');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError(400, 'Please enter a valid registered email address');
  }
  return {
    email,
    platform: normalizePlatform(body.platform),
    returnUrl: body.returnUrl != null ? String(body.returnUrl).trim() : '',
  };
}

export function validateVerifyPinResetToken(input) {
  const token = String(input?.token || '').trim();
  if (!token || token.length < 16) {
    throw new ValidationError(400, 'Invalid or missing verification link');
  }
  return { token };
}

export function validateVerifyPinResetOtp(body) {
  if (!body) throw new ValidationError(400, 'Email and 4-digit verification code are required');
  const email = normalizeRecipient(body.email, 'email');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError(400, 'Please enter a valid registered email address');
  }
  const otp = String(body.otp ?? '').trim();
  if (!/^\d{4}$/.test(otp)) {
    throw new ValidationError(400, 'Verification code must be 4 digits');
  }
  const resetSessionId = body.resetSessionId != null ? String(body.resetSessionId).trim() : '';
  return { email, otp, resetSessionId };
}

export function validateVerifyPinResetOtp(body) {
  if (!body) throw new ValidationError(400, 'Registered email and 4-digit OTP are required');
  const email = normalizeRecipient(body.email, 'email');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError(400, 'Please enter a valid registered email address');
  }
  const otp = String(body.otp ?? '').trim();
  if (!isValidPinResetOtp(otp)) {
    throw new ValidationError(400, 'Please enter the 4-digit verification code sent to your email');
  }
  return { email, otp };
}

export function validateResetPin(body) {
  if (!body) throw new ValidationError(400, 'Verification token and new 4-digit PIN are required');
  const token = String(body.token || '').trim();
  if (!token || token.length < 16) {
    throw new ValidationError(400, 'Invalid or missing verification token');
  }
  const newPin = String(body.newPin ?? body.pin ?? '').trim();
  const confirmPin = String(body.confirmPin ?? '').trim();
  const pair = validatePinPair(newPin, confirmPin);
  if (!pair.ok) throw new ValidationError(400, pair.message);
  return { token, newPin, confirmPin };
}
