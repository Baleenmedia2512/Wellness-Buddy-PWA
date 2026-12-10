/**
 * Run: node --test frontend/src/shared/utils/__tests__/weightDelta.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatWeightDeltaAmount } from '../weightDelta.js';

describe('formatWeightDeltaAmount', () => {
  it('formats deltas under 1 kg in grams', () => {
    assert.equal(formatWeightDeltaAmount(0.3), '300 g');
    assert.equal(formatWeightDeltaAmount(0.15), '150 g');
    assert.equal(formatWeightDeltaAmount(0.05), '50 g');
    assert.equal(formatWeightDeltaAmount(0.995), '995 g');
  });

  it('formats deltas of 1 kg or more in kg', () => {
    assert.equal(formatWeightDeltaAmount(1), '1 kg');
    assert.equal(formatWeightDeltaAmount(0.9999), '1 kg');
    assert.equal(formatWeightDeltaAmount(1.4), '1.4 kg');
    assert.equal(formatWeightDeltaAmount(2.25), '2.25 kg');
  });

  it('returns empty string for non-positive or invalid values', () => {
    assert.equal(formatWeightDeltaAmount(0), '');
    assert.equal(formatWeightDeltaAmount(-0.5), '');
    assert.equal(formatWeightDeltaAmount(NaN), '');
    assert.equal(formatWeightDeltaAmount(null), '');
  });
});
