/**
 * transformationSharePipeline.js
 * Pure state/cache/progress helpers and stage orchestration for on-demand
 * transformation share image generation (0% -> 100%).
 */
import { validateShareDataUrl } from '../../../shared/utils/shareCaptureGuards.js';

export const SHARE_PROGRESS_STAGES = Object.freeze({
  INIT: { percent: 8, message: 'Preparing image for share...', detail: 'Setting up transformation card' },
  FONTS_AND_ENGINE: { percent: 18, message: 'Preparing image for share...', detail: 'Loading card styles' },
  PHOTOS: { percent: 42, message: 'Preparing image for share...', detail: 'Loading transformation photos' },
  BAKE: { percent: 60, message: 'Preparing image for share...', detail: 'Optimizing photo layout' },
  RENDERING: { percent: 66, message: 'Preparing image for share...', detail: 'Generating high-quality image' },
  VALIDATING: { percent: 94, message: 'Preparing image for share...', detail: 'Validating generated image' },
  READY: { percent: 100, message: 'Opening share...', detail: 'Image ready' },
});

const DEFAULT_MAX_CACHE_ENTRIES = 6;

/**
 * Compute a deterministic cache key covering every visual field rendered on
 * TransformationCardContent so edits always invalidate previously cached shares.
 *
 * @param {object|null|undefined} testimonial
 * @param {string|null|undefined} userName
 * @returns {string}
 */
export function buildTransformationShareCacheKey(testimonial, userName) {
  if (!testimonial) return '';
  const issues = Array.isArray(testimonial.recoveredHealthIssues)
    ? testimonial.recoveredHealthIssues.join(',')
    : '';
  return [
    userName || '',
    testimonial.id ?? '',
    testimonial.updatedAt ?? '',
    testimonial.beforeImageUrl || '',
    testimonial.afterImageUrl || '',
    testimonial.beforeWeightKg ?? '',
    testimonial.afterWeightKg ?? '',
    testimonial.durationText || '',
    testimonial.goalType || '',
    testimonial.status || '',
    testimonial.shareAsCollage ? 'collage' : 'pair',
    testimonial.singlePhoto ? 'single' : 'dual',
    issues,
  ].join('\u0001');
}

/**
 * Bounded LRU cache for validated generated share data URLs.
 * Stores only images that passed pixel + encoding validation.
 */
export function createShareImageCache(maxEntries = DEFAULT_MAX_CACHE_ENTRIES) {
  const store = new Map();

  const get = (key) => {
    if (!key || !store.has(key)) return null;
    const value = store.get(key);
    const check = validateShareDataUrl(value);
    if (!check.ok) {
      store.delete(key);
      return null;
    }
    // Refresh recency for LRU eviction
    store.delete(key);
    store.set(key, value);
    return value;
  };

  const set = (key, dataUrl) => {
    if (!key) return false;
    const check = validateShareDataUrl(dataUrl);
    if (!check.ok) return false;
    if (store.has(key)) store.delete(key);
    store.set(key, dataUrl);
    while (store.size > maxEntries) {
      const oldestKey = store.keys().next().value;
      store.delete(oldestKey);
    }
    return true;
  };

  const remove = (key) => {
    if (!key) return;
    store.delete(key);
  };

  const clear = () => {
    store.clear();
  };

  return {
    get,
    set,
    delete: remove,
    clear,
    get size() {
      return store.size;
    },
  };
}

export const transformationShareCache = createShareImageCache(DEFAULT_MAX_CACHE_ENTRIES);

/**
 * Monotonic progress tracker with smooth asymptotic interpolation during
 * long-running synchronous/async stages (e.g. html2canvas rasterization) so
 * percentage never moves backward and never prematurely reaches 100%.
 *
 * @param {(snapshot: { percent: number, message: string, detail: string }) => void} onUpdate
 * @param {{ tickMs?: number }} [opts]
 */
export function createMonotonicProgressReporter(onUpdate, { tickMs = 90 } = {}) {
  let currentPercent = 0;
  let currentMessage = SHARE_PROGRESS_STAGES.INIT.message;
  let currentDetail = SHARE_PROGRESS_STAGES.INIT.detail;
  let stopped = false;
  let crawlTimer = null;

  const emit = () => {
    if (stopped || typeof onUpdate !== 'function') return;
    onUpdate({
      percent: Math.max(0, Math.min(100, Math.round(currentPercent))),
      message: currentMessage,
      detail: currentDetail,
    });
  };

  const stopCrawl = () => {
    if (crawlTimer != null) {
      clearInterval(crawlTimer);
      crawlTimer = null;
    }
  };

  const setStage = (stageOrPercent, detailOverride) => {
    if (stopped) return;
    const isObj = typeof stageOrPercent === 'object' && stageOrPercent !== null;
    const target = isObj ? Number(stageOrPercent.percent) : Number(stageOrPercent);
    if (!Number.isFinite(target)) return;
    stopCrawl();
    currentPercent = Math.max(currentPercent, Math.min(100, target));
    if (isObj && stageOrPercent.message) currentMessage = stageOrPercent.message;
    if (detailOverride) currentDetail = detailOverride;
    else if (isObj && stageOrPercent.detail) currentDetail = stageOrPercent.detail;
    emit();
  };

  /**
   * Gently advance percentage toward `ceiling` while waiting on html2canvas
   * so the bar moves smoothly without ever crossing `ceiling`.
   */
  const crawlToward = (ceiling, detailText) => {
    if (stopped) return;
    stopCrawl();
    if (detailText) currentDetail = detailText;
    const cap = Math.max(currentPercent, Math.min(99, ceiling));
    crawlTimer = setInterval(() => {
      if (stopped) {
        stopCrawl();
        return;
      }
      const remaining = cap - currentPercent;
      if (remaining <= 0.5) {
        stopCrawl();
        return;
      }
      currentPercent = Math.min(cap, currentPercent + Math.max(0.6, remaining * 0.16));
      emit();
    }, tickMs);
  };

  const stop = () => {
    stopped = true;
    stopCrawl();
  };

  return {
    setStage,
    crawlToward,
    stop,
    getPercent: () => Math.round(currentPercent),
  };
}

/**
 * Create a cancellation-aware run token so aborted/stale share runs
 * never emit progress or open the share sheet after cancel/unmount.
 */
export function createShareRunToken() {
  let cancelled = false;
  return {
    cancel: () => { cancelled = true; },
    isCancelled: () => cancelled,
    throwIfCancelled: () => {
      if (cancelled) {
        const err = new Error('Share image preparation cancelled');
        err.code = 'SHARE_PREP_CANCELLED';
        throw err;
      }
    },
  };
}

export function isSharePrepCancelledError(err) {
  return err?.code === 'SHARE_PREP_CANCELLED'
    || err?.name === 'AbortError'
    || /cancel/i.test(String(err?.message || ''));
}

/**
 * Execute an on-demand capture & share workflow with:
 * - Instant validated cache hit (fast path)
 * - In-flight deduplication / run cancellation
 * - 0-100% progress reporting (100% only after validation passes)
 * - Safe dispatch (never invokes shareFn on invalid/empty image)
 */
export async function runOnDemandTransformationShare({
  cacheKey = '',
  cache = transformationShareCache,
  element,
  prepareElement,
  generateDataUrl,
  shareDataUrl,
  onProgress,
  token = createShareRunToken(),
  completeDelayMs = 110,
} = {}) {
  const reporter = createMonotonicProgressReporter(onProgress);

  try {
    token.throwIfCancelled();

    let resolvedElement = element;
    if (typeof prepareElement === 'function') {
      reporter.setStage(SHARE_PROGRESS_STAGES.INIT);
      const prepared = await prepareElement();
      token.throwIfCancelled();
      if (prepared) resolvedElement = prepared;
    }

    let dataUrl = cacheKey && cache ? cache.get(cacheKey) : null;
    if (dataUrl) {
      reporter.setStage(SHARE_PROGRESS_STAGES.VALIDATING, 'Preparing cached image');
    } else {
      if (!resolvedElement) {
        throw new Error('Transformation card is not ready yet. Please try again.');
      }
      reporter.setStage(SHARE_PROGRESS_STAGES.INIT);
      if (typeof generateDataUrl !== 'function') {
        throw new Error('Image generator is unavailable');
      }
      dataUrl = await generateDataUrl(resolvedElement, { reporter, token });
      token.throwIfCancelled();

      const encodedCheck = validateShareDataUrl(dataUrl);
      if (!encodedCheck.ok) {
        throw new Error(`Could not prepare a valid image (${encodedCheck.reason})`);
      }
      if (cacheKey && cache) {
        cache.set(cacheKey, dataUrl);
      }
    }

    token.throwIfCancelled();
    reporter.setStage(SHARE_PROGRESS_STAGES.READY);

    if (completeDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, completeDelayMs));
      token.throwIfCancelled();
    }

    const finalCheck = validateShareDataUrl(dataUrl);
    if (!finalCheck.ok) {
      throw new Error(`Cannot share invalid image (${finalCheck.reason})`);
    }

    const shareResult = typeof shareDataUrl === 'function'
      ? await shareDataUrl(dataUrl)
      : { ok: true };

    return {
      ok: true,
      dataUrl,
      shareResult,
    };
  } finally {
    reporter.stop();
  }
}
