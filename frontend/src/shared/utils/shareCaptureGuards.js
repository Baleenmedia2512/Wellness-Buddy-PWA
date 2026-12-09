/**
 * Pure guards & DOM clone helpers for html2canvas share captures.
 * Prevents off-screen (-9999px) blank-white captures and keeps captions consistent
 * across cached and live WhatsApp shares.
 */

/**
 * Check an RGBA pixel buffer (e.g. from a 32x32 probe canvas) to see if all
 * pixels are blank (solid near-white or fully transparent).
 * @param {Uint8ClampedArray|number[]} rgba
 * @returns {boolean}
 */
export function isPixelBufferBlankWhite(rgba) {
  if (!rgba || rgba.length < 4) return true;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    if (a > 10 && (r < 245 || g < 245 || b < 245)) {
      return false;
    }
  }
  return true;
}

/**
 * Inspect an RGBA pixel buffer for opaque coverage, non-white content ratio,
 * and vertical band distribution to reject blank-white, transparent, and
 * partially rendered (e.g. header-only) captures.
 *
 * @param {Uint8ClampedArray|number[]} rgba
 * @param {number} width
 * @param {number} height
 * @param {object} [opts]
 * @returns {{ ok: boolean, reason: string, opaqueRatio: number, contentRatio: number, populatedBands: number }}
 */
export function validatePixelBufferCoverage(rgba, width, height, opts = {}) {
  const {
    minOpaqueRatio = 0.05,
    minContentRatio = 0.004,
    bandCount = 3,
    minPopulatedBands = 2,
  } = opts;

  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (w <= 0 || h <= 0 || !rgba || rgba.length < w * h * 4) {
    return {
      ok: false,
      reason: 'invalid-buffer',
      opaqueRatio: 0,
      contentRatio: 0,
      populatedBands: 0,
    };
  }

  const totalPixels = w * h;
  const effectiveBands = Math.max(1, Math.min(bandCount, h));
  const bandHits = new Array(effectiveBands).fill(0);
  let opaquePixels = 0;
  let contentPixels = 0;

  for (let y = 0; y < h; y += 1) {
    const bandIdx = Math.min(effectiveBands - 1, Math.floor((y * effectiveBands) / h));
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const a = rgba[idx + 3];
      if (a > 10) {
        opaquePixels += 1;
        if (r < 245 || g < 245 || b < 245) {
          contentPixels += 1;
          bandHits[bandIdx] += 1;
        }
      }
    }
  }

  const opaqueRatio = opaquePixels / totalPixels;
  const contentRatio = contentPixels / totalPixels;
  const populatedBands = bandHits.filter((count) => count > 0).length;

  if (opaquePixels === 0 || opaqueRatio < minOpaqueRatio) {
    return {
      ok: false,
      reason: 'transparent',
      opaqueRatio,
      contentRatio,
      populatedBands,
    };
  }

  if (contentPixels === 0) {
    return {
      ok: false,
      reason: 'blank-white',
      opaqueRatio,
      contentRatio,
      populatedBands,
    };
  }

  if (contentRatio < minContentRatio || populatedBands < minPopulatedBands) {
    return {
      ok: false,
      reason: 'partially-rendered',
      opaqueRatio,
      contentRatio,
      populatedBands,
    };
  }

  return {
    ok: true,
    reason: 'valid',
    opaqueRatio,
    contentRatio,
    populatedBands,
  };
}

/**
 * Validate captured canvas dimensions and visual content coverage.
 * Rejects missing, zero-sized, undersized, transparent, blank-white, or partially rendered canvases.
 *
 * @param {HTMLCanvasElement|null|undefined} canvas
 * @param {object} [opts]
 * @returns {{ ok: boolean, reason: string, width: number, height: number, opaqueRatio?: number, contentRatio?: number, populatedBands?: number }}
 */
export function validateCapturedCanvas(canvas, opts = {}) {
  const { minWidth = 100, minHeight = 100, probeSize = 36 } = opts;

  if (!canvas || typeof canvas.width !== 'number' || typeof canvas.height !== 'number') {
    return { ok: false, reason: 'missing-canvas', width: 0, height: 0 };
  }

  const { width, height } = canvas;
  if (width < minWidth || height < minHeight || width <= 0 || height <= 0) {
    return { ok: false, reason: 'invalid-dimensions', width, height };
  }

  if (typeof document === 'undefined') {
    try {
      const directCtx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
      if (directCtx && typeof directCtx.getImageData === 'function') {
        const imageData = directCtx.getImageData(0, 0, width, height);
        return {
          ...validatePixelBufferCoverage(imageData?.data, width, height, opts),
          width,
          height,
        };
      }
    } catch {
      return { ok: false, reason: 'readback-failed', width, height };
    }
    return { ok: true, reason: 'no-dom-probe', width, height };
  }

  try {
    const probe = document.createElement('canvas');
    probe.width = probeSize;
    probe.height = probeSize;
    const ctx = probe.getContext('2d');
    if (!ctx) return { ok: false, reason: 'missing-context', width, height };
    ctx.clearRect(0, 0, probeSize, probeSize);
    ctx.drawImage(canvas, 0, 0, probeSize, probeSize);
    const { data } = ctx.getImageData(0, 0, probeSize, probeSize);
    return {
      ...validatePixelBufferCoverage(data, probeSize, probeSize, opts),
      width,
      height,
    };
  } catch {
    return { ok: false, reason: 'readback-failed', width, height };
  }
}

/**
 * Downsample a canvas to 32x32 and check whether anything non-white painted.
 * Fails open (returns false) if pixel readback is unavailable.
 * @param {HTMLCanvasElement|null|undefined} canvas
 * @returns {boolean}
 */
export function isCanvasBlankWhite(canvas) {
  if (!canvas || !canvas.width || !canvas.height) return true;
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('canvas');
    probe.width = 32;
    probe.height = 32;
    const ctx = probe.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 32, 32);
    ctx.drawImage(canvas, 0, 0, 32, 32);
    const { data } = ctx.getImageData(0, 0, 32, 32);
    return isPixelBufferBlankWhite(data);
  } catch {
    return false;
  }
}

/**
 * Validate an encoded `data:image/...;base64,...` string before saving or sharing.
 * @param {unknown} dataUrl
 * @param {{ minBytes?: number }} [opts]
 * @returns {{ ok: boolean, reason: string, mimeType?: string, estimatedBytes?: number }}
 */
export function validateShareDataUrl(dataUrl, { minBytes = 512 } = {}) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return { ok: false, reason: 'invalid-data-url' };
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return { ok: false, reason: 'malformed-data-url' };
  }
  const header = dataUrl.slice(0, commaIdx);
  if (!header.includes(';base64')) {
    return { ok: false, reason: 'not-base64' };
  }
  const mimeType = header.slice(5, header.indexOf(';'));
  const base64Body = dataUrl.slice(commaIdx + 1).replace(/\s+/g, '');
  if (!base64Body || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64Body)) {
    return { ok: false, reason: 'invalid-base64' };
  }
  const padding = base64Body.endsWith('==') ? 2 : base64Body.endsWith('=') ? 1 : 0;
  const estimatedBytes = Math.floor((base64Body.length * 3) / 4) - padding;
  if (estimatedBytes < minBytes) {
    return { ok: false, reason: 'image-too-small', estimatedBytes, mimeType };
  }
  return { ok: true, reason: 'valid', mimeType, estimatedBytes };
}

/**
 * Validate a captured Blob before sharing.
 * @param {Blob|null|undefined} blob
 * @param {{ minBytes?: number }} [opts]
 * @returns {{ ok: boolean, reason: string, mimeType?: string, size?: number }}
 */
export function validateShareBlob(blob, { minBytes = 512 } = {}) {
  if (!blob || typeof blob.size !== 'number') {
    return { ok: false, reason: 'missing-blob' };
  }
  const mimeType = typeof blob.type === 'string' ? blob.type : '';
  if (!mimeType.startsWith('image/')) {
    return { ok: false, reason: 'invalid-blob-type', mimeType, size: blob.size };
  }
  if (blob.size < minBytes) {
    return { ok: false, reason: 'blob-too-small', mimeType, size: blob.size };
  }
  return { ok: true, reason: 'valid', mimeType, size: blob.size };
}

/**
 * Execute capture with ordered scale retries and an optional fallback capture source.
 * Validates both canvas pixels and encoded output on every attempt.
 */
export async function captureWithRetryAndFallback({
  primaryCapture,
  fallbackCapture,
  validateCanvas,
  encodeCanvas,
  validateEncoded,
  retryScales = [1.5, 1],
  onAttemptError,
} = {}) {
  const errors = [];
  const scales = Array.isArray(retryScales) && retryScales.length > 0 ? retryScales : [1];

  const evaluateCandidate = async (captureFn, scale, source, attemptIndex) => {
    const canvas = await captureFn(scale, { source, attemptIndex });
    const canvasCheck = validateCanvas
      ? await validateCanvas(canvas)
      : { ok: Boolean(canvas && canvas.width > 0 && canvas.height > 0), reason: canvas ? 'valid' : 'missing-canvas' };

    if (!canvasCheck || !canvasCheck.ok) {
      throw new Error(`Invalid captured canvas (${canvasCheck?.reason || 'unknown'})`);
    }

    const encoded = encodeCanvas ? await encodeCanvas(canvas) : canvas;
    if (validateEncoded) {
      const encodedCheck = await validateEncoded(encoded);
      if (!encodedCheck || !encodedCheck.ok) {
        throw new Error(`Invalid encoded image (${encodedCheck?.reason || 'unknown'})`);
      }
    }

    return { ok: true, source, scale, canvas, encoded, validation: canvasCheck };
  };

  if (typeof primaryCapture === 'function') {
    for (let i = 0; i < scales.length; i += 1) {
      const scale = scales[i];
      try {
        return await evaluateCandidate(primaryCapture, scale, 'primary', i);
      } catch (err) {
        errors.push({ source: 'primary', scale, message: err?.message || String(err) });
        if (typeof onAttemptError === 'function') {
          onAttemptError(err, { source: 'primary', scale, attemptIndex: i });
        }
      }
    }
  }

  if (typeof fallbackCapture === 'function') {
    const fallbackScale = scales[scales.length - 1] || 1;
    try {
      return await evaluateCandidate(fallbackCapture, fallbackScale, 'fallback', scales.length);
    } catch (err) {
      errors.push({ source: 'fallback', scale: fallbackScale, message: err?.message || String(err) });
      if (typeof onAttemptError === 'function') {
        onAttemptError(err, { source: 'fallback', scale: fallbackScale, attemptIndex: scales.length });
      }
    }
  }

  const lastMessage = errors[errors.length - 1]?.message || 'Capture failed';
  return { ok: false, reason: lastMessage, errors };
}

/**
 * Gate any share dispatch behind strict payload validation so invalid/blank
 * images never reach native or Web Share APIs.
 */
export async function safeDispatchShare({
  payload,
  validatePayload,
  shareFn,
  prepareShareArgs,
} = {}) {
  const validation = validatePayload
    ? await validatePayload(payload)
    : { ok: Boolean(payload), reason: payload ? 'valid' : 'missing-payload' };

  if (!validation || !validation.ok) {
    return {
      ok: false,
      blocked: true,
      reason: validation?.reason || 'invalid-payload',
    };
  }

  if (typeof shareFn !== 'function') {
    return { ok: false, blocked: true, reason: 'missing-share-handler' };
  }

  const args = prepareShareArgs ? prepareShareArgs(payload) : payload;
  const result = await shareFn(args);
  return { ok: true, blocked: false, result };
}

/**
 * Reset off-screen positioning inside html2canvas's cloned DOM so elements
 * parked at `left: -9999px` are placed at (0, 0) within the capture viewport.
 * @param {HTMLElement|null|undefined} clonedEl
 */
export function prepareClonedShareElement(clonedEl) {
  if (!clonedEl || !clonedEl.style) return;
  const left = String(clonedEl.style.left || '').trim();
  const top = String(clonedEl.style.top || '').trim();
  if (left.startsWith('-') || clonedEl.classList?.contains('-left-[9999px]')) {
    clonedEl.style.left = '0px';
  }
  if (top.startsWith('-')) {
    clonedEl.style.top = '0px';
  }
  if (clonedEl.style.position === 'fixed') {
    clonedEl.style.position = 'absolute';
  }
  clonedEl.style.opacity = '1';
  clonedEl.style.visibility = 'visible';
  clonedEl.style.zIndex = '0';
}

/**
 * Normalize caption text for direct WhatsApp share (`shareToWhatsApp`).
 * @param {unknown} text
 * @returns {string}
 */
export function resolveWhatsAppCaption(text) {
  return String(text || '').trim();
}
