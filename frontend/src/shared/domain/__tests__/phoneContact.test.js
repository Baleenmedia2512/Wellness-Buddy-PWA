/**
 * Run: node --test frontend/src/shared/domain/__tests__/phoneContact.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  digitsOnlyPhone,
  isCallablePhone,
  whatsAppPhoneDigits,
  whatsAppSharePhoneDigits,
  telHref,
  whatsAppHref,
  buildWhatsAppSendHref,
  buildWhatsAppNativeSendUrl,
} from '../phoneContact.js';

describe('digitsOnlyPhone', () => {
  it('strips formatting', () => {
    assert.equal(digitsOnlyPhone('+91 98765-43210'), '919876543210');
  });
});

describe('isCallablePhone', () => {
  it('rejects empty and placeholders', () => {
    assert.equal(isCallablePhone(''), false);
    assert.equal(isCallablePhone(null), false);
    assert.equal(isCallablePhone('N/A'), false);
    assert.equal(isCallablePhone('—'), false);
  });

  it('accepts E.164 and 10-digit Indian numbers', () => {
    assert.equal(isCallablePhone('+919876543210'), true);
    assert.equal(isCallablePhone('9876543210'), true);
  });
});

describe('whatsAppPhoneDigits', () => {
  it('prefixes 91 for 10-digit Indian numbers', () => {
    assert.equal(whatsAppPhoneDigits('9876543210'), '919876543210');
  });

  it('keeps full international digits', () => {
    assert.equal(whatsAppPhoneDigits('+971501234567'), '971501234567');
  });
});

describe('telHref / whatsAppHref', () => {
  it('builds tel and wa.me links', () => {
    assert.equal(telHref('9876543210'), 'tel:+919876543210');
    assert.equal(whatsAppHref('9876543210'), 'https://wa.me/919876543210');
    assert.equal(telHref('+971501234567'), 'tel:+971501234567');
    assert.equal(whatsAppHref('N/A'), '');
  });
});

describe('whatsAppSharePhoneDigits', () => {
  it('returns country-code digits for callable phones and empty otherwise', () => {
    assert.equal(whatsAppSharePhoneDigits('9876543210'), '919876543210');
    assert.equal(whatsAppSharePhoneDigits('N/A'), '');
    assert.equal(whatsAppSharePhoneDigits(''), '');
  });
});

describe('buildWhatsAppSendHref / buildWhatsAppNativeSendUrl', () => {
  it('keeps legacy picker URLs when phone is omitted', () => {
    assert.equal(
      buildWhatsAppSendHref({ text: 'hi' }),
      `https://wa.me/?text=${encodeURIComponent('hi')}`,
    );
    assert.equal(
      buildWhatsAppNativeSendUrl({ text: 'hi' }),
      `whatsapp://send?text=${encodeURIComponent('hi')}`,
    );
  });

  it('targets the member chat when phone is present', () => {
    assert.equal(
      buildWhatsAppSendHref({ text: 'hi', phone: '9876543210' }),
      `https://wa.me/919876543210?text=${encodeURIComponent('hi')}`,
    );
    assert.equal(
      buildWhatsAppNativeSendUrl({ text: 'hi', phone: '9876543210' }),
      `whatsapp://send?phone=919876543210&text=${encodeURIComponent('hi')}`,
    );
  });

  it('falls back to legacy URLs for invalid phone', () => {
    assert.equal(
      buildWhatsAppSendHref({ text: 'hi', phone: 'N/A' }),
      `https://wa.me/?text=${encodeURIComponent('hi')}`,
    );
  });
});
