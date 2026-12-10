/**
 * Run: node --test frontend/src/shared/utils/__tests__/shareCaptureGuards.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  captureWithRetryAndFallback,
  isCanvasBlankWhite,
  isPixelBufferBlankWhite,
  prepareClonedShareElement,
  resolveWhatsAppCaption,
  safeDispatchShare,
  validateCapturedCanvas,
  validatePixelBufferCoverage,
  validateShareBlob,
  validateShareDataUrl,
} from '../shareCaptureGuards.js';

function makeBuffer(w, h, fillRgba) {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    buf[i * 4] = fillRgba[0];
    buf[i * 4 + 1] = fillRgba[1];
    buf[i * 4 + 2] = fillRgba[2];
    buf[i * 4 + 3] = fillRgba[3];
  }
  return buf;
}

function paintRowRange(buf, w, startY, endY, rgba) {
  for (let y = startY; y < endY; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const idx = (y * w + x) * 4;
      buf[idx] = rgba[0];
      buf[idx + 1] = rgba[1];
      buf[idx + 2] = rgba[2];
      buf[idx + 3] = rgba[3];
    }
  }
}

function makeMockCanvas(width, height, rgba) {
  return {
    width,
    height,
    getContext: () => ({
      getImageData: () => ({ data: rgba }),
    }),
  };
}

const VALID_JPEG_BASE64 = 'A'.repeat(1024);
const VALID_DATA_URL = `data:image/jpeg;base64,${VALID_JPEG_BASE64}`;

describe('shareCaptureGuards pixel & canvas validation', () => {
  it('treats solid white or fully transparent pixel buffers as blank', () => {
    assert.equal(isPixelBufferBlankWhite(new Uint8ClampedArray([255, 255, 255, 255, 254, 254, 254, 255])), true);
    assert.equal(isPixelBufferBlankWhite(new Uint8ClampedArray([0, 0, 0, 0, 120, 40, 200, 0])), true);
    assert.equal(isPixelBufferBlankWhite([]), true);
  });

  it('detects painted non-white pixels accurately', () => {
    const buf = new Uint8ClampedArray([
      255, 255, 255, 255,
      76, 29, 149, 255,
    ]);
    assert.equal(isPixelBufferBlankWhite(buf), false);
  });

  it('rejects missing, zero-sized, and undersized canvases', () => {
    assert.equal(validateCapturedCanvas(null).reason, 'missing-canvas');
    assert.equal(validateCapturedCanvas({ width: 0, height: 0 }).reason, 'invalid-dimensions');
    assert.equal(validateCapturedCanvas({ width: 768, height: 0 }).reason, 'invalid-dimensions');
    assert.equal(validateCapturedCanvas({ width: 40, height: 40 }).reason, 'invalid-dimensions');
    assert.equal(isCanvasBlankWhite({ width: 0, height: 500 }), true);
  });

  it('rejects fully white canvases', () => {
    const w = 120;
    const h = 120;
    const whiteBuf = makeBuffer(w, h, [255, 255, 255, 255]);
    const coverage = validatePixelBufferCoverage(whiteBuf, w, h);
    assert.equal(coverage.ok, false);
    assert.equal(coverage.reason, 'blank-white');

    const canvasResult = validateCapturedCanvas(makeMockCanvas(w, h, whiteBuf));
    assert.equal(canvasResult.ok, false);
    assert.equal(canvasResult.reason, 'blank-white');
  });

  it('rejects fully transparent canvases', () => {
    const w = 120;
    const h = 120;
    const clearBuf = makeBuffer(w, h, [0, 0, 0, 0]);
    const canvasResult = validateCapturedCanvas(makeMockCanvas(w, h, clearBuf));
    assert.equal(canvasResult.ok, false);
    assert.equal(canvasResult.reason, 'transparent');
  });

  it('rejects partially rendered (header-only) canvases', () => {
    const w = 120;
    const h = 120;
    const partialBuf = makeBuffer(w, h, [255, 255, 255, 255]);
    // Paint only the top header band (rows 4..18 of 120) leaving body & bottom empty white
    paintRowRange(partialBuf, w, 4, 18, [109, 40, 217, 255]);
    const canvasResult = validateCapturedCanvas(makeMockCanvas(w, h, partialBuf));
    assert.equal(canvasResult.ok, false);
    assert.equal(canvasResult.reason, 'partially-rendered');
    assert.equal(canvasResult.populatedBands, 1);
  });

  it('accepts valid multi-band rendered canvases', () => {
    const w = 120;
    const h = 120;
    const validBuf = makeBuffer(w, h, [255, 255, 255, 255]);
    paintRowRange(validBuf, w, 6, 20, [76, 29, 149, 255]);
    paintRowRange(validBuf, w, 48, 66, [15, 23, 42, 255]);
    paintRowRange(validBuf, w, 92, 108, [5, 150, 105, 255]);

    const canvasResult = validateCapturedCanvas(makeMockCanvas(w, h, validBuf));
    assert.equal(canvasResult.ok, true);
    assert.equal(canvasResult.reason, 'valid');
    assert.equal(canvasResult.populatedBands, 3);
  });

  it('moves cloned off-screen fixed elements to (0, 0) visible inside capture viewport', () => {
    const mockEl = {
      style: {
        position: 'fixed',
        left: '-9999px',
        top: '0px',
        opacity: '0',
        visibility: 'hidden',
        zIndex: '-1',
      },
      classList: { contains: () => false },
    };
    prepareClonedShareElement(mockEl);
    assert.equal(mockEl.style.left, '0px');
    assert.equal(mockEl.style.top, '0px');
    assert.equal(mockEl.style.position, 'absolute');
    assert.equal(mockEl.style.opacity, '1');
    assert.equal(mockEl.style.visibility, 'visible');
    assert.equal(mockEl.style.zIndex, '0');
  });
});

describe('shareCaptureGuards encoded payload & share-gate safety', () => {
  it('validates encoded data URLs and Blobs strictly', () => {
    assert.equal(validateShareDataUrl(null).ok, false);
    assert.equal(validateShareDataUrl('https://example.com/a.jpg').ok, false);
    assert.equal(validateShareDataUrl('data:image/jpeg;base64,AA==').reason, 'image-too-small');
    assert.equal(validateShareDataUrl('data:image/jpeg;base64,not!valid!').reason, 'invalid-base64');
    assert.equal(validateShareDataUrl(VALID_DATA_URL).ok, true);

    assert.equal(validateShareBlob(null).reason, 'missing-blob');
    assert.equal(validateShareBlob({ size: 2048, type: 'text/plain' }).reason, 'invalid-blob-type');
    assert.equal(validateShareBlob({ size: 100, type: 'image/jpeg' }).reason, 'blob-too-small');
    assert.equal(validateShareBlob({ size: 4096, type: 'image/jpeg' }).ok, true);
  });

  it('retries at lower scale and succeeds after initial blank-white failure', async () => {
    const validBuf = makeBuffer(120, 120, [255, 255, 255, 255]);
    paintRowRange(validBuf, 120, 6, 20, [76, 29, 149, 255]);
    paintRowRange(validBuf, 120, 50, 70, [15, 23, 42, 255]);
    const whiteBuf = makeBuffer(120, 120, [255, 255, 255, 255]);

    const seenScales = [];
    const result = await captureWithRetryAndFallback({
      retryScales: [1.5, 1],
      primaryCapture: async (scale) => {
        seenScales.push(scale);
        return scale === 1.5
          ? makeMockCanvas(120, 120, whiteBuf)
          : makeMockCanvas(120, 120, validBuf);
      },
      validateCanvas: (c) => validateCapturedCanvas(c),
      encodeCanvas: () => VALID_DATA_URL,
      validateEncoded: (url) => validateShareDataUrl(url),
    });

    assert.equal(result.ok, true);
    assert.equal(result.source, 'primary');
    assert.equal(result.scale, 1);
    assert.deepEqual(seenScales, [1.5, 1]);
  });

  it('uses fallback capture when all primary retries fail', async () => {
    const validBuf = makeBuffer(120, 120, [255, 255, 255, 255]);
    paintRowRange(validBuf, 120, 6, 20, [76, 29, 149, 255]);
    paintRowRange(validBuf, 120, 50, 70, [15, 23, 42, 255]);

    const result = await captureWithRetryAndFallback({
      retryScales: [1.5, 1],
      primaryCapture: async () => ({ width: 0, height: 0 }),
      fallbackCapture: async () => makeMockCanvas(120, 120, validBuf),
      validateCanvas: (c) => validateCapturedCanvas(c),
      encodeCanvas: () => VALID_DATA_URL,
      validateEncoded: (url) => validateShareDataUrl(url),
    });

    assert.equal(result.ok, true);
    assert.equal(result.source, 'fallback');
    assert.equal(result.encoded, VALID_DATA_URL);
  });

  it('returns explicit failure when all retries and fallback fail', async () => {
    const whiteBuf = makeBuffer(120, 120, [255, 255, 255, 255]);
    let shareCalls = 0;

    const captureRes = await captureWithRetryAndFallback({
      retryScales: [1.5, 1],
      primaryCapture: async () => makeMockCanvas(120, 120, whiteBuf),
      fallbackCapture: async () => { throw new Error('fallback DOM missing'); },
      validateCanvas: (c) => validateCapturedCanvas(c),
      encodeCanvas: () => VALID_DATA_URL,
      validateEncoded: (url) => validateShareDataUrl(url),
    });

    assert.equal(captureRes.ok, false);
    assert.equal(captureRes.errors.length, 3);

    const shareRes = await safeDispatchShare({
      payload: captureRes.ok ? captureRes.encoded : null,
      validatePayload: (p) => validateShareDataUrl(p),
      shareFn: async () => { shareCalls += 1; },
    });
    assert.equal(shareRes.ok, false);
    assert.equal(shareRes.blocked, true);
    assert.equal(shareCalls, 0);
  });

  it('never invokes share API on invalid image and preserves caption when valid', async () => {
    let sentArgs = null;
    const blocked = await safeDispatchShare({
      payload: 'data:image/jpeg;base64,tiny',
      validatePayload: (p) => validateShareDataUrl(p),
      shareFn: async (args) => { sentArgs = args; },
    });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.blocked, true);
    assert.equal(sentArgs, null);

    const caption = resolveWhatsAppCaption('  Adithya · Wellness Valley  ');
    assert.equal(caption, 'Adithya · Wellness Valley');
    assert.equal(resolveWhatsAppCaption(null), '');

    const dispatched = await safeDispatchShare({
      payload: VALID_DATA_URL,
      validatePayload: (p) => validateShareDataUrl(p),
      prepareShareArgs: (url) => ({ base64Data: url, text: caption, fileName: 'score.jpg' }),
      shareFn: async (args) => { sentArgs = args; return { sent: true }; },
    });
    assert.equal(dispatched.ok, true);
    assert.equal(dispatched.blocked, false);
    assert.equal(sentArgs.base64Data, VALID_DATA_URL);
    assert.equal(sentArgs.text, 'Adithya · Wellness Valley');
  });
});
