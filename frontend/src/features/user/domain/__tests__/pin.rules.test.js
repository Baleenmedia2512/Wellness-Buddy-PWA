import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractResetPinTokenFromUrl,
  isValidPin,
  maskPhoneDisplay,
  validatePinPair,
} from '../pin.rules.js';

describe('frontend pin.rules', () => {
  it('validates 4-digit PINs and pairs', () => {
    assert.equal(isValidPin('4829'), true);
    assert.equal(isValidPin('482'), false);
    assert.equal(isValidPin('48290'), false);
    assert.equal(isValidPin('abcd'), false);

    assert.deepEqual(validatePinPair('1357', '1357'), { ok: true });
    assert.equal(validatePinPair('1357', '1358').ok, false);
  });

  it('extracts reset token from Android/iOS deep links and Web return URLs', () => {
    const token = 'a'.repeat(64);
    assert.equal(
      extractResetPinTokenFromUrl(`wellnessvalley://auth/reset-pin?token=${token}`),
      token,
    );
    assert.equal(
      extractResetPinTokenFromUrl(`https://wellnessvalley.in/?resetPinToken=${token}`),
      token,
    );
    assert.equal(
      extractResetPinTokenFromUrl(`http://localhost:3001/?resetPinToken=${token}`),
      token,
    );
    assert.equal(
      extractResetPinTokenFromUrl('wellnessvalley://share/abc1234567890123456'),
      null,
    );
    assert.equal(
      extractResetPinTokenFromUrl('wellnessvalley://auth/reset-pin?token=short'),
      null,
    );
  });

  it('masks phone numbers cleanly for PIN screen', () => {
    assert.equal(maskPhoneDisplay('+919876543211'), '+91 ••••••3211');
  });
});
