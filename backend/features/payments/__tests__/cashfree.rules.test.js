/**
 * Run: node --test backend/features/payments/__tests__/cashfree.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCashfreeAmount,
  cashfreeApiBase,
  cashfreeCheckoutMode,
  normalizeIndianPhone,
  sanitizeReturnUrl,
} from '../domain/cashfree.rules.js';

describe('parseCashfreeAmount', () => {
  it('rounds to paise and rejects out of range', () => {
    assert.equal(parseCashfreeAmount(199.999), 200);
    assert.equal(parseCashfreeAmount(0.5), null);
    assert.equal(parseCashfreeAmount('x'), null);
  });
});

describe('cashfree env helpers', () => {
  it('maps sandbox and production hosts', () => {
    assert.equal(cashfreeApiBase('sandbox'), 'https://sandbox.cashfree.com');
    assert.equal(cashfreeApiBase(''), 'https://sandbox.cashfree.com');
    assert.equal(cashfreeApiBase('production'), 'https://api.cashfree.com');
    assert.equal(cashfreeCheckoutMode('production'), 'production');
    assert.equal(cashfreeCheckoutMode('sandbox'), 'sandbox');
  });
});

describe('normalizeIndianPhone', () => {
  it('accepts common Indian mobile formats', () => {
    assert.equal(normalizeIndianPhone('9876543210'), '9876543210');
    assert.equal(normalizeIndianPhone('+91 98765 43210'), '9876543210');
    assert.equal(normalizeIndianPhone('09876543210'), '9876543210');
    assert.equal(normalizeIndianPhone('123'), null);
  });
});

describe('sanitizeReturnUrl', () => {
  it('allows https hosts and rejects localhost', () => {
    assert.equal(
      sanitizeReturnUrl('https://wellnessvalley.in/ok'),
      'https://wellnessvalley.in/ok',
    );
    assert.equal(sanitizeReturnUrl('http://localhost/x'), null);
    assert.equal(sanitizeReturnUrl('not-a-url'), null);
  });
});
