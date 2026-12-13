/**
 * Run: node --test frontend/src/features/testimonials/__tests__/transformationSharePipeline.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTransformationShareCacheKey,
  createMonotonicProgressReporter,
  createShareImageCache,
  createShareRunToken,
  isSharePrepCancelledError,
  runOnDemandTransformationShare,
  SHARE_PROGRESS_STAGES,
} from '../utils/transformationSharePipeline.js';

const VALID_DATA_URL = `data:image/jpeg;base64,${'A'.repeat(1200)}`;

describe('transformationSharePipeline cache key & LRU cache', () => {
  it('invalidates cache key when visual testimonial fields or health issues change', () => {
    const base = {
      id: 42,
      updatedAt: '2026-12-10T10:00:00Z',
      beforeImageUrl: 'https://cdn.example/b.jpg',
      afterImageUrl: 'https://cdn.example/a.jpg',
      beforeWeightKg: 82,
      afterWeightKg: 70,
      durationText: '3 months',
      goalType: 'weight_loss',
      status: 'verified',
      shareAsCollage: false,
      recoveredHealthIssues: ['BP'],
    };

    const k1 = buildTransformationShareCacheKey(base, 'Balaji');
    const k2 = buildTransformationShareCacheKey({ ...base, recoveredHealthIssues: ['BP', 'Thyroid'] }, 'Balaji');
    const k3 = buildTransformationShareCacheKey({ ...base, afterWeightKg: 69 }, 'Balaji');
    const k4 = buildTransformationShareCacheKey(base, 'Arun');

    assert.ok(k1.length > 0);
    assert.notEqual(k1, k2);
    assert.notEqual(k1, k3);
    assert.notEqual(k1, k4);
    assert.equal(buildTransformationShareCacheKey(null, 'Balaji'), '');
  });

  it('rejects invalid data URLs and evicts least-recently-used entries beyond maxEntries', () => {
    const cache = createShareImageCache(2);
    assert.equal(cache.set('k-bad', 'data:image/jpeg;base64,short'), false);
    assert.equal(cache.set('k-non-img', 'text/plain,hello'), false);
    assert.equal(cache.size, 0);

    const url1 = `data:image/jpeg;base64,${'B'.repeat(1200)}`;
    const url2 = `data:image/jpeg;base64,${'C'.repeat(1200)}`;
    const url3 = `data:image/jpeg;base64,${'D'.repeat(1200)}`;

    assert.equal(cache.set('k1', url1), true);
    assert.equal(cache.set('k2', url2), true);
    // Touch k1 so k2 becomes least-recently-used
    assert.equal(cache.get('k1'), url1);
    assert.equal(cache.set('k3', url3), true);

    assert.equal(cache.size, 2);
    assert.equal(cache.get('k2'), null);
    assert.equal(cache.get('k1'), url1);
    assert.equal(cache.get('k3'), url3);
  });
});

describe('createMonotonicProgressReporter', () => {
  it('advances monotonically, caps crawl below ceiling, and stops cleanly', async () => {
    const events = [];
    const reporter = createMonotonicProgressReporter((snap) => events.push(snap), { tickMs: 15 });

    reporter.setStage(SHARE_PROGRESS_STAGES.INIT);
    reporter.setStage(SHARE_PROGRESS_STAGES.PHOTOS);
    // Attempt backward update — must be ignored
    reporter.setStage(5);
    assert.equal(reporter.getPercent(), SHARE_PROGRESS_STAGES.PHOTOS.percent);

    reporter.crawlToward(84, 'Generating high-quality image');
    await new Promise((r) => setTimeout(r, 70));
    assert.ok(reporter.getPercent() >= SHARE_PROGRESS_STAGES.PHOTOS.percent);
    assert.ok(reporter.getPercent() <= 84);

    reporter.stop();
    const countAfterStop = events.length;
    reporter.setStage(100);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(events.length, countAfterStop);
  });
});

describe('runOnDemandTransformationShare', () => {
  it('generates on demand, emits 0-100% progress, caches result, and dispatches share', async () => {
    const cache = createShareImageCache(4);
    const progressEvents = [];
    let generateCalls = 0;
    let sharedPayloads = [];

    const first = await runOnDemandTransformationShare({
      cacheKey: 'card-1',
      cache,
      element: { mock: true },
      completeDelayMs: 0,
      onProgress: (snap) => progressEvents.push(snap),
      generateDataUrl: async (_el, { reporter }) => {
        generateCalls += 1;
        reporter.setStage(SHARE_PROGRESS_STAGES.PHOTOS);
        reporter.setStage(SHARE_PROGRESS_STAGES.VALIDATING);
        return VALID_DATA_URL;
      },
      shareDataUrl: async (url) => {
        sharedPayloads.push(url);
        return { ok: true };
      },
    });

    assert.equal(first.ok, true);
    assert.equal(generateCalls, 1);
    assert.deepEqual(sharedPayloads, [VALID_DATA_URL]);
    assert.equal(progressEvents[progressEvents.length - 1].percent, 100);
    // Monotonic check
    for (let i = 1; i < progressEvents.length; i += 1) {
      assert.ok(progressEvents[i].percent >= progressEvents[i - 1].percent);
    }

    // Second run with same key hits cache and skips generateDataUrl
    const secondProgress = [];
    await runOnDemandTransformationShare({
      cacheKey: 'card-1',
      cache,
      element: { mock: true },
      completeDelayMs: 0,
      onProgress: (snap) => secondProgress.push(snap),
      generateDataUrl: async () => {
        generateCalls += 1;
        return VALID_DATA_URL;
      },
      shareDataUrl: async (url) => {
        sharedPayloads.push(url);
        return { ok: true };
      },
    });

    assert.equal(generateCalls, 1);
    assert.equal(sharedPayloads.length, 2);
    assert.equal(secondProgress[secondProgress.length - 1].percent, 100);
  });

  it('rejects missing element and invalid generated images without calling share', async () => {
    const cache = createShareImageCache(4);
    let shareCalled = false;

    await assert.rejects(
      () => runOnDemandTransformationShare({
        cacheKey: 'missing-el',
        cache,
        element: null,
        completeDelayMs: 0,
        generateDataUrl: async () => VALID_DATA_URL,
        shareDataUrl: async () => { shareCalled = true; },
      }),
      /not ready/i,
    );
    assert.equal(shareCalled, false);

    const progress = [];
    await assert.rejects(
      () => runOnDemandTransformationShare({
        cacheKey: 'bad-img',
        cache,
        element: { mock: true },
        completeDelayMs: 0,
        onProgress: (snap) => progress.push(snap),
        generateDataUrl: async () => 'data:image/jpeg;base64,tiny',
        shareDataUrl: async () => { shareCalled = true; },
      }),
      /valid image/i,
    );
    assert.equal(shareCalled, false);
    assert.equal(cache.get('bad-img'), null);
    assert.ok(progress.every((p) => p.percent < 100));
  });

  it('aborts cleanly on cancellation without invoking share or caching', async () => {
    const cache = createShareImageCache(4);
    const token = createShareRunToken();
    const progress = [];
    let shareCalled = false;

    await assert.rejects(
      () => runOnDemandTransformationShare({
        cacheKey: 'cancel-me',
        cache,
        element: { mock: true },
        completeDelayMs: 0,
        token,
        onProgress: (snap) => progress.push(snap),
        generateDataUrl: async () => {
          token.cancel();
          return VALID_DATA_URL;
        },
        shareDataUrl: async () => { shareCalled = true; },
      }),
      (err) => isSharePrepCancelledError(err),
    );

    assert.equal(shareCalled, false);
    assert.equal(cache.get('cancel-me'), null);
    assert.ok(progress.every((p) => p.percent < 100));
  });

  it('resolves lazily mounted element from prepareElement before generating image', async () => {
    const cache = createShareImageCache(4);
    const lazyElement = { lazyMounted: true };
    let receivedElement = null;

    const result = await runOnDemandTransformationShare({
      cacheKey: 'lazy-card',
      cache,
      element: null,
      completeDelayMs: 0,
      prepareElement: async () => lazyElement,
      generateDataUrl: async (el) => {
        receivedElement = el;
        return VALID_DATA_URL;
      },
      shareDataUrl: async () => ({ ok: true }),
    });

    assert.equal(result.ok, true);
    assert.equal(receivedElement, lazyElement);
  });
});
