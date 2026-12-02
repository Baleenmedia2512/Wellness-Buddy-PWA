/**
 * Run: node --test frontend/src/features/testimonials/__tests__/compressTestimonialImage.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TRANSFORMATION_SAFE_BYTES,
  arrayBufferToBase64,
  browserHonoredExifOrientation,
  canPassThroughOriginalJpeg,
  compressImage,
  displaySizeAfterOrientation,
  isPortraitAfterOrientation,
  readJpegSize,
  resolveOrientedImageSize,
} from '../utils/compressTestimonialImage.js';

describe('displaySizeAfterOrientation', () => {
  it('swaps dimensions for EXIF 6 (iPhone portrait sensor)', () => {
    assert.deepEqual(displaySizeAfterOrientation(4032, 3024, 6), { width: 3024, height: 4032 });
  });

  it('keeps dimensions for EXIF 1', () => {
    assert.deepEqual(displaySizeAfterOrientation(3024, 4032, 1), { width: 3024, height: 4032 });
  });
});

describe('isPortraitAfterOrientation', () => {
  it('accepts Android raw landscape pixels with EXIF 6', () => {
    assert.equal(isPortraitAfterOrientation(4032, 3024, 6), true);
  });

  it('rejects true landscape EXIF 1', () => {
    assert.equal(isPortraitAfterOrientation(4032, 3024, 1), false);
  });
});

describe('browserHonoredExifOrientation', () => {
  it('detects iPhone Safari: encoded landscape + EXIF 6 + already-portrait Image', () => {
    assert.equal(browserHonoredExifOrientation(3024, 4032, 4032, 3024, 6), true);
  });

  it('does not flag Android WebView: Image still has encoded landscape pixels', () => {
    assert.equal(browserHonoredExifOrientation(4032, 3024, 4032, 3024, 6), false);
  });

  it('is false for EXIF 1 (no dimension swap)', () => {
    assert.equal(browserHonoredExifOrientation(3024, 4032, 3024, 4032, 1), false);
  });
});

describe('resolveOrientedImageSize — iPhone vs Android', () => {
  it('does not re-apply EXIF on iPhone, so a portrait photo stays portrait', () => {
    const resolved = resolveOrientedImageSize(3024, 4032, 4032, 3024, 6);
    assert.equal(resolved.applyExif, false);
    assert.equal(resolved.width, 3024);
    assert.equal(resolved.height, 4032);
    assert.ok(resolved.height > resolved.width);
  });

  it('applies EXIF on Android so landscape pixels become portrait', () => {
    const resolved = resolveOrientedImageSize(4032, 3024, 4032, 3024, 6);
    assert.equal(resolved.applyExif, true);
    assert.equal(resolved.width, 3024);
    assert.equal(resolved.height, 4032);
    assert.ok(resolved.height > resolved.width);
  });

  it('rejects a real landscape photo on both platforms', () => {
    const iphone = resolveOrientedImageSize(4032, 3024, 4032, 3024, 1);
    const android = resolveOrientedImageSize(4032, 3024, 4032, 3024, 1);
    assert.ok(iphone.height <= iphone.width);
    assert.ok(android.height <= android.width);
  });

  it('the old iPhone bug: applying EXIF twice would look like landscape', () => {
    const imgW = 3024;
    const imgH = 4032;
    const orientation = 6;
    assert.equal(isPortraitAfterOrientation(imgW, imgH, orientation), false);
    const resolved = resolveOrientedImageSize(imgW, imgH, 4032, 3024, orientation);
    assert.ok(resolved.height > resolved.width);
  });
});

describe('readJpegSize', () => {
  it('reads SOF0 width and height', () => {
    const jpeg = new Uint8Array([
      0xFF, 0xD8,
      0xFF, 0xC0, 0x00, 0x0B,
      0x08, 0x0F, 0xC0, 0x0B, 0xD0, 0x03, 0x01, 0x22, 0x00,
      0xFF, 0xDA, 0x00, 0x02,
    ]);
    assert.deepEqual(readJpegSize(jpeg.buffer), { width: 3024, height: 4032 });
  });

  it('returns null for non-JPEG', () => {
    assert.equal(readJpegSize(new Uint8Array([0x00, 0x00]).buffer), null);
  });
});

describe('2 MB safe pass-through without compression', () => {
  it('defines TRANSFORMATION_SAFE_BYTES as 2 MB', () => {
    assert.equal(TRANSFORMATION_SAFE_BYTES, 2 * 1024 * 1024);
  });

  it('passes through unrotated JPEG within 2 MB limit', () => {
    const jpeg = new Uint8Array([
      0xFF, 0xD8,
      0xFF, 0xC0, 0x00, 0x0B,
      0x08, 0x04, 0x00, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00,
      0xFF, 0xDA, 0x00, 0x02,
    ]);
    assert.equal(canPassThroughOriginalJpeg({
      buffer: jpeg.buffer,
      orientation: 1,
      passThroughMaxBytes: TRANSFORMATION_SAFE_BYTES,
      allowLandscape: true,
      width: 800,
      height: 1024,
    }), true);
  });

  it('rejects pass-through for PNG, rotated EXIF, or files above 2 MB', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    assert.equal(canPassThroughOriginalJpeg({
      buffer: png.buffer,
      orientation: 1,
      passThroughMaxBytes: TRANSFORMATION_SAFE_BYTES,
      allowLandscape: true,
    }), false);

    const smallJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]);
    assert.equal(canPassThroughOriginalJpeg({
      buffer: smallJpeg.buffer,
      orientation: 6,
      passThroughMaxBytes: TRANSFORMATION_SAFE_BYTES,
      allowLandscape: true,
    }), false);

    assert.equal(canPassThroughOriginalJpeg({
      buffer: { byteLength: TRANSFORMATION_SAFE_BYTES + 1 },
      orientation: 1,
      passThroughMaxBytes: TRANSFORMATION_SAFE_BYTES,
      allowLandscape: true,
    }), false);
  });

  it('compressImage returns exact original base64 bytes for unrotated JPEG <= 2 MB', async () => {
    const jpeg = new Uint8Array([
      0xFF, 0xD8,
      0xFF, 0xC0, 0x00, 0x0B,
      0x08, 0x04, 0x00, 0x03, 0x20, 0x03, 0x01, 0x22, 0x00,
      0xFF, 0xDA, 0x00, 0x02,
    ]);
    const file = {
      type: 'image/jpeg',
      async arrayBuffer() {
        return jpeg.buffer;
      },
    };
    const result = await compressImage(file, {
      allowLandscape: true,
      passThroughMaxBytes: TRANSFORMATION_SAFE_BYTES,
      targetBytes: TRANSFORMATION_SAFE_BYTES,
    });
    assert.equal(result.base64, arrayBufferToBase64(jpeg.buffer));
    assert.equal(result.preview, `data:image/jpeg;base64,${result.base64}`);
  });
});
