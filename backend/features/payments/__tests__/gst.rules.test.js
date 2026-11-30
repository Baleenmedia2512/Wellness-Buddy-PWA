/**
 * Run: node --test backend/features/payments/__tests__/gst.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GST_RATE,
  applyGst,
  parseGstRate,
  roundInrRupees,
} from '../domain/gst.rules.js';

describe('applyGst', () => {
  it('adds 18% GST on the base', () => {
    assert.deepEqual(applyGst(399, DEFAULT_GST_RATE), {
      baseAmount: 399,
      gstAmount: 72,
      totalAmount: 471,
      gstRate: 0.18,
    });
    assert.equal(applyGst(199).totalAmount, 235);
  });
});

describe('parseGstRate', () => {
  it('parses a valid rate and rejects invalid ones', () => {
    assert.equal(parseGstRate('0.18'), 0.18);
    assert.equal(parseGstRate(''), null);
    assert.equal(parseGstRate('2'), null);
  });
});

describe('roundInrRupees', () => {
  it('rounds to whole rupees', () => {
    assert.equal(roundInrRupees(71.82), 72);
    assert.equal(roundInrRupees(399.4), 399);
  });
});
