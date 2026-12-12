/**
 * TransformationShareCard.jsx
 * Clean standalone Transformation card for share/download.
 *
 * Mirrors the Diary Food Card pattern:
 *   - Off-screen (or hidden) card is captured with html2canvas
 *   - Share Photo: captures the Before vs After card (photos + health issues)
 *   - Share Video: shares the real Health/Business .mp4 files
 *   - Download Image / Download Video buttons are not shown on the member card
 *
 * html2canvas compat rules:
 *   - No flex/grid — table + block + margin:0 auto
 *   - No CSS gap — padding/margin
 *   - No inline-flex — inline-block for pills
 *   - No CSS gradients in the capture target — solid colours only
 *   - 9:16 portrait (540×960 → 1080×1920 @ scale 2) for full-screen mobile WhatsApp share
 *     (html2canvas ignores object-fit and would stretch photos on WhatsApp)
 */
import React, { useRef, useState, useCallback, forwardRef, useEffect } from 'react';
import { X, Download, Share2, CheckCircle } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import {
  shareCachedDataUrl,
  shareImageDirectly,
  waitForElementCaptureReady,
} from '../../../shared/utils/shareUtils';
import {
  captureWithRetryAndFallback,
  prepareClonedShareElement,
  validateCapturedCanvas,
  validateShareBlob,
  validateShareDataUrl,
} from '../../../shared/utils/shareCaptureGuards';
import { saveImageBlobToGallery } from '../../../shared/plugins/saveToGalleryPlugin';
import { APP_VERSION, getVersionString } from '../../../config/version';
import {
  shareResultVideos,
} from '../utils/downloadVideo.js';
import { drawImageCoverTop } from '../utils/fitContainSize.js';
import {
  CARD_H,
  CARD_W,
  shareCardPhotoHeight,
} from '../utils/shareCardLayout.js';
import ShareImageProgressModal from './ShareImageProgressModal.jsx';
import {
  buildTransformationShareCacheKey,
  createShareRunToken,
  isSharePrepCancelledError,
  runOnDemandTransformationShare,
  SHARE_PROGRESS_STAGES,
  transformationShareCache,
} from '../utils/transformationSharePipeline.js';
import {
  corsReloadUrl,
  isCanvasTaintError,
  isInlineCaptureSrc,
} from '../utils/shareCardCapture.js';

export { CARD_H, CARD_W };

const TICK_SIZE = 28;
const FRAME_BG = '#f3f4f6';
/** Output scale. 2× html2canvas on a 540×960 card blocked low-end phones for 20s+. */
const CAPTURE_SCALE = 1.5;
const SHARE_JPEG_QUALITY = 0.82;
const CARD_FONT = "'Poppins', Arial, Helvetica, sans-serif";
const SCRIPT_FONT = "'Pacifico', 'Segoe Script', 'Comic Sans MS', cursive";
const BEFORE_BRUSH = '#e11d72';
const AFTER_BRUSH = '#16a34a';

function ensureShareCardFonts() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('wv-poppins-font')) return;
  const link = document.createElement('link');
  link.id = 'wv-poppins-font';
  link.rel = 'stylesheet';
  link.href = 'https://fonts.googleapis.com/css2?family=Pacifico&family=Poppins:wght@500;600;700;800&display=swap';
  document.head.appendChild(link);
}
ensureShareCardFonts();

const CHECK_MARK_SRC =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none">'
    + '<path d="M20 6L9 17l-5-5" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'
    + '</svg>',
  );

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

/** Absolute logo URL — Capacitor often fails on bare `/logo.png` during capture. */
function shareCardLogoFetchUrl() {
  try {
    return new URL('/logo.png', window.location.origin).href;
  } catch {
    return '/logo.png';
  }
}

async function fetchImageAsDataUrl(src) {
  const res = await fetch(src);
  if (!res.ok) return null;
  const blob = await res.blob();
  if (!String(blob.type || '').startsWith('image/')) return null;
  return blobToDataUrl(blob);
}

function decodeImageElement(src, { crossOrigin = null } = {}) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = crossOrigin;
    const timer = setTimeout(() => {
      image.onload = null;
      image.onerror = null;
      reject(new Error('Transformation photo took too long to load'));
    }, 4000);
    image.onload = () => {
      clearTimeout(timer);
      if (image.naturalWidth > 0) resolve(image);
      else reject(new Error('Transformation photo is empty'));
    };
    image.onerror = () => {
      clearTimeout(timer);
      reject(new Error('Transformation photo failed to load'));
    };
    image.src = src;
  });
}

/**
 * Read photo pixels in CORS mode.
 * A painted <img> can be tainted (displayed via a no-cors load) even when the
 * bucket allows a real CORS fetch — that is the Full Team share failure.
 */
async function loadUntaintedPhoto(src) {
  const attempts = [src];
  const busted = corsReloadUrl(src);
  if (busted !== src) attempts.push(busted);
  let lastErr = null;
  for (const candidate of attempts) {
    try {
      const dataUrl = await fetchImageAsDataUrl(candidate);
      if (!dataUrl) continue;
      return await decodeImageElement(dataUrl);
    } catch (err) {
      lastErr = err;
    }
  }
  for (const candidate of attempts) {
    try {
      return await decodeImageElement(candidate, { crossOrigin: 'anonymous' });
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Could not read transformation photo');
}

let cachedShareLogoDataUrlPromise = null;

async function getCachedShareLogoDataUrl(candidates) {
  if (!cachedShareLogoDataUrlPromise) {
    cachedShareLogoDataUrlPromise = (async () => {
      for (const candidate of candidates) {
        try {
          const dataUrl = await fetchImageAsDataUrl(candidate);
          if (dataUrl) return dataUrl;
        } catch {
          // try next candidate
        }
      }
      return null;
    })();
  }
  const result = await cachedShareLogoDataUrlPromise;
  if (!result) cachedShareLogoDataUrlPromise = null;
  return result;
}

async function inlineImagesForCapture(el) {
  const imgs = Array.from(el.querySelectorAll('img'));
  await Promise.all(imgs.map(async (img) => {
    const isLogo = img.hasAttribute('data-share-logo');
    const src = img.currentSrc || img.getAttribute('src') || '';
    if (isInlineCaptureSrc(src)) return;
    // Before/After are baked later. A decoded photo may be a no-cors bitmap;
    // inlining it here used to skip the CORS refetch that Full Team needs.
    if (img.hasAttribute('data-keep-ratio')) return;
    if (img.complete && img.naturalWidth > 0 && !isLogo) return;
    const candidates = isLogo
      ? [src, shareCardLogoFetchUrl(), '/logo.png'].filter(Boolean)
      : [src].filter(Boolean);
    if (isLogo) {
      const cachedLogo = await getCachedShareLogoDataUrl(candidates);
      if (cachedLogo) {
        img.removeAttribute('crossorigin');
        img.src = cachedLogo;
      }
      return;
    }
    for (const candidate of candidates) {
      try {
        const dataUrl = await fetchImageAsDataUrl(candidate);
        if (!dataUrl) continue;
        img.removeAttribute('crossorigin');
        img.src = dataUrl;
        return;
      } catch {
        // try next candidate
      }
    }
  }));
}

function waitForImage(img) {
  return new Promise((resolve) => {
    if (img.complete && img.naturalWidth > 0) {
      resolve();
      return;
    }
    const done = () => resolve();
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
    setTimeout(done, 1500);
  });
}

function paintCoverPhoto(source, w, h, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = FRAME_BG;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawImageCoverTop(ctx, source, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.95);
}

/**
 * Paint each photo into a 2× canvas using cover + top crop.
 * Baking at CSS size made html2canvas upscale a small JPEG and the share looked blurry.
 * Full Team photos are often already decoded as a no-cors bitmap; exporting that taints
 * the canvas. On SecurityError, reload the same URL in CORS mode and bake that.
 */
async function bakeKeepRatioPhotos(el, scale = CAPTURE_SCALE) {
  const imgs = Array.from(el.querySelectorAll('img[data-keep-ratio]'));
  await Promise.all(imgs.map(async (img) => {
    const w = Math.round(img.clientWidth || img.width || 0);
    const h = Math.round(img.clientHeight || img.height || 0);
    if (w < 2 || h < 2) return;
    const src = img.currentSrc || img.getAttribute('src') || '';
    let source = img;
    if (!source.naturalWidth || !source.naturalHeight) {
      if (isInlineCaptureSrc(src)) return;
      source = await loadUntaintedPhoto(src);
    }
    let dataUrl;
    try {
      dataUrl = paintCoverPhoto(source, w, h, scale);
    } catch (err) {
      if (!isCanvasTaintError(err) || isInlineCaptureSrc(src)) throw err;
      source = await loadUntaintedPhoto(src);
      dataUrl = paintCoverPhoto(source, w, h, scale);
    }
    if (!dataUrl) return;
    img.removeAttribute('crossorigin');
    img.src = dataUrl;
    img.style.width = `${w}px`;
    img.style.height = `${h}px`;
    img.style.objectFit = 'fill';
    img.setAttribute('width', String(w));
    img.setAttribute('height', String(h));
  }));
}

function waitForShareFontsBounded(maxMs = 250) {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  if (document.fonts.status === 'loaded') return Promise.resolve();
  const tasks = [];
  if (typeof document.fonts.load === 'function') {
    tasks.push(document.fonts.load('40px Pacifico').catch(() => {}));
  }
  if (document.fonts.ready) {
    tasks.push(document.fonts.ready.catch(() => {}));
  }
  if (tasks.length === 0) return Promise.resolve();
  return Promise.race([
    Promise.allSettled(tasks),
    new Promise((resolve) => { setTimeout(resolve, maxMs); }),
  ]);
}

function nextAnimationFrame() {
  if (typeof requestAnimationFrame !== 'function') {
    return new Promise((resolve) => { setTimeout(resolve, 16); });
  }
  return new Promise((resolve) => { requestAnimationFrame(() => resolve()); });
}

function createIsolatedCaptureClone(el) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    `width:${CARD_W}px`,
    'height:auto',
    'opacity:1',
    'pointer-events:none',
    'z-index:-1',
    'overflow:hidden',
  ].join(';');
  const clone = el.cloneNode(true);
  clone.removeAttribute('id');
  host.appendChild(clone);
  document.body.appendChild(host);
  return { host, clone };
}

async function renderTransformationCardCanvas(el, { reporter = null, token = null, skipClone = false } = {}) {
  if (!el) throw new Error('Transformation card is not ready');
  token?.throwIfCancelled?.();
  ensureShareCardFonts();

  // Load html2canvas chunk concurrently while waiting briefly for fonts.
  const html2canvasPromise = import('html2canvas').then((mod) => mod.default);
  reporter?.setStage(SHARE_PROGRESS_STAGES.FONTS_AND_ENGINE);
  await waitForShareFontsBounded(250);
  token?.throwIfCancelled?.();

  let tempHost = null;
  let targetEl = el;
  if (!skipClone) {
    const isolated = createIsolatedCaptureClone(el);
    tempHost = isolated.host;
    targetEl = isolated.clone;
    await nextAnimationFrame();
    token?.throwIfCancelled?.();
  }

  try {
    if ((targetEl.offsetWidth || 0) < 100 || (targetEl.offsetHeight || 0) < 100) {
      throw new Error('Transformation card dimensions are not ready yet');
    }

    targetEl.querySelectorAll('[data-brush-label]').forEach((node) => {
      const word = node.getAttribute('data-brush-label') || '';
      const img = node.querySelector('img[data-brush-word]');
      if (!img || !word) return;
      const width = node.clientWidth || BRUSH_LABEL_W;
      img.width = width;
      img.style.width = `${width}px`;
      img.style.height = `${BRUSH_LABEL_H}px`;
      img.src = paintCenteredBrushLabel(word, width);
    });

    reporter?.setStage(SHARE_PROGRESS_STAGES.PHOTOS);
    await inlineImagesForCapture(targetEl);
    token?.throwIfCancelled?.();

    const cardImages = Array.from(targetEl.querySelectorAll('img'));
    await Promise.all(cardImages.map(waitForImage));
    token?.throwIfCancelled?.();

    const photoImgs = Array.from(
      targetEl.querySelectorAll('img[data-photo-slot], img[data-share-slot="collage"], img[data-keep-ratio]'),
    );
    const brokenPhoto = photoImgs.find((img) => {
      const src = img.currentSrc || img.getAttribute('src') || '';
      return Boolean(src) && (!img.complete || img.naturalWidth <= 0);
    });
    if (brokenPhoto) {
      throw new Error('Transformation photos failed to load. Please check your connection and try again.');
    }

    reporter?.setStage(SHARE_PROGRESS_STAGES.BAKE);
    const photos = Array.from(targetEl.querySelectorAll('img[data-keep-ratio]'));
    await bakeKeepRatioPhotos(targetEl, CAPTURE_SCALE);
    await Promise.all(photos.map(waitForImage));
    token?.throwIfCancelled?.();

    const readyCheck = await waitForElementCaptureReady(targetEl, {
      maxImageWaitMs: 800,
      maxFontWaitMs: 0,
      waitFrames: 1,
    });
    if (!readyCheck.ok) {
      throw new Error(`Transformation card is not ready (${readyCheck.reason})`);
    }
    token?.throwIfCancelled?.();

    reporter?.setStage(SHARE_PROGRESS_STAGES.RENDERING);
    reporter?.crawlToward(84, 'Generating high-quality image');

    const html2canvas = await html2canvasPromise;
    token?.throwIfCancelled?.();

    const retryScales = CAPTURE_SCALE > 1 ? [CAPTURE_SCALE, 1] : [1];
    const recovery = await captureWithRetryAndFallback({
      retryScales,
      primaryCapture: async (scale, { attemptIndex }) => {
        token?.throwIfCancelled?.();
        if (attemptIndex > 0) {
          await new Promise((r) => { setTimeout(r, 60); });
          token?.throwIfCancelled?.();
        }
        const markerId = `wv-tr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        targetEl.setAttribute('data-wv-share-target', markerId);
        try {
          return await html2canvas(targetEl, {
            useCORS: true,
            allowTaint: false,
            scale,
            backgroundColor: '#ffffff',
            logging: false,
            imageTimeout: 2000,
            removeContainer: true,
            foreignObjectRendering: false,
            onclone: (clonedDoc) => {
              const clonedTarget = clonedDoc.querySelector(`[data-wv-share-target="${markerId}"]`);
              prepareClonedShareElement(clonedTarget);
            },
          });
        } finally {
          targetEl.removeAttribute('data-wv-share-target');
        }
      },
      validateCanvas: (canvas) => validateCapturedCanvas(canvas, { minWidth: 100, minHeight: 100 }),
    });

    token?.throwIfCancelled?.();
    if (!recovery.ok) {
      throw new Error('Could not generate the share image. Please try again.');
    }
    return recovery.canvas;
  } finally {
    if (tempHost) tempHost.remove();
  }
}

export async function captureTransformationCardAsBlob(el, opts = {}) {
  const canvas = await renderTransformationCardCanvas(el, opts);
  opts?.token?.throwIfCancelled?.();
  opts?.reporter?.setStage(SHARE_PROGRESS_STAGES.VALIDATING);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Failed to create image from transformation card'));
    }, 'image/png');
  });
  const blobCheck = validateShareBlob(blob);
  if (!blobCheck.ok) {
    throw new Error(`Invalid transformation image blob (${blobCheck.reason})`);
  }
  return blob;
}

/** JPEG data URL used by the share sheet. One encode — no PNG round-trip. */
export async function captureTransformationCardShareDataUrl(el, opts = {}) {
  const canvas = await renderTransformationCardCanvas(el, opts);
  opts?.token?.throwIfCancelled?.();
  opts?.reporter?.setStage(SHARE_PROGRESS_STAGES.VALIDATING);
  const dataUrl = canvas.toDataURL('image/jpeg', SHARE_JPEG_QUALITY);
  const dataUrlCheck = validateShareDataUrl(dataUrl);
  if (!dataUrlCheck.ok) {
    throw new Error(`Invalid transformation image (${dataUrlCheck.reason})`);
  }
  return dataUrl;
}

/**
 * Resolve Before/After img nodes by slot (never by DOM order alone).
 * @param {HTMLElement} el
 */
function photoSlotImages(el) {
  const beforeImg = el.querySelector('img[data-photo-slot="before"]')
    || el.querySelectorAll('img[data-keep-ratio]')[0]
    || null;
  const afterImg = el.querySelector('img[data-photo-slot="after"]')
    || el.querySelectorAll('img[data-keep-ratio]')[1]
    || null;
  return { beforeImg, afterImg };
}

/**
 * Ensure Before/After photos on the share card are painted before capture.
 * Optionally swap in draft data-URLs so email matches the in-app pair.
 * @param {HTMLElement} el
 * @param {{ beforeSrc?: string|null, afterSrc?: string|null }} [photoSrc]
 */
export async function prepareTransformationCardPhotos(el, photoSrc = {}) {
  if (!el) return;
  const collageImg = el.querySelector('img[data-share-slot="collage"]');
  if (collageImg) {
    const src = photoSrc.beforeSrc || photoSrc.afterSrc;
    if (src) {
      collageImg.removeAttribute('crossorigin');
      collageImg.src = src;
    }
    await waitForImage(collageImg);
    if (!(collageImg.complete && collageImg.naturalWidth > 0)) {
      throw new Error('Transformation collage not ready for card capture');
    }
    return;
  }
  const { beforeImg, afterImg } = photoSlotImages(el);
  if (beforeImg && photoSrc.beforeSrc) {
    beforeImg.removeAttribute('crossorigin');
    beforeImg.src = photoSrc.beforeSrc;
  }
  if (afterImg && photoSrc.afterSrc) {
    afterImg.removeAttribute('crossorigin');
    afterImg.src = photoSrc.afterSrc;
  }
  const imgs = [beforeImg, afterImg].filter(Boolean);
  await Promise.all(imgs.map(waitForImage));
  // Reject captures where After never decoded (avoids baking wrong/blank pixels).
  if (afterImg && !(afterImg.complete && afterImg.naturalWidth > 0)) {
    throw new Error('After photo not ready for transformation card capture');
  }
  if (beforeImg && !(beforeImg.complete && beforeImg.naturalWidth > 0)) {
    throw new Error('Before photo not ready for transformation card capture');
  }
}

/**
 * JPEG data URL of the share card for coach OTP email upload (keeps under API size limit).
 * Captures a CLONE so the live share card is never mutated (prevents wrong After bake).
 * @param {HTMLElement} el
 * @param {{ quality?: number, maxBase64Chars?: number, beforeSrc?: string|null, afterSrc?: string|null }} [opts]
 * @returns {Promise<string>}
 */
export async function captureTransformationCardAsJpegDataUrl(el, opts = {}) {
  if (!el) throw new Error('Transformation card is not ready');
  const quality = opts.quality ?? 0.82;
  const maxBase64Chars = opts.maxBase64Chars ?? Math.floor(1.35 * 1024 * 1024);

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    `width:${CARD_W}px`,
    'height:auto',
    'opacity:1',
    'pointer-events:none',
    'z-index:-1',
    'overflow:hidden',
  ].join(';');
  const clone = el.cloneNode(true);
  clone.removeAttribute('id');
  host.appendChild(clone);
  document.body.appendChild(host);

  try {
    await prepareTransformationCardPhotos(clone, {
      beforeSrc: opts.beforeSrc,
      afterSrc: opts.afterSrc,
    });
    const pngBlob = await captureTransformationCardAsBlob(clone, { skipClone: true });
    const bitmap = typeof createImageBitmap === 'function'
      ? await createImageBitmap(pngBlob)
      : null;

    const canvas = document.createElement('canvas');
    if (bitmap) {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not encode transformation card');
      ctx.drawImage(bitmap, 0, 0);
      if (typeof bitmap.close === 'function') bitmap.close();
    } else {
      const pngUrl = await blobToDataUrl(pngBlob);
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Could not encode transformation card'));
        image.src = pngUrl;
      });
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not encode transformation card');
      ctx.drawImage(img, 0, 0);
    }

    let q = quality;
    let dataUrl = canvas.toDataURL('image/jpeg', q);
    while (dataUrl.length > maxBase64Chars && q > 0.45) {
      q = Math.max(0.45, q - 0.08);
      dataUrl = canvas.toDataURL('image/jpeg', q);
    }
    const dataUrlCheck = validateShareDataUrl(dataUrl);
    if (!dataUrlCheck.ok) {
      throw new Error(`Invalid transformation JPEG (${dataUrlCheck.reason})`);
    }
    return dataUrl;
  } finally {
    host.remove();
  }
}

function transformationFileName(userName) {
  return `transformation-${String(userName || 'result').replace(/\s+/g, '-').toLowerCase()}.png`;
}

function transformationShareOptions(userName) {
  return {
    title: 'My Wellness Transformation',
    text: '',
    fileName: transformationFileName(userName),
  };
}

export async function sharePreparedTransformationCard(dataUrl, userName, shareOpts = {}) {
  const dataUrlCheck = validateShareDataUrl(dataUrl);
  if (!dataUrlCheck.ok) {
    throw new Error(`Cannot share invalid transformation image (${dataUrlCheck.reason})`);
  }
  const opts = {
    ...transformationShareOptions(userName),
    ...shareOpts,
  };
  const shared = await shareCachedDataUrl(dataUrl, opts);
  if (!shared) await shareImageDirectly(dataUrl, opts);
}

export async function shareTransformationCard(element, userName, _testimonial = null, opts = {}) {
  if (!element) throw new Error('Transformation card is not ready');
  const dataUrl = await captureTransformationCardShareDataUrl(element, opts);
  await sharePreparedTransformationCard(dataUrl, userName, opts.shareOpts);
}

function shareCardCacheKey(testimonial, userName) {
  return buildTransformationShareCacheKey(testimonial, userName);
}

export async function downloadTransformationCardImage(element, userName) {
  if (!element) throw new Error('Transformation card is not ready');
  const blob = await captureTransformationCardAsBlob(element);
  await saveImageBlobToGallery(blob, transformationFileName(userName));
}

function VerifiedTick() {
  const inset = Math.round((TICK_SIZE - 14) / 2);
  return (
    <span
      style={{
        position: 'absolute',
        top: 8,
        left: 8,
        width: TICK_SIZE,
        height: TICK_SIZE,
        borderRadius: TICK_SIZE / 2,
        background: '#16a34a',
        boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
        overflow: 'hidden',
      }}
      aria-label="Verified"
    >
      <img
        src={CHECK_MARK_SRC}
        alt=""
        width={14}
        height={14}
        style={{
          display: 'block',
          position: 'absolute',
          top: inset,
          left: inset,
          width: 14,
          height: 14,
        }}
      />
    </span>
  );
}

const BRUSH_LABEL_W = 240;
const BRUSH_LABEL_H = 48;

/**
 * Paint Before/After the same way the on-screen label is centered.
 * html2canvas shifts CSS text-align + rotate, so WhatsApp and mail were
 * getting an off-center word. A bitmap keeps the center.
 */
function paintCenteredBrushLabel(label, width = BRUSH_LABEL_W) {
  const boxW = Math.max(120, Math.round(width) || BRUSH_LABEL_W);
  const scale = 3;
  const canvas = document.createElement('canvas');
  canvas.width = boxW * scale;
  canvas.height = BRUSH_LABEL_H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(scale, scale);
  ctx.clearRect(0, 0, boxW, BRUSH_LABEL_H);
  ctx.translate(boxW / 2, BRUSH_LABEL_H / 2);
  ctx.rotate((-3 * Math.PI) / 180);
  ctx.font = `40px ${SCRIPT_FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.36)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.fillText(String(label || ''), 0, 1);
  return canvas.toDataURL('image/png');
}

function BrushScriptLabel({ label }) {
  const imgRef = useRef(null);
  const [src, setSrc] = useState('');

  useEffect(() => {
    let cancelled = false;
    const paint = () => {
      if (cancelled) return;
      const width = imgRef.current?.parentElement?.clientWidth || BRUSH_LABEL_W;
      setSrc(paintCenteredBrushLabel(label, width));
    };
    const ready = document.fonts?.load
      ? document.fonts.load('40px Pacifico').then(paint, paint)
      : Promise.resolve().then(paint);
    ready.catch(paint);
    return () => {
      cancelled = true;
    };
  }, [label]);

  return (
    <img
      ref={imgRef}
      data-brush-word="1"
      alt={label}
      src={src || undefined}
      draggable={false}
      width={BRUSH_LABEL_W}
      height={BRUSH_LABEL_H}
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 20,
        width: '100%',
        height: BRUSH_LABEL_H,
        margin: 0,
        padding: 0,
        border: 0,
        pointerEvents: 'none',
      }}
    />
  );
}

function BrushLabel({ label, side }) {
  const color = side === 'left' ? BEFORE_BRUSH : AFTER_BRUSH;
  return (
    <div
      data-brush-label={label}
      style={{
        position: 'absolute',
        left: '7%',
        right: '7%',
        bottom: 16,
        height: 92,
        textAlign: 'center',
      }}
    >
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 3,
          right: 1,
          top: 19,
          height: 53,
          display: 'block',
          background: color,
          borderRadius: '38% 13% 35% 18% / 30% 48% 35% 52%',
          transform: 'rotate(-2deg) skewX(-7deg)',
          opacity: 0.96,
        }}
      />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 13,
          right: 16,
          top: 13,
          height: 14,
          display: 'block',
          background: color,
          borderRadius: '70% 16% 65% 12%',
          transform: 'rotate(2deg)',
          opacity: 0.76,
        }}
      />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 0,
          right: 22,
          top: 62,
          height: 10,
          display: 'block',
          background: color,
          borderRadius: '20% 75% 18% 70%',
          transform: 'rotate(1deg)',
          opacity: 0.72,
        }}
      />
      <span
        aria-hidden="true"
        style={{
          position: 'absolute',
          left: 8,
          right: 8,
          top: 35,
          height: 12,
          display: 'block',
          background: color,
          borderRadius: '65% 20% 70% 16%',
          transform: 'rotate(-5deg)',
          opacity: 0.65,
        }}
      />
      <BrushScriptLabel label={label} />
    </div>
  );
}

function PhotoCell({ src, label, scriptLabel, isVerified, side, photoH }) {
  return (
    <td
      style={{
        width: '50%',
        verticalAlign: 'top',
        padding: 0,
      }}
    >
      <div style={side === 'left' ? { paddingRight: 4 } : { paddingLeft: 4 }}>
        <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 14 }}>
          {src ? (
            <img
              alt={label}
              data-keep-ratio="1"
              data-photo-slot={side === 'left' ? 'before' : 'after'}
              crossOrigin="anonymous"
              src={src}
              style={{
                display: 'block',
                width: '100%',
                height: photoH,
                objectFit: 'cover',
                objectPosition: 'top',
              }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: photoH,
                background: FRAME_BG,
              }}
            />
          )}
          <BrushLabel label={scriptLabel} side={side} />
          {isVerified && src ? <VerifiedTick /> : null}
        </div>
        <p style={{
          margin: '8px 0 0',
          textAlign: 'center',
          fontSize: 11,
          fontWeight: 700,
          color: '#9ca3af',
          letterSpacing: '1.4px',
          textTransform: 'uppercase',
          lineHeight: '14px',
          fontFamily: CARD_FONT,
        }}
        >
          {label}
        </p>
      </div>
    </td>
  );
}

/**
 * Standalone transformation card — capture this element, never the page.
 * Before vs After photos. Videos are shared as real files.
 */
export const TransformationCardContent = forwardRef(function TransformationCardContent(
  { testimonial, userName },
  ref,
) {
  const beforeSrc = testimonial?.beforeImageUrl || null;
  const afterSrc = testimonial?.afterImageUrl || null;
  const beforePathStr = String(testimonial?.beforeImagePath || '');
  const afterPathStr = String(testimonial?.afterImagePath || '');
  const isManualSinglePath = /(?:^|\/)manual_/i.test(beforePathStr) || /(?:^|\/)manual_/i.test(afterPathStr);
  const shareAsCollage = typeof testimonial?.shareAsCollage === 'boolean'
    ? testimonial.shareAsCollage
    : (!isManualSinglePath && Boolean(beforeSrc && afterSrc && beforeSrc === afterSrc));
  const collageSrc = beforeSrc || afterSrc;
  const isCollageCard = Boolean(shareAsCollage && collageSrc);
  const isSinglePhoto = Boolean(
    collageSrc
    && (isCollageCard || isManualSinglePath || testimonial?.singlePhoto === true || !afterSrc || beforeSrc === afterSrc),
  );
  const showPhotoRow = Boolean(beforeSrc || afterSrc);
  const isVerified = testimonial?.status === 'verified';
  const displayName = String(userName || 'Customer').trim() || 'Customer';
  const photoH = shareCardPhotoHeight({
    issueCount: 0,
    hasResultPill: false,
  });

  return (
    <div
      ref={ref}
      id="wv-transformation-share-card"
      style={{
        position: 'relative',
        width: CARD_W,
        height: 'auto',
        paddingBottom: isCollageCard ? 0 : 14,
        background: '#ffffff',
        overflow: 'hidden',
        fontFamily: CARD_FONT,
        boxSizing: 'border-box',
      }}
    >
      <div style={{ background: '#059669', padding: '10px 16px 8px' }}>
        <table
          style={{ width: '100%', borderCollapse: 'collapse' }}
          cellPadding={0}
          cellSpacing={0}
        >
          <tbody>
            <tr>
              <td style={{ width: 44, verticalAlign: 'middle', padding: 0, paddingRight: 10, lineHeight: 0 }}>
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    background: '#ffffff',
                    overflow: 'hidden',
                    textAlign: 'center',
                    lineHeight: '38px',
                  }}
                >
                  <img
                    data-share-logo="1"
                    src={shareCardLogoFetchUrl()}
                    alt="Wellness Valley"
                    style={{
                      display: 'inline-block',
                      width: 30,
                      height: 30,
                      objectFit: 'contain',
                      verticalAlign: 'middle',
                    }}
                  />
                </div>
              </td>
              <td style={{ verticalAlign: 'middle', padding: 0, lineHeight: 0 }}>
                <p style={{ margin: 0, color: '#ffffff', fontSize: 20, fontWeight: 800, lineHeight: '26px' }}>
                  {`Wellness Valley (${String(APP_VERSION.VERSION || getVersionString()).replace(/\s+/g, '')})`}
                </p>
                <p style={{
                  margin: '2px 0 0',
                  color: '#a7f3d0',
                  fontSize: 13,
                  fontWeight: 600,
                  lineHeight: '18px',
                }}
                >
                  Transformation Results
                </p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {!isCollageCard && (
        <div style={{ padding: '13px 16px 11px', textAlign: 'center' }}>
          <p style={{
            margin: 0,
            fontSize: 22,
            fontWeight: 800,
            color: '#111827',
            lineHeight: '28px',
            letterSpacing: '0.3px',
            fontFamily: CARD_FONT,
            whiteSpace: 'nowrap',
          }}
          >
            {displayName}
          </p>
        </div>
      )}

      {showPhotoRow && (
        <div style={{ padding: isCollageCard ? 0 : '0 12px' }}>
          {isSinglePhoto && collageSrc ? (
            <div style={{ width: '100%' }}>
              <div
                style={{
                  position: 'relative',
                  width: '100%',
                  overflow: 'hidden',
                  borderRadius: isCollageCard ? 0 : 14,
                  background: isCollageCard ? 'transparent' : FRAME_BG,
                }}
              >
                <img
                  data-share-slot="collage"
                  src={collageSrc}
                  alt="Transformation"
                  crossOrigin="anonymous"
                  style={{
                    width: '100%',
                    height: 'auto',
                    maxHeight: isCollageCard ? 880 : photoH,
                    objectFit: 'contain',
                    objectPosition: 'center',
                    display: 'block',
                  }}
                />
                {isVerified ? (
                  <span
                    style={{
                      position: 'absolute',
                      top: 8,
                      left: 8,
                      width: TICK_SIZE,
                      height: TICK_SIZE,
                      borderRadius: '50%',
                      background: '#16a34a',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <img src={CHECK_MARK_SRC} alt="" width={14} height={14} />
                  </span>
                ) : null}
              </div>
            </div>
          ) : (
            <table
              style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}
              cellPadding={0}
              cellSpacing={0}
            >
              <tbody>
                <tr>
                  <PhotoCell
                    src={beforeSrc}
                    label="BEFORE"
                    scriptLabel="Before"
                    isVerified={isVerified}
                    side="left"
                    photoH={photoH}
                  />
                  <PhotoCell
                    src={afterSrc}
                    label="AFTER"
                    scriptLabel="After"
                    isVerified={isVerified}
                    side="right"
                    photoH={photoH}
                  />
                </tr>
              </tbody>
            </table>
          )}
        </div>
      )}

    </div>
  );
});

const INITIAL_SHARE_PROGRESS = {
  open: false,
  phase: 'generating',
  percent: 0,
  message: 'Preparing image for share...',
  detail: '',
  errorMessage: null,
  readyDataUrl: null,
  mode: 'share',
};

async function saveShareDataUrlToGallery(dataUrl, userName) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const blobCheck = validateShareBlob(blob);
  if (!blobCheck.ok) {
    throw new Error(`Invalid transformation image blob (${blobCheck.reason})`);
  }
  await saveImageBlobToGallery(blob, transformationFileName(userName));
}

function useOnDemandTransformationShare() {
  const [progressState, setProgressState] = useState(INITIAL_SHARE_PROGRESS);
  const mountedRef = useRef(true);
  const activeTokenRef = useRef(null);
  const lastParamsRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeTokenRef.current?.cancel();
      activeTokenRef.current = null;
    };
  }, []);

  const closeModal = useCallback(() => {
    activeTokenRef.current?.cancel();
    activeTokenRef.current = null;
    if (mountedRef.current) setProgressState(INITIAL_SHARE_PROGRESS);
  }, []);

  const execute = useCallback(async (params) => {
    if (activeTokenRef.current && !activeTokenRef.current.isCancelled()) return;
    lastParamsRef.current = params;
    const {
      element,
      ensureCardElement = null,
      cacheKey = '',
      userName,
      mode = 'share',
      onStatus,
    } = params;

    const token = createShareRunToken();
    activeTokenRef.current = token;
    const baseMessage = mode === 'download'
      ? 'Preparing image to save...'
      : 'Preparing image for share...';

    onStatus?.(null);
    setProgressState({
      open: true,
      phase: 'generating',
      percent: 0,
      message: baseMessage,
      detail: 'Setting up transformation card',
      errorMessage: null,
      readyDataUrl: null,
      mode,
    });

    let webGestureDeferred = false;
    let generatedDataUrl = null;

    try {
      await runOnDemandTransformationShare({
        cacheKey,
        cache: transformationShareCache,
        element,
        prepareElement: typeof ensureCardElement === 'function'
          ? () => ensureCardElement()
          : undefined,
        token,
        onProgress: ({ percent, detail }) => {
          if (!mountedRef.current || activeTokenRef.current !== token || token.isCancelled()) {
            return;
          }
          setProgressState((prev) => ({
            ...prev,
            open: true,
            phase: 'generating',
            percent,
            message: percent >= 100
              ? (mode === 'download' ? 'Saving image...' : 'Opening share...')
              : baseMessage,
            detail: detail || prev.detail,
          }));
        },
        generateDataUrl: (el, ctx) => captureTransformationCardShareDataUrl(el, ctx),
        shareDataUrl: async (dataUrl) => {
          generatedDataUrl = dataUrl;
          if (mode === 'download') {
            await saveShareDataUrlToGallery(dataUrl, userName);
            return { ok: true };
          }
          await sharePreparedTransformationCard(dataUrl, userName, {
            onWebGestureExpired: () => {
              webGestureDeferred = true;
            },
          });
          return { ok: true };
        },
      });

      if (!mountedRef.current || activeTokenRef.current !== token || token.isCancelled()) {
        return;
      }
      activeTokenRef.current = null;

      if (webGestureDeferred && generatedDataUrl) {
        setProgressState({
          open: true,
          phase: 'ready',
          percent: 100,
          message: 'Image ready to share',
          detail: '',
          errorMessage: null,
          readyDataUrl: generatedDataUrl,
          mode,
        });
        return;
      }

      setProgressState(INITIAL_SHARE_PROGRESS);
      onStatus?.(mode === 'download' ? 'saved' : 'shared');
    } catch (err) {
      if (activeTokenRef.current === token) {
        activeTokenRef.current = null;
      }
      if (!mountedRef.current) return;
      if (token.isCancelled() || isSharePrepCancelledError(err)) {
        setProgressState(INITIAL_SHARE_PROGRESS);
        onStatus?.(null);
        return;
      }
      console.error('[testimonials] on-demand share failed', err);
      onStatus?.('error');
      setProgressState((prev) => ({
        ...prev,
        open: true,
        phase: 'error',
        errorMessage: err?.message || 'Could not generate the share image. Please try again.',
      }));
    }
  }, []);

  const retry = useCallback(() => {
    if (lastParamsRef.current) {
      void execute(lastParamsRef.current);
    }
  }, [execute]);

  const shareReadyNow = useCallback(async () => {
    const readyUrl = progressState.readyDataUrl;
    const last = lastParamsRef.current;
    if (!readyUrl || !last) return;
    try {
      await sharePreparedTransformationCard(readyUrl, last.userName);
      if (mountedRef.current) {
        setProgressState(INITIAL_SHARE_PROGRESS);
        last.onStatus?.('shared');
      }
    } catch (err) {
      if (isSharePrepCancelledError(err)) {
        if (mountedRef.current) setProgressState(INITIAL_SHARE_PROGRESS);
        return;
      }
      if (mountedRef.current) {
        setProgressState((prev) => ({
          ...prev,
          phase: 'error',
          errorMessage: err?.message || 'Could not open share. Please try again.',
        }));
      }
    }
  }, [progressState.readyDataUrl]);

  const downloadReadyNow = useCallback(async () => {
    const readyUrl = progressState.readyDataUrl;
    const last = lastParamsRef.current;
    if (!readyUrl || !last) return;
    try {
      await saveShareDataUrlToGallery(readyUrl, last.userName);
      if (mountedRef.current) {
        setProgressState(INITIAL_SHARE_PROGRESS);
        last.onStatus?.('saved');
      }
    } catch (err) {
      if (mountedRef.current) {
        setProgressState((prev) => ({
          ...prev,
          phase: 'error',
          errorMessage: err?.message || 'Could not save image. Please try again.',
        }));
      }
    }
  }, [progressState.readyDataUrl]);

  return {
    progressState,
    isBusy: progressState.open && progressState.phase === 'generating',
    startShareFlow: execute,
    cancelShareFlow: closeModal,
    closeModal,
    retry,
    shareReadyNow,
    downloadReadyNow,
  };
}

/**
 * Optional preview modal — kept for callers that still open a preview.
 * Share/download still capture the card element on demand, never on mount.
 */
export default function TransformationShareCard({
  testimonial,
  userName,
  hasAfter,
  videoThumbnailUrl,
  onClose,
}) {
  const cardRef = useRef(null);
  const [status, setStatus] = useState(null);
  const cacheKey = buildTransformationShareCacheKey(testimonial, userName);
  const {
    progressState,
    isBusy,
    startShareFlow,
    cancelShareFlow,
    closeModal,
    retry,
    shareReadyNow,
    downloadReadyNow,
  } = useOnDemandTransformationShare();

  const run = useCallback((mode) => {
    if (!cardRef.current || isBusy) return;
    void startShareFlow({
      element: cardRef.current,
      cacheKey,
      userName,
      mode,
      onStatus: setStatus,
    });
  }, [cacheKey, isBusy, startShareFlow, userName]);

  return (
    <div
      className="fixed inset-0 z-[110] bg-black/75 flex flex-col items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="w-full max-w-[340px] space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-white text-sm font-semibold">Your Transformation Card</p>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full bg-white/20 text-white hover:bg-white/30">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-auto rounded-2xl shadow-2xl" style={{ maxHeight: '65vh' }}>
          <TransformationCardContent
            ref={cardRef}
            testimonial={testimonial}
            userName={userName}
          />
        </div>

        {status === 'saved' && (
          <p className="text-green-400 text-xs text-center font-semibold flex items-center justify-center gap-1">
            <CheckCircle className="h-3.5 w-3.5" /> Saved to Gallery
          </p>
        )}
        {status === 'shared' && (
          <p className="text-green-400 text-xs text-center font-semibold flex items-center justify-center gap-1">
            <CheckCircle className="h-3.5 w-3.5" /> Ready to share
          </p>
        )}
        {status === 'error' && (
          <p className="text-red-400 text-xs text-center">Could not complete that action. Please try again.</p>
        )}

        <div className="flex gap-3">
          <TouchFeedbackButton
            onClick={() => run('download')}
            disabled={isBusy}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-white text-gray-800 text-sm font-bold shadow disabled:opacity-60"
          >
            <Download className="h-4 w-4" /> {isBusy && progressState.mode === 'download' ? 'Preparing…' : 'Download Image'}
          </TouchFeedbackButton>
          <TouchFeedbackButton
            onClick={() => run('share')}
            disabled={isBusy}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl bg-green-500 text-white text-sm font-bold shadow disabled:opacity-60"
          >
            <Share2 className="h-4 w-4" /> Share
          </TouchFeedbackButton>
        </div>
      </div>

      <ShareImageProgressModal
        isOpen={progressState.open}
        phase={progressState.phase}
        percent={progressState.percent}
        message={progressState.message}
        detail={progressState.detail}
        errorMessage={progressState.errorMessage}
        onCancel={cancelShareFlow}
        onRetry={retry}
        onShareReady={shareReadyNow}
        onDownloadReady={downloadReadyNow}
        onClose={closeModal}
      />
    </div>
  );
}

/**
 * Single Share control. kind="photo" generates & validates the card on demand
 * with a 0-100% progress modal; kind="video" shares Health/Business videos.
 * variant="icon" — compact top-of-card share icon; "button" — full-width CTA.
 */
export function TransformationShareActions({
  kind = 'photo',
  cardRef,
  ensureCardElement = null,
  userName,
  testimonial = null,
  disabled = false,
  onBeforeAction,
  variant = 'button',
  className = '',
}) {
  const [videoBusy, setVideoBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const isVideo = kind === 'video';
  const isIcon = variant === 'icon';
  const shareKey = isVideo ? '' : shareCardCacheKey(testimonial, userName);
  const {
    progressState,
    isBusy: photoBusy,
    startShareFlow,
    cancelShareFlow,
    closeModal,
    retry,
    shareReadyNow,
    downloadReadyNow,
  } = useOnDemandTransformationShare();

  const busy = isVideo ? videoBusy : photoBusy;

  const run = useCallback(async () => {
    if (disabled || busy) return;
    if (!isVideo) {
      // Share the card already on screen on demand. Direct and Full both have photo URLs
      // on the list row. Refetching detail swaps those URLs and reloads the
      // photos as a no-cors bitmap, which makes toDataURL throw on Full Team.
      await startShareFlow({
        element: cardRef?.current,
        ensureCardElement,
        cacheKey: shareKey,
        userName,
        mode: 'share',
        onStatus: setStatus,
      });
      return;
    }

    setVideoBusy(true);
    setStatus(null);
    try {
      let resolved = testimonial;
      if (typeof onBeforeAction === 'function') {
        const detail = await onBeforeAction();
        if (detail) resolved = detail;
      }
      await shareResultVideos(resolved);
      setStatus('shared');
    } catch (err) {
      if (isSharePrepCancelledError(err)) {
        setStatus(null);
        return;
      }
      console.error('[testimonials] share failed', err);
      setStatus('error');
    } finally {
      setVideoBusy(false);
    }
  }, [busy, cardRef, disabled, ensureCardElement, isVideo, onBeforeAction, shareKey, startShareFlow, testimonial, userName]);

  const progressModal = !isVideo ? (
    <ShareImageProgressModal
      isOpen={progressState.open}
      phase={progressState.phase}
      percent={progressState.percent}
      message={progressState.message}
      detail={progressState.detail}
      errorMessage={progressState.errorMessage}
      onCancel={cancelShareFlow}
      onRetry={retry}
      onShareReady={shareReadyNow}
      onDownloadReady={downloadReadyNow}
      onClose={closeModal}
    />
  ) : null;

  if (isIcon) {
    return (
      <>
        <div className={`relative shrink-0 ${className}`}>
          <TouchFeedbackButton
            onClick={run}
            disabled={disabled || busy}
            className="p-2 rounded-full text-green-700 hover:bg-green-50 disabled:opacity-50 transition-colors"
            aria-label={isVideo ? 'Share video' : 'Share transformation card'}
          >
            <Share2 className={`h-5 w-5 ${busy ? 'animate-pulse' : ''}`} />
          </TouchFeedbackButton>
          {status === 'error' && (
            <p className="absolute right-0 top-full mt-1 whitespace-nowrap text-[10px] text-red-600">
              Share failed
            </p>
          )}
        </div>
        {progressModal}
      </>
    );
  }

  return (
    <>
      <div className={`space-y-1 pt-0.5 ${className}`}>
        <TouchFeedbackButton
          onClick={run}
          disabled={disabled || busy}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-green-600 text-white text-[12px] font-bold disabled:opacity-60"
        >
          <Share2 className="h-4 w-4" />
          {busy
            ? (isVideo ? 'Sharing…' : `Preparing… ${progressState.percent}%`)
            : isVideo
              ? 'Share Video'
              : 'Share Image'}
        </TouchFeedbackButton>
        {status === 'shared' && (
          <p className="text-[11px] text-green-700 text-center font-semibold">
            {isVideo ? 'Result videos ready to share' : 'Transformation card ready to share'}
          </p>
        )}
        {status === 'error' && (
          <p className="text-[11px] text-red-600 text-center">Could not complete that action. Please try again.</p>
        )}
      </div>
      {progressModal}
    </>
  );
}
