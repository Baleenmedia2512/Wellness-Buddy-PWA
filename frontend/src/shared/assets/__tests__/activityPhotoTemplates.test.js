/**
 * Run: node --test frontend/src/shared/assets/__tests__/activityPhotoTemplates.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_IMAGE_RETRY_DELAYS_MS,
  appendImageRetryParam,
  computeActivityImageRetryDelayMs,
  isRetryableActivityImageUrl,
} from '../activityPhotoTemplates.js';

describe('isRetryableActivityImageUrl', () => {
  it('accepts remote API and HTTP URLs', () => {
    assert.equal(
      isRetryableActivityImageUrl('https://wellnessvalley.in/api/food-corrections/meal-image?userId=1&id=9'),
      true,
    );
    assert.equal(isRetryableActivityImageUrl('/api/media/food/1/9/ab.jpg'), true);
  });

  it('rejects data URIs, blobs, local static templates, and empty values', () => {
    assert.equal(isRetryableActivityImageUrl('data:image/jpeg;base64,abc'), false);
    assert.equal(isRetryableActivityImageUrl('blob:https://example.com/123'), false);
    assert.equal(isRetryableActivityImageUrl('/emoji/1f37d.svg'), false);
    assert.equal(isRetryableActivityImageUrl(null), false);
  });
});

describe('appendImageRetryParam', () => {
  it('leaves attempt 0 unchanged', () => {
    const url = 'https://api.example/api/food-corrections/meal-image?userId=1&id=9';
    assert.equal(appendImageRetryParam(url, 0), url);
  });

  it('appends and updates _r on unsigned URLs while preserving hash', () => {
    const url = 'https://api.example/api/food-corrections/meal-image?userId=1&id=9#thumb';
    const first = appendImageRetryParam(url, 1);
    assert.equal(first, 'https://api.example/api/food-corrections/meal-image?userId=1&id=9&_r=1#thumb');
    const second = appendImageRetryParam(first, 2);
    assert.equal(second, 'https://api.example/api/food-corrections/meal-image?userId=1&id=9&_r=2#thumb');
  });

  it('never mutates presigned SigV4 URLs', () => {
    const signed = 'https://bucket.example/food/1/9/ab.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef';
    assert.equal(appendImageRetryParam(signed, 1), signed);
  });
});

describe('computeActivityImageRetryDelayMs', () => {
  it('returns bounded delays with jitter until attempts are exhausted', () => {
    assert.equal(computeActivityImageRetryDelayMs(0, () => 0), ACTIVITY_IMAGE_RETRY_DELAYS_MS[0]);
    assert.equal(computeActivityImageRetryDelayMs(1, () => 1), ACTIVITY_IMAGE_RETRY_DELAYS_MS[1] + 250);
    assert.equal(computeActivityImageRetryDelayMs(ACTIVITY_IMAGE_RETRY_DELAYS_MS.length), null);
  });
});
