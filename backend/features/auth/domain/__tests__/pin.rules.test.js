import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_FAILED_PIN_ATTEMPTS,
  PIN_RESET_SESSION_TTL_MS,
  PIN_SETUP_TOKEN_TTL_MS,
  buildPinResetEmail,
  buildPinResetOtpEmail,
  evaluatePinLockout,
  generatePinResetOtp,
  generatePinResetToken,
  hashPinResetOtp,
  hashPinResetToken,
  isValidPin,
  maskEmailAddress,
  matchesPinResetOtpHash,
  matchesPinResetTokenHash,
  nextLockoutAfterFailure,
  sanitizeWebReturnUrl,
  signPinResetSessionToken,
  signPinSetupToken,
  toE164PhoneForClient,
  validatePinPair,
  verifyPinResetSessionToken,
  verifyPinSetupToken,
} from '../pin.rules.js';

describe('isValidPin & validatePinPair', () => {
  it('accepts strictly 4 ASCII digits', () => {
    assert.equal(isValidPin('0000'), true);
    assert.equal(isValidPin('1234'), true);
    assert.equal(isValidPin('9876'), true);
    assert.equal(isValidPin('123'), false);
    assert.equal(isValidPin('12345'), false);
    assert.equal(isValidPin('12ab'), false);
    assert.equal(isValidPin(''), false);
    assert.equal(isValidPin(1234), false);
  });

  it('validates matching PIN pairs and rejects mismatches', () => {
    assert.deepEqual(validatePinPair('2580', '2580'), { ok: true });
    assert.equal(validatePinPair('2580', '2581').ok, false);
    assert.equal(validatePinPair('123', '123').ok, false);
  });
});

describe('signPinSetupToken & verifyPinSetupToken', () => {
  const env = { PIN_AUTH_TOKEN_SECRET: 'test-pin-secret-xyz' };

  it('round-trips a valid token within TTL', () => {
    const now = 1_700_000_000_000;
    const token = signPinSetupToken({ userId: 42, recipient: '+919876543210', now }, env);
    const verified = verifyPinSetupToken(token, { now: now + 1000, env });
    assert.equal(verified.ok, true);
    assert.equal(verified.userId, 42);
    assert.equal(verified.recipient, '+919876543210');
  });

  it('rejects tampered tokens', () => {
    const now = 1_700_000_000_000;
    const token = signPinSetupToken({ userId: 42, recipient: '+919876543210', now }, env);
    const tampered = `${token.slice(0, -2)}AA`;
    const verified = verifyPinSetupToken(tampered, { now: now + 1000, env });
    assert.equal(verified.ok, false);
  });

  it('rejects expired tokens', () => {
    const now = 1_700_000_000_000;
    const token = signPinSetupToken({ userId: 42, recipient: '+919876543210', now }, env);
    const verified = verifyPinSetupToken(token, { now: now + PIN_SETUP_TOKEN_TTL_MS + 1, env });
    assert.equal(verified.ok, false);
    assert.equal(verified.reason, 'expired');
  });
});

describe('PIN reset token hashing', () => {
  it('generates 64-char hex tokens and verifies SHA-256 hash in constant time', () => {
    const raw = generatePinResetToken();
    assert.match(raw, /^[0-9a-f]{64}$/);
    const digest = hashPinResetToken(raw);
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.notEqual(digest, raw);
    assert.equal(matchesPinResetTokenHash(digest, raw), true);
    assert.equal(matchesPinResetTokenHash(digest, `${raw.slice(0, -1)}0`), false);
  });
});

describe('PIN brute-force lockout', () => {
  it('locks after MAX_FAILED_PIN_ATTEMPTS and reports remaining minutes', () => {
    const now = 1_700_000_000_000;
    const fourth = nextLockoutAfterFailure({ failedAttempts: MAX_FAILED_PIN_ATTEMPTS - 2, now });
    assert.equal(fourth.locked, false);
    assert.equal(fourth.remainingAttempts, 1);

    const fifth = nextLockoutAfterFailure({ failedAttempts: MAX_FAILED_PIN_ATTEMPTS - 1, now });
    assert.equal(fifth.locked, true);
    assert.ok(fifth.lockedUntil instanceof Date);

    const status = evaluatePinLockout({ lockedUntil: fifth.lockedUntil, now: now + 60_000 });
    assert.equal(status.locked, true);
    assert.equal(status.remainingMinutes, 14);

    const expired = evaluatePinLockout({ lockedUntil: fifth.lockedUntil, now: fifth.lockedUntil.getTime() + 1 });
    assert.equal(expired.locked, false);
  });
});

describe('sanitizeWebReturnUrl & email builder', () => {
  it('allows trusted Wellness Valley and localhost origins and blocks untrusted domains', () => {
    assert.equal(sanitizeWebReturnUrl('http://localhost:3001/'), 'http://localhost:3001');
    assert.equal(sanitizeWebReturnUrl('https://wellnessvalley.in/app?foo=1'), 'https://wellnessvalley.in/app');
    assert.equal(sanitizeWebReturnUrl('https://evil.example.com/phish'), null);
    assert.equal(sanitizeWebReturnUrl('javascript:alert(1)'), null);
  });

  it('masks email addresses and builds verification link email', () => {
    assert.equal(maskEmailAddress('rahul.sharma@gmail.com'), 'ra***@gmail.com');
    const mail = buildPinResetEmail({
      verifyUrl: 'https://wellnessvalley.in/auth/verify-pin-reset?token=abc123',
      userName: 'Rahul',
      expiresMinutes: 30,
    });
    assert.ok(mail.subject.includes('PIN'));
    assert.ok(mail.text.includes('https://wellnessvalley.in/auth/verify-pin-reset?token=abc123'));
    assert.ok(mail.html.includes('Verify Email &amp; Reset PIN'));
  });

  it('normalizes legacy 10-digit and E.164 phone numbers to E.164 for PIN login', () => {
    assert.equal(toE164PhoneForClient('9876543210'), '+919876543210');
    assert.equal(toE164PhoneForClient('09876543210'), '+919876543210');
    assert.equal(toE164PhoneForClient('919876543210'), '+919876543210');
    assert.equal(toE164PhoneForClient('+919876543210'), '+919876543210');
    assert.equal(toE164PhoneForClient('+14155550199'), '+14155550199');
    assert.equal(toE164PhoneForClient(''), '');
  });

  it('generates and verifies 4-digit email OTPs and reset session tokens', () => {
    const env = { PIN_AUTH_TOKEN_SECRET: 'test-reset-secret' };
    const otp = generatePinResetOtp();
    assert.match(otp, /^\d{4}$/);

    const resetId = 'abc123def456';
    const hash = hashPinResetOtp(resetId, otp, env);
    assert.match(hash, /^[0-9a-f]{64}$/);
    assert.equal(matchesPinResetOtpHash(hash, resetId, otp, env), true);
    assert.equal(matchesPinResetOtpHash(hash, resetId, otp === '0000' ? '1111' : '0000', env), false);

    const now = 1_700_000_000_000;
    const session = signPinResetSessionToken(
      { resetId, userId: 77, email: 'yasheer@example.com', now },
      env,
    );
    const ok = verifyPinResetSessionToken(session, { now: now + 1000, env });
    assert.equal(ok.ok, true);
    assert.equal(ok.resetId, resetId);
    assert.equal(ok.userId, 77);

    const expired = verifyPinResetSessionToken(session, {
      now: now + PIN_RESET_SESSION_TTL_MS + 1,
      env,
    });
    assert.equal(expired.ok, false);
    assert.equal(expired.reason, 'expired');

    const mail = buildPinResetOtpEmail({ otp: '4829', userName: 'Yasheer', expiresMinutes: 10 });
    assert.ok(mail.subject.includes('4829'));
    assert.ok(mail.text.includes('4829'));
    assert.ok(mail.html.includes('4829'));
  });
});
