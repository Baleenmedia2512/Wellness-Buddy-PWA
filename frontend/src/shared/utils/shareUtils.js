// src/utils/shareUtils.js
import html2canvas from "html2canvas";
import { Share } from "@capacitor/share";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { debugLog } from './logger.js';
import { hasValidProfileName } from '../../features/user/domain/profileCompleteness';
import { apiFetch } from '../services/apiFetch.js';
import { getUserEmail as getStoredSessionEmail } from '../services/sessionStorage.js';
import { getVersionString } from '../../config/version.js';
import {
  SHARE_TEXT_SEPARATOR,
  buildQuickShareText,
  composeQuickShareCaption,
  formatTransformationCaption,
} from './shareCaption.js';
import {
  captureWithRetryAndFallback,
  isCanvasBlankWhite,
  prepareClonedShareElement,
  resolveWhatsAppCaption,
  safeDispatchShare,
  validateCapturedCanvas,
  validateShareBlob,
  validateShareDataUrl,
} from './shareCaptureGuards.js';
import { isCallablePhone, whatsAppPhoneDigits } from '../domain/phoneContact.js';

// Export local bindings (not `export { … } from`) so CRA/webpack harmony
// export analysis always lists these names on this module.
export {
  SHARE_TEXT_SEPARATOR,
  buildQuickShareText,
  composeQuickShareCaption,
  formatTransformationCaption,
};

const PROFILE_USER_NAME_KEY = 'wv.profileUserName';

/**
 * Android system-chooser shares (Share.share / WhatsAppShare.shareImage) often
 * send the photo twice when EXTRA_STREAM + EXTRA_TEXT are both set.
 *
 * Manual Log / classify uses shareViaCapacitorAPI → shareToWhatsApp (package-
 * targeted), which can attach EXTRA_TEXT as the image caption safely.
 * Chooser paths still omit text and keep a clipboard backup for paste.
 */
function isAndroidNative() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

function mimeTypeFromDataUrl(dataUrl, fallback = 'image/jpeg') {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return fallback;
  }
  const semi = dataUrl.indexOf(';');
  if (semi <= 5) return fallback;
  return dataUrl.slice(5, semi) || fallback;
}

/** Sync data-URL → File so web share stays inside the user-gesture window. */
function dataUrlToShareFile(dataUrl, fileName, fallbackType = 'image/jpeg') {
  try {
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const mime = mimeTypeFromDataUrl(dataUrl, fallbackType);
    const b64 = dataUrl.slice(comma + 1);
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mime });
    return new File([blob], fileName, { type: mime });
  } catch {
    return null;
  }
}

async function copyWebShareCaptionBackup(text) {
  const caption = String(text || '').trim();
  if (!caption || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return;
  }
  try {
    await navigator.clipboard.writeText(caption);
    debugLog('📋 [CapacitorShare] web caption copied for WhatsApp paste');
  } catch (clipErr) {
    console.warn(
      '⚠️ [CapacitorShare] web clipboard caption failed:',
      clipErr?.message || clipErr,
    );
  }
}

async function copyAndroidShareCaptionBackup(text) {
  const caption = String(text || '').trim();
  if (!caption || !isAndroidNative()) return;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(caption);
      debugLog('📋 Share caption copied to clipboard (Android backup)');
    }
  } catch (err) {
    console.warn('⚠️ Could not copy share caption to clipboard:', err?.message || err);
  }
}

/** Chooser / Share.share path: clipboard only — do not attach text to the intent. */
async function prepareAndroidImageShareCaption(text) {
  const caption = String(text || '').trim();
  if (!caption || !isAndroidNative()) return undefined;
  await copyAndroidShareCaptionBackup(caption);
  return undefined;
}

/**
 * Brand line (Name · Wellness Valley v X.Y.Z) + activity suffix.
 * Resolves the display name from savedUserName / user / cached profile.
 */
export function composeBrandedShareCaption(activitySuffix, { savedUserName = null, user = null } = {}) {
  const email = getUserEmail(user) || getStoredSessionEmail();
  const name = resolveShareDisplayName(savedUserName, user || (email ? { email } : null));
  return composeQuickShareCaption(
    buildQuickShareText(name, getVersionString()),
    activitySuffix,
  );
}

function getUserPhone(user) {
  return (user?.phoneNumber || user?.PhoneNumber || '').trim() || null;
}

/** Persist profile UserName locally so instant share can read it synchronously. */
export function cacheProfileUserName(email, userName) {
  if (!email || !userName?.trim()) return;
  if (!hasValidProfileName(userName, { email })) return;
  try {
    localStorage.setItem(`${PROFILE_USER_NAME_KEY}.${email}`, userName.trim());
  } catch {
    /* quota / private mode — non-fatal */
  }
}

/** Best-effort sync read of the last known profile UserName for this email. */
export function getCachedProfileUserName(email) {
  if (!email) return null;
  try {
    const cached = localStorage.getItem(`${PROFILE_USER_NAME_KEY}.${email}`);
    const trimmed = cached?.trim() || null;
    if (!trimmed || !hasValidProfileName(trimmed, { email })) return null;
    return trimmed;
  } catch {
    return null;
  }
}

/** Session email — supports both `email` and legacy `Email` fields. */
function getUserEmail(user) {
  return (user?.email || user?.Email || '').trim() || null;
}

/**
 * Resolve the best display name for a user in share text / cards.
 *
 * Priority order (valid profile UserName only — never email local-part):
 *   1. savedUserName — profile UserName loaded into app state.
 *   2. Cached profile UserName — last successful /api/user/profile fetch.
 *   3. user.username / user.userName — value returned by auth on login.
 *   4. user.displayName — Firebase Auth display name.
 *   5. user.name — generic name field on the session object.
 *   6. fallback string (default: 'Wellness User').
 */
export function resolveShareDisplayName(savedUserName, user, fallback = 'Wellness User') {
  const email = getUserEmail(user);
  const phoneNumber = getUserPhone(user);
  const candidates = [
    savedUserName,
    email ? getCachedProfileUserName(email) : null,
    user?.username,
    user?.userName,
    user?.displayName,
    user?.name,
  ];
  for (const candidate of candidates) {
    if (hasValidProfileName(candidate, { email, phoneNumber })) {
      return String(candidate).trim();
    }
  }
  return fallback;
}

/** Fetch UserName from /api/user/profile (best-effort). */
async function fetchProfileUserName(email, apiBaseUrl) {
  if (!email || !apiBaseUrl) return null;
  const res = await apiFetch(
    `/api/user/profile?email=${encodeURIComponent(email)}&_t=${Date.now()}`,
    {
      apiBaseUrl,
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
    },
  );
  if (!res.ok) return null;
  const data = await res.json();
  const name = data?.success ? data?.data?.userName?.trim() : null;
  if (!hasValidProfileName(name, { email, phoneNumber: data?.data?.phoneNumber })) return null;
  return name;
}

/**
 * Resolve share display name for Quick Share.
 *
 * Fast path (default): return the sync name immediately (saved / cached /
 * session) so the native share sheet is not blocked on a profile round-trip.
 * Optionally refresh `/api/user/profile` in the background to keep the cache warm.
 *
 * Pass `{ fresh: true }` when a caller must wait for a live profile fetch
 * (e.g. after the user just edited their name).
 */
export async function ensureShareDisplayName(
  savedUserName,
  user,
  apiBaseUrl,
  { fresh = false } = {},
) {
  const email = getUserEmail(user);
  const syncName = resolveShareDisplayName(savedUserName, user);

  if (!fresh && hasValidProfileName(syncName, { email, phoneNumber: getUserPhone(user) })) {
    if (email && apiBaseUrl) {
      // Keep cache fresh without blocking the share sheet.
      void fetchProfileUserName(email, apiBaseUrl)
        .then((fetched) => {
          if (fetched) cacheProfileUserName(email, fetched);
        })
        .catch(() => {});
    }
    return syncName;
  }

  if (email && apiBaseUrl) {
    try {
      const fetched = await fetchProfileUserName(email, apiBaseUrl);
      if (fetched) {
        cacheProfileUserName(email, fetched);
        return fetched;
      }
    } catch {
      /* network — fall through to sync resolution */
    }
  }

  return syncName;
}

/**
 * Reliably check if running on native platform (not web browser)
 * Uses Capacitor.isNativePlatform() which is more accurate than isPlatform()
 */
const isNativePlatform = () => {
  return Capacitor.isNativePlatform();
};

async function waitForPendingImages(element, timeoutMs = 1500) {
  if (!element || typeof element.querySelectorAll !== 'function') return;
  const images = Array.from(element.querySelectorAll('img'));
  if (images.length === 0) return;

  await Promise.all(
    images.map(async (img) => {
      if (!(img.complete && img.naturalWidth > 0)) {
        await new Promise((resolve) => {
          img.addEventListener('load', resolve, { once: true });
          img.addEventListener('error', resolve, { once: true });
          setTimeout(resolve, timeoutMs);
        });
      }
      if (typeof img.decode === 'function' && img.complete && img.naturalWidth > 0) {
        await Promise.race([
          img.decode().catch(() => {}),
          new Promise((resolve) => setTimeout(resolve, Math.min(timeoutMs, 400))),
        ]);
      }
    }),
  );
}

/**
 * Wait for element layout, fonts, and descendant images to settle before html2canvas.
 */
export async function waitForElementCaptureReady(
  element,
  {
    maxImageWaitMs = 1500,
    maxFontWaitMs = 500,
    waitFrames = 2,
  } = {},
) {
  if (!element || (typeof element.isConnected === 'boolean' && !element.isConnected)) {
    return { ok: false, reason: 'disconnected-element', width: 0, height: 0 };
  }

  if (typeof document !== 'undefined' && document.fonts?.ready && document.fonts.status !== 'loaded') {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, maxFontWaitMs)),
    ]);
  }

  await waitForPendingImages(element, maxImageWaitMs);

  if (waitFrames > 0 && typeof requestAnimationFrame === 'function') {
    for (let i = 0; i < waitFrames; i += 1) {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }
  }

  const rect = typeof element.getBoundingClientRect === 'function'
    ? element.getBoundingClientRect()
    : { width: element.offsetWidth || 0, height: element.offsetHeight || 0 };
  const width = Math.max(element.offsetWidth || 0, Math.round(rect.width || 0));
  const height = Math.max(element.offsetHeight || 0, Math.round(rect.height || 0));

  if (width <= 0 || height <= 0) {
    return { ok: false, reason: 'zero-sized-element', width, height };
  }

  return { ok: true, reason: 'ready', width, height };
}

function getElementSafeCaptureScale(desiredScale, width, height, isNative) {
  const numericScale = typeof desiredScale === 'number' && desiredScale > 0 ? desiredScale : 1;
  if (!isNative) return numericScale;
  const maxNativeDim = 2400;
  const largestSide = Math.max(Number(width) || 0, Number(height) || 0);
  if (largestSide > 0 && largestSide * numericScale > maxNativeDim) {
    return Math.max(1, Number((maxNativeDim / largestSide).toFixed(2)));
  }
  return numericScale;
}

async function captureViaInViewportCloneHost(element, runHtml2Canvas) {
  if (typeof document === 'undefined' || !document.body || typeof element.cloneNode !== 'function') {
    return runHtml2Canvas(element);
  }
  const rect = typeof element.getBoundingClientRect === 'function'
    ? element.getBoundingClientRect()
    : { left: 0 };
  const isOffscreen = rect.left < -100 || element.style?.position === 'fixed';
  if (!isOffscreen) {
    return runHtml2Canvas(element);
  }

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:0;top:0;z-index:-1;pointer-events:none;opacity:1;background:#ffffff;';
  const clone = element.cloneNode(true);
  prepareClonedShareElement(clone);
  host.appendChild(clone);
  document.body.appendChild(host);
  try {
    if (typeof requestAnimationFrame === 'function') {
      await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }
    return await runHtml2Canvas(clone);
  } finally {
    host.remove();
  }
}

async function renderElementToShareCanvas(element, options = {}, { forPrecapture = false } = {}) {
  const { targetWidth, targetHeight } = options;
  const isNative = isNativePlatform();

  const readyCheck = await waitForElementCaptureReady(element, {
    maxImageWaitMs: (isNative || forPrecapture) ? 1500 : 250,
    maxFontWaitMs: (isNative || forPrecapture) ? 500 : 120,
    waitFrames: (isNative || forPrecapture) ? 2 : 0,
  });
  if (!readyCheck.ok) {
    debugLog(`❌ Capture aborted — element not ready (${readyCheck.reason}):`, readyCheck);
    return null;
  }

  const canvasWidth = options.width || targetWidth || readyCheck.width;
  const canvasHeight = options.height || targetHeight || readyCheck.height;
  const winW = typeof window !== 'undefined'
    ? Math.max(window.innerWidth || document.documentElement?.clientWidth || 0, canvasWidth || 0)
    : canvasWidth;
  const winH = typeof window !== 'undefined'
    ? Math.max(window.innerHeight || document.documentElement?.clientHeight || 0, canvasHeight || 0)
    : canvasHeight;

  const rawDefaultScale = isNative ? 1.5 : 2;
  const desiredScale = typeof options.scale === 'number' ? options.scale : rawDefaultScale;
  const initialScale = getElementSafeCaptureScale(desiredScale, canvasWidth, canvasHeight, isNative);

  const runCaptureForTarget = async (targetNode, attemptScale) => {
    const markerId = `wv-cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    targetNode.setAttribute('data-wv-share-target', markerId);
    try {
      const html2canvasOpts = {
        backgroundColor: '#ffffff',
        scale: attemptScale,
        useCORS: true,
        allowTaint: false,
        logging: false,
        imageTimeout: forPrecapture && !options.immediate ? 5000 : (options.immediate ? 1500 : 5000),
        removeContainer: true,
        windowWidth: winW || undefined,
        windowHeight: winH || undefined,
        scrollY: (forPrecapture || targetWidth) ? 0 : -window.scrollY,
        scrollX: (forPrecapture || targetWidth) ? 0 : -window.scrollX,
        foreignObjectRendering: false,
        onclone: (clonedDoc) => {
          const clonedTarget = clonedDoc.querySelector(`[data-wv-share-target="${markerId}"]`);
          prepareClonedShareElement(clonedTarget);
        },
      };
      if (options.width) html2canvasOpts.width = options.width;
      if (options.height) html2canvasOpts.height = options.height;

      const canvas = await html2canvas(targetNode, html2canvasOpts);
      let finalCanvas = canvas;
      if (
        targetWidth
        && targetHeight
        && canvas
        && canvas.width > 0
        && canvas.height > 0
        && (canvas.width !== targetWidth || canvas.height !== targetHeight)
      ) {
        const resized = document.createElement('canvas');
        resized.width = targetWidth;
        resized.height = targetHeight;
        const ctx = resized.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetWidth, targetHeight);
          ctx.drawImage(canvas, 0, 0, targetWidth, targetHeight);
          finalCanvas = resized;
        }
      }
      return finalCanvas;
    } finally {
      targetNode.removeAttribute('data-wv-share-target');
    }
  };

  const retryScales = initialScale > 1 ? [initialScale, 1] : [1];
  const recoveryResult = await captureWithRetryAndFallback({
    retryScales,
    primaryCapture: async (attemptScale, { attemptIndex }) => {
      if (attemptIndex > 0) {
        await new Promise((r) => setTimeout(r, 60));
        return captureViaInViewportCloneHost(element, (node) => runCaptureForTarget(node, attemptScale));
      }
      return runCaptureForTarget(element, attemptScale);
    },
    validateCanvas: (canvas) => validateCapturedCanvas(canvas, { minWidth: 100, minHeight: 100 }),
    onAttemptError: (err, { scale, attemptIndex }) => {
      debugLog(`⚠️ Share capture attempt #${attemptIndex + 1} (scale=${scale}) failed:`, err?.message || err);
    },
  });

  if (!recoveryResult.ok) {
    debugLog('❌ All capture retries failed validation:', recoveryResult.errors);
    return null;
  }
  return recoveryResult.canvas;
}

/**
 * Pre-capture an element to a data URL during idle time, so a later share
 * tap can skip html2canvas entirely and go straight to the native share sheet.
 *
 * Returns a JPEG data URL on success, or null on failure (caller should fall
 * back to a live captureAndShare).
 *
 * Uses requestIdleCallback when available so the heavy paint never competes
 * with user interaction.
 */
export const precaptureShareImage = (element, options = {}) => {
  const {
    quality = 0.95,
    immediate = false,
  } = options;

  return new Promise((resolve) => {
    if (!element) {
      resolve(null);
      return;
    }

    const run = async () => {
      try {
        const start = performance.now();
        const finalCanvas = await renderElementToShareCanvas(element, options, { forPrecapture: true });
        if (!finalCanvas || isCanvasBlankWhite(finalCanvas)) {
          resolve(null);
          return;
        }
        const dataUrl = finalCanvas.toDataURL('image/jpeg', quality);
        const encodedCheck = validateShareDataUrl(dataUrl);
        if (!encodedCheck.ok) {
          debugLog(`⚠️ Pre-capture produced invalid encoded dataUrl (${encodedCheck.reason})`);
          resolve(null);
          return;
        }
        debugLog(
          `🟢 Pre-captured share image in ${Math.round(performance.now() - start)} ms (${Math.round(dataUrl.length / 1024)} KB string, ${finalCanvas.width}x${finalCanvas.height})`,
        );
        resolve(dataUrl);
      } catch (err) {
        console.warn('⚠️ Pre-capture failed (will fall back to live capture):', err);
        resolve(null);
      }
    };

    // User-initiated share flows pass immediate:true so capture starts right away.
    if (immediate) {
      run();
      return;
    }

    // Background warm-up uses idle time so it never competes with user input.
    if (typeof window.requestIdleCallback === "function") {
      window.requestIdleCallback(run, { timeout: 2000 });
    } else {
      setTimeout(run, 50);
    }
  });
};

/**
 * Share a pre-captured image data URL via the standard Capacitor Share API
 * (NOT the custom WhatsAppShare plugin). The image, caption text, and link
 * are all passed to `Share.share({ files, text, title })` so the user can
 * pick any target (WhatsApp, Telegram, Messages, etc.) from the native
 * share sheet. No clipboard, no manual paste.
 *
 * Returns:
 *   { ok: true, dismissed: false } — share completed
 *   { ok: true, dismissed: true }  — user cancelled the share sheet
 *   { ok: false, error }           — fatal failure (caller should fall back)
 *
 * @param {string} dataUrl  - JPEG/PNG data URL of the image to share
 * @param {object} options  - { title, text, fileName }
 */

/**
 * Share a plain-text message directly to WhatsApp so it renders as a
 * rich link-preview card (using the page's Open Graph meta tags).
 *
 * On native (Android / iOS): opens WhatsApp via the `whatsapp://` URI scheme
 * which triggers WhatsApp's OG crawler — the recipient sees a branded card
 * with title, description, and thumbnail instead of a raw URL.
 *
 * Falls back to the system share sheet if WhatsApp is not installed.
 * On web: opens https://wa.me/?text=<encoded> in a new tab.
 *
 * Returns true when the intent was dispatched (including user-cancel which
 * WhatsApp surfaces as a normal close).
 *
 * @param {string} text  - The message to pre-fill in WhatsApp (typically just the share URL).
 * @param {string} [phone] - Optional member phone; opens that chat when present.
 */
export const shareTextViaWhatsApp = async (text, phone = null) => {
  const encoded = encodeURIComponent(text || '');
  const phoneDigits = isCallablePhone(phone) ? (whatsAppPhoneDigits(phone) || '') : '';

  if (Capacitor.isNativePlatform()) {
    try {
      const nativeUrl = phoneDigits
        ? `whatsapp://send?phone=${phoneDigits}&text=${encoded}`
        : `whatsapp://send?text=${encoded}`;
      const { completed } = await App.openUrl({ url: nativeUrl });
      if (completed) return true;
      // WhatsApp not installed — fall back to system share sheet.
    } catch {
      // App.openUrl threw (e.g. no handler) — fall through to Share.share.
    }
    // System-share fallback: user can still pick WhatsApp or another app.
    try {
      await Share.share({ text, dialogTitle: 'Share via' });
      return true;
    } catch (shareErr) {
      const isCancelled = (shareErr?.message || '').toLowerCase().includes('cancel');
      return isCancelled; // cancelled by user counts as handled
    }
  }

  // Web fallback — open the member chat when we have a phone.
  const webUrl = phoneDigits
    ? `https://wa.me/${phoneDigits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
  window.open(webUrl, '_blank');
  return true;
};

export const shareViaCapacitorAPI = async (dataUrl, options = {}) => {
  const {
    title = "Wellness Valley",
    text = "",
    fileName = `wellness-valley-${Date.now()}.jpg`,
    phoneNumber = null,
    primeWhatsAppChat = false,
  } = options;

  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:")) {
    return { ok: false, error: new Error("invalid dataUrl") };
  }

  const isCanceled = (err) => {
    const msg = (err?.message || "").toLowerCase();
    return msg.includes("cancel") || msg.includes("dismiss") || msg.includes("abort");
  };

  // ── NATIVE (iOS / Android) ────────────────────────────────────────────
  if (Capacitor.isNativePlatform()) {
    // Android Manual Log / classify: open WhatsApp directly with image + caption,
    // falling back to the native Android chooser (shareImage) before Share.share.
    if (isAndroidNative()) {
      const mimeType = mimeTypeFromDataUrl(dataUrl);
      const caption = String(text || "").trim();
      const { WhatsAppShare } = Capacitor.Plugins || {};
      if (WhatsAppShare) {
        await copyAndroidShareCaptionBackup(caption);
        if (typeof WhatsAppShare.shareToWhatsApp === "function") {
          try {
            const waPayload = {
              base64Data: dataUrl,
              fileName,
              text: caption,
              mimeType,
            };
            const phone = String(phoneNumber || "").trim();
            if (phone) waPayload.phoneNumber = phone;
            if (primeWhatsAppChat) waPayload.primeWhatsAppChat = true;
            await WhatsAppShare.shareToWhatsApp(waPayload);
            debugLog("✅ [CapacitorShare] WhatsApp direct share with caption", {
              hasPhone: Boolean(phone),
            });
            return { ok: true, dismissed: false };
          } catch (waErr) {
            if (isCanceled(waErr)) {
              debugLog("ℹ️ [CapacitorShare] WhatsApp share cancelled");
              return { ok: true, dismissed: true };
            }
            console.warn(
              "⚠️ [CapacitorShare] WhatsApp direct share failed, trying chooser:",
              waErr?.message || waErr,
            );
            // A BCM phone share must stay on that contact. The generic chooser
            // opens WhatsApp's "Send to" picker instead of the member chat.
            if (String(phoneNumber || "").trim()) {
              return { ok: false, error: waErr };
            }
          }
        }
        if (typeof WhatsAppShare.shareImage === "function" && !String(phoneNumber || "").trim()) {
          try {
            await WhatsAppShare.shareImage({
              base64Data: dataUrl,
              fileName,
              title,
              text: "",
              mimeType,
            });
            debugLog("✅ [CapacitorShare] Android chooser share launched");
            return { ok: true, dismissed: false };
          } catch (chooserErr) {
            if (isCanceled(chooserErr)) {
              debugLog("ℹ️ [CapacitorShare] Android chooser cancelled");
              return { ok: true, dismissed: true };
            }
            console.warn(
              "⚠️ [CapacitorShare] Android chooser failed, falling back to Share.share:",
              chooserErr?.message || chooserErr,
            );
          }
        }
      }
      if (String(phoneNumber || "").trim()) {
        return {
          ok: false,
          error: new Error("WhatsApp targeted share unavailable"),
        };
      }
    }

    let writtenPath = null;
    try {
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      const writeResult = await Filesystem.writeFile({
        path: fileName,
        data: base64,
        directory: Directory.Cache,
      });
      writtenPath = fileName;
      debugLog("📤 [CapacitorShare] file written:", writeResult.uri);

      // Android chooser fallback: image only + clipboard (avoids duplicate photo).
      const shareText = isAndroidNative()
        ? await prepareAndroidImageShareCaption(text)
        : text;

      await Share.share({
        title,
        text: shareText,
        files: [writeResult.uri],
        dialogTitle: title,
      });

      debugLog("✅ [CapacitorShare] Share.share resolved");
      return { ok: true, dismissed: false };
    } catch (err) {
      if (isCanceled(err)) {
        debugLog("ℹ️ [CapacitorShare] user cancelled share sheet");
        return { ok: true, dismissed: true };
      }
      console.error("❌ [CapacitorShare] native share failed:", err);
      return { ok: false, error: err };
    } finally {
      if (writtenPath) {
        setTimeout(() => {
          Filesystem.deleteFile({
            path: writtenPath,
            directory: Directory.Cache,
          }).catch(() => {});
        }, 120000);
      }
    }
  }

  // ── WEB (navigator.share with file, else download + WhatsApp fallback) ──
  // Manual Log / classify: attach the photo (same caption style as native WA).
  // Do not gate on canShare({ files }) — mobile Chrome often returns false
  // even when file share works, which used to drop the image and send text only.
  // Share the file FIRST (gesture-sensitive); clipboard caption is best-effort.
  const webShareDownloadFallback = async (blob, caption) => {
    if (caption) void copyWebShareCaptionBackup(caption);
    await downloadImage(blob, fileName);
    openWhatsAppFallback();
    return { ok: true, dismissed: false };
  };

  try {
    const file = dataUrlToShareFile(dataUrl, fileName);
    if (!file) {
      return { ok: false, error: new Error("could not build share file") };
    }
    const caption = String(text || "").trim();

    if (!navigator.share) {
      return await webShareDownloadFallback(file, caption);
    }

    try {
      await navigator.share(
        caption
          ? { title, text: caption, files: [file] }
          : { title, files: [file] },
      );
      if (caption) void copyWebShareCaptionBackup(caption);
      return { ok: true, dismissed: false };
    } catch (mixErr) {
      if (isCanceled(mixErr)) {
        return { ok: true, dismissed: true };
      }
      if (mixErr?.name === "NotAllowedError" || mixErr?.name === "TypeError" || mixErr?.name === "DataError") {
        // files+text can be rejected by iOS/Android web browsers even inside gesture;
        // try files-only once when caption was attached, otherwise fall back to download.
        if (caption) {
          try {
            debugLog(
              "⚠️ [CapacitorShare] web files+text failed, retrying files only:",
              mixErr?.name || mixErr?.message,
            );
            await navigator.share({ title, files: [file] });
            void copyWebShareCaptionBackup(caption);
            return { ok: true, dismissed: false };
          } catch (filesOnlyErr) {
            if (isCanceled(filesOnlyErr)) {
              return { ok: true, dismissed: true };
            }
            if (filesOnlyErr?.name === "NotAllowedError" || filesOnlyErr?.name === "TypeError" || filesOnlyErr?.name === "DataError") {
              debugLog("⚠️ [CapacitorShare] web files-only blocked — falling back to download + WhatsApp");
              return await webShareDownloadFallback(file, caption);
            }
            throw filesOnlyErr;
          }
        }
        debugLog("⚠️ [CapacitorShare] web share blocked — falling back to download + WhatsApp");
        return await webShareDownloadFallback(file, caption);
      }
      throw mixErr;
    }
  } catch (err) {
    if (isCanceled(err)) {
      return { ok: true, dismissed: true };
    }
    console.error("❌ [CapacitorShare] web share failed:", err);
    return { ok: false, error: err };
  }
};

/**
 * Share a previously pre-captured data URL via the fastest available channel.
 * On Android this hits the custom WhatsAppShare plugin directly — no
 * html2canvas, no toBlob, no FileReader. Tap → share sheet is typically
 * 200–400 ms instead of several seconds.
 *
 * Returns true on success, false if the caller should fall back to a live
 * captureAndShare on the original element.
 */
export const shareCachedDataUrl = async (dataUrl, options = {}) => {
  const {
    title = "Wellness Valley",
    text = "",
    fileName = "wellness-valley.jpg",
    onWebGestureExpired = null,
  } = options;

  const dataUrlCheck = validateShareDataUrl(dataUrl);
  if (!dataUrlCheck.ok) {
    debugLog(`❌ Blocked invalid cached data URL from sharing (${dataUrlCheck.reason})`);
    return false;
  }

  const mimeType = dataUrlCheck.mimeType || "image/jpeg";
  const finalFileName = fileName.replace(/\.png$/i, ".jpg");
  const caption = resolveWhatsAppCaption(text);

  // Android fast path — custom plugin accepts base64 directly.
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
    try {
      const { WhatsAppShare } = Capacitor.Plugins;
      if (!WhatsAppShare) return false;

      const start = performance.now();
      await copyAndroidShareCaptionBackup(caption);

      // Try package-targeted direct WhatsApp share first (attach caption directly).
      if (typeof WhatsAppShare.shareToWhatsApp === "function") {
        try {
          await WhatsAppShare.shareToWhatsApp({
            base64Data: dataUrl,
            fileName: finalFileName,
            text: caption,
            mimeType,
          });
          debugLog(`⚡ Direct WhatsApp share dispatched in ${Math.round(performance.now() - start)} ms`);
          return true;
        } catch (waErr) {
          const isCanceled =
            waErr?.message?.toLowerCase().includes("cancel") ||
            waErr?.message?.toLowerCase().includes("cancelled");
          if (isCanceled) {
            debugLog("ℹ️ User cancelled WhatsApp direct share");
            return true;
          }
          console.warn("⚠️ Direct WhatsApp share failed, falling back to shareImage:", waErr);
        }
      }

      const chooserText = await prepareAndroidImageShareCaption(caption);
      await WhatsAppShare.shareImage({
        base64Data: dataUrl,
        fileName: finalFileName,
        title,
        text: chooserText || '',
        mimeType,
      });
      debugLog(
        `⚡ Cached share dispatched in ${Math.round(performance.now() - start)} ms`,
      );
      return true;
    } catch (err) {
      const isCanceled =
        err?.message?.toLowerCase().includes("cancel") ||
        err?.message?.toLowerCase().includes("cancelled");
      if (isCanceled) {
        debugLog("ℹ️ User cancelled cached share");
        return true; // treat as handled
      }
      console.warn("⚠️ Cached share failed, will fall back:", err);
      return false;
    }
  }

  // Web fast path — synchronous File creation keeps user gesture active for navigator.share
  const isNative = Capacitor.isNativePlatform();
  if (!isNative && typeof navigator !== "undefined" && navigator.share) {
    try {
      const file = dataUrlToShareFile(dataUrl, finalFileName, mimeType);
      if (file) {
        try {
          await navigator.share(
            caption
              ? { title, text: caption, files: [file] }
              : { title, files: [file] },
          );
          if (caption) void copyWebShareCaptionBackup(caption);
          debugLog("✅ Cached Web Share API dispatched inside user gesture");
          return true;
        } catch (mixErr) {
          if (mixErr?.name === "AbortError" || mixErr?.message?.toLowerCase().includes("cancel")) {
            return true;
          }
          await navigator.share({ title, files: [file] });
          if (caption) void copyWebShareCaptionBackup(caption);
          debugLog("✅ Cached Web Share API (files-only fallback) dispatched");
          return true;
        }
      }
    } catch (webErr) {
      const isCanceled =
        webErr?.name === "AbortError" ||
        webErr?.message?.toLowerCase().includes("cancel");
      if (isCanceled) {
        debugLog("ℹ️ User cancelled web share");
        return true;
      }
      if (
        webErr?.name === "NotAllowedError"
        && typeof onWebGestureExpired === "function"
      ) {
        debugLog("⚠️ Web share user gesture expired — delegating to ready prompt");
        onWebGestureExpired();
        return true;
      }
      console.warn("⚠️ Cached web share failed, falling back to blob pipeline:", webErr);
    }
  }

  // iOS / web fallback — convert dataURL to blob and reuse existing pipeline.
  try {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const blobCheck = validateShareBlob(blob);
    if (!blobCheck.ok) {
      debugLog(`❌ Blocked invalid cached blob (${blobCheck.reason})`);
      return false;
    }
    if (isNative) {
      await shareNative(blob, {
        title,
        text,
        fileName: finalFileName,
        shareAsDocument: true,
        mimeType,
      });
    } else {
      await shareWithRetryAndFallback(blob, {
        title,
        text,
        fileName: finalFileName,
        shareAsDocument: true,
      });
    }
    return true;
  } catch (err) {
    console.warn("⚠️ Cached share dataURL→blob path failed:", err);
    return false;
  }
};

/**
 * Share an actual image directly (original quality, no screenshot)
 * @param {string} imageUrl - The image URL (data URL or blob URL)
 * @param {Object} options - Share options
 * @param {string} options.title - Share title
 * @param {string} options.text - Share message text
 * @param {string} options.fileName - Name of the file to save/share
 * @param {boolean} options.shareAsDocument - If true, share as document (prevents WhatsApp compression)
 */
export const shareImageDirectly = async (imageUrl, options = {}) => {
  const {
    title = "My Meal Analysis",
    text = "",
    fileName = "wellness-valley-meal.png",
    shareAsDocument = true, // Share as document to prevent WhatsApp compression
  } = options;

  try {
    debugLog("📸 Starting direct image share...");
    const isNative = isNativePlatform();
    debugLog(
      "📱 Platform check - Native:",
      isNative,
      "| Capacitor.platform:",
      Capacitor.getPlatform(),
    );

    if (!imageUrl || typeof imageUrl !== "string") {
      throw new Error("Invalid image source");
    }
    if (imageUrl.startsWith("data:")) {
      const urlCheck = validateShareDataUrl(imageUrl);
      if (!urlCheck.ok) {
        throw new Error(`Invalid share data URL (${urlCheck.reason})`);
      }
    }

    // Convert image URL to blob
    let blob;
    if (imageUrl.startsWith("data:")) {
      // Data URL - convert to blob
      const response = await fetch(imageUrl);
      blob = await response.blob();
    } else if (imageUrl.startsWith("http")) {
      // Remote URL - fetch and convert
      const response = await fetch(imageUrl, { mode: "cors" });
      blob = await response.blob();
    } else {
      // Blob URL - convert to blob
      const response = await fetch(imageUrl);
      blob = await response.blob();
    }

    const blobCheck = validateShareBlob(blob);
    if (!blobCheck.ok) {
      throw new Error(`Invalid share image blob (${blobCheck.reason})`);
    }

    debugLog("✅ Image blob created:", blob.size, "bytes", blob.type);

    if (isNative) {
      // Native mobile sharing (Capacitor)
      debugLog("📱 Using native share (Android/iOS app)");
      await shareNativeImage(blob, { title, text, fileName, shareAsDocument });
    } else {
      // Web browser - try share with fallback to download
      debugLog("💻 Web browser detected, attempting share with fallback...");
      await shareWithRetryAndFallback(blob, { title, text, fileName, shareAsDocument });
    }

    debugLog("✅ Direct image share completed successfully");
  } catch (error) {
    console.error("❌ Direct image share failed:", error);
    throw new Error("Failed to share image. Please try again.");
  }
};

/**
 * Native share for direct images (same as shareNative but for clarity)
 */
const shareNativeImage = async (
  blob,
  { title, text, fileName, shareAsDocument },
) => {
  return shareNative(blob, { title, text, fileName, shareAsDocument });
};

/**
 * Captures an HTML element as an image and shares it using native share functionality
 * @param {HTMLElement} element - The DOM element to capture
 * @param {Object} options - Share options
 * @param {string} options.title - Share title
 * @param {string} options.text - Share message text
 * @param {string} options.fileName - Name of the file to save/share
 * @param {boolean} options.shareAsDocument - If true, share as document (prevents WhatsApp compression)
 */
export const captureAndShare = async (element, options = {}) => {
  const {
    title = "My Meal Analysis",
    text = "",
    fileName = "wellness-valley-meal.png",
    shareAsDocument = true, // Share as document to prevent WhatsApp compression
  } = options;

  try {
    debugLog("📸 Starting capture and share process...");
    const isNative = isNativePlatform();
    debugLog(
      "📱 Platform check - Native:",
      isNative,
      "| Capacitor.platform:",
      Capacitor.getPlatform(),
    );

    // Log element dimensions
    debugLog("📏 Element dimensions:", {
      scrollWidth: element.scrollWidth,
      scrollHeight: element.scrollHeight,
      offsetWidth: element.offsetWidth,
      offsetHeight: element.offsetHeight,
      clientHeight: element.clientHeight,
    });

    const captureStart = performance.now();
    const finalCanvas = await renderElementToShareCanvas(element, options, { forPrecapture: false });
    if (!finalCanvas) {
      throw new Error("Blank or invalid canvas captured");
    }
    debugLog(`⏱️ html2canvas took ${Math.round(performance.now() - captureStart)} ms`);

    debugLog(
      "✅ Canvas created successfully with dimensions:",
      finalCanvas.width,
      "x",
      finalCanvas.height,
    );

    // FAST PATH (Android native): skip toBlob + FileReader round-trip.
    if (isNative && Capacitor.getPlatform() === "android") {
      const dataUrlMime = "image/jpeg";
      const dataUrlQuality = typeof options.quality === "number"
        ? options.quality
        : (options.targetWidth ? 0.95 : 0.85);
      const fastFileName = fileName.replace(/\.png$/i, ".jpg");
      const caption = resolveWhatsAppCaption(text);

      const dataUrlStart = performance.now();
      const dataUrl = finalCanvas.toDataURL(dataUrlMime, dataUrlQuality);
      const encodedCheck = validateShareDataUrl(dataUrl);
      if (!encodedCheck.ok) {
        throw new Error(`Generated image encoding is invalid (${encodedCheck.reason})`);
      }
      debugLog(
        `⏱️ canvas.toDataURL took ${Math.round(performance.now() - dataUrlStart)} ms (${Math.round(dataUrl.length / 1024)} KB string, ~${Math.round((dataUrl.length * 0.75) / 1024)} KB binary)`,
      );

      try {
        const { WhatsAppShare } = Capacitor.Plugins;
        if (!WhatsAppShare) {
          throw new Error("WhatsAppShare plugin not available");
        }

        const pluginStart = performance.now();
        await copyAndroidShareCaptionBackup(caption);
        // Try direct WhatsApp share first if available
        if (typeof WhatsAppShare.shareToWhatsApp === "function") {
          try {
            const directDispatch = await safeDispatchShare({
              payload: dataUrl,
              validatePayload: (payload) => validateShareDataUrl(payload),
              shareFn: (validDataUrl) =>
                WhatsAppShare.shareToWhatsApp({
                  base64Data: validDataUrl,
                  fileName: fastFileName,
                  text: caption,
                  mimeType: dataUrlMime,
                }),
            });
            if (!directDispatch.ok) {
              throw new Error(`Share blocked (${directDispatch.reason})`);
            }
            debugLog(
              `✅ Direct WhatsApp share launched in ${Math.round(performance.now() - pluginStart)} ms (fast path)`,
            );
            return;
          } catch (waErr) {
            const isCanceled =
              waErr?.message?.toLowerCase().includes("cancel") ||
              waErr?.message?.toLowerCase().includes("cancelled");
            if (isCanceled) {
              debugLog("ℹ️ User cancelled WhatsApp direct share");
              return;
            }
            console.warn("⚠️ Direct WhatsApp share failed, falling back to shareImage:", waErr);
          }
        }

        const chooserText = await prepareAndroidImageShareCaption(caption);
        const chooserDispatch = await safeDispatchShare({
          payload: dataUrl,
          validatePayload: (payload) => validateShareDataUrl(payload),
          shareFn: (validDataUrl) =>
            WhatsAppShare.shareImage({
              base64Data: validDataUrl,
              fileName: fastFileName,
              title,
              text: chooserText || '',
              mimeType: dataUrlMime,
            }),
        });
        if (!chooserDispatch.ok) {
          throw new Error(`Chooser share blocked (${chooserDispatch.reason})`);
        }
        debugLog(
          `✅ Native share intent launched in ${Math.round(performance.now() - pluginStart)} ms (fast path)`,
          chooserDispatch.result,
        );
        return;
      } catch (pluginError) {
        const isCanceled =
          pluginError?.message?.toLowerCase().includes("cancel") ||
          pluginError?.message?.toLowerCase().includes("cancelled");
        if (isCanceled) {
          debugLog("ℹ️ User cancelled share (fast path)");
          return;
        }
        console.warn(
          "⚠️ Fast path failed, falling back to standard toBlob path:",
          pluginError,
        );
        // Fall through to standard path below.
      }
    }

    // Step 2: Convert canvas to blob
    const webMimeType = "image/jpeg";
    const webQuality = typeof options.quality === "number"
      ? options.quality
      : (options.targetWidth ? 0.95 : 0.85);
    const nativeMimeType = "image/jpeg";
    const nativeQuality = typeof options.quality === "number"
      ? options.quality
      : (options.targetWidth ? 0.95 : 0.85);
    const mimeType = isNative ? nativeMimeType : webMimeType;
    const quality = isNative ? nativeQuality : webQuality;
    const nativeFileName = fileName.replace(/\.png$/i, ".jpg");
    const webFileName = fileName.replace(/\.png$/i, ".jpg");
    const finalFileName = isNative ? nativeFileName : webFileName;

    const blob = await new Promise((resolve, reject) => {
      finalCanvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error("Failed to create blob from canvas"));
        },
        mimeType,
        quality,
      );
    });

    const blobCheck = validateShareBlob(blob);
    if (!blobCheck.ok) {
      throw new Error(`Invalid share image blob (${blobCheck.reason})`);
    }

    const fileSizeKB = Math.round(blob.size / 1024);
    debugLog(
      `✅ Blob created (${isNative ? "JPEG native-optimised" : "JPEG web-optimised"}):`,
      blob.size,
      "bytes (",
      fileSizeKB,
      "KB)",
    );
    debugLog("   Resolution:", finalCanvas.width, "x", finalCanvas.height, "pixels");

    // Step 3: Share based on platform (native or web browser)
    if (isNative) {
      // Native mobile sharing (Capacitor)
      debugLog("📱 Using native share (Android/iOS app)");
      await shareNative(blob, { title, text, fileName: finalFileName, shareAsDocument, mimeType });
    } else {
      // Web browser - try Web Share API with fallback to download
      debugLog("💻 Web browser detected, attempting share with fallback...");
      await shareWithRetryAndFallback(blob, { title, text, fileName: finalFileName, shareAsDocument });
    }

    debugLog("✅ Share completed successfully");
  } catch (error) {
    console.error("❌ Share failed:", error);

    // Show user-friendly error message
    if (error.message && error.message.includes("Share canceled")) {
      debugLog("ℹ️ User canceled share");
    } else {
      throw new Error("Failed to share image. Please try again.");
    }
  }
};

/**
 * Native mobile share using Capacitor Share plugin
 * Enhanced with better Android support and error handling
 * Supports sharing as document to prevent WhatsApp compression
 */
const shareNative = async (
  blob,
  { title, text, fileName, shareAsDocument = true, mimeType = "image/jpeg" },
) => {
  try {
    const blobCheck = validateShareBlob(blob);
    if (!blobCheck.ok) {
      throw new Error(`Invalid share image blob (${blobCheck.reason})`);
    }

    // Convert blob to base64
    const b64Start = performance.now();
    const base64Data = await blobToBase64(blob);
    const dataUrlCheck = validateShareDataUrl(base64Data);
    if (!dataUrlCheck.ok) {
      throw new Error(`Invalid share base64 payload (${dataUrlCheck.reason})`);
    }
    debugLog(
      `📝 Base64 ready in ${Math.round(performance.now() - b64Start)} ms (${Math.round(base64Data.length / 1024)} KB string)`,
    );

    // For Android, use custom WhatsAppSharePlugin for better quality
    if (Capacitor.getPlatform() === "android") {
      debugLog(
        "📱 Android detected - using custom WhatsAppSharePlugin for high-quality sharing",
      );

      try {
        // Use custom Android plugin that prevents compression
        const { WhatsAppShare } = Capacitor.Plugins;

        if (!WhatsAppShare) {
          throw new Error("WhatsAppShare plugin not available");
        }

        const caption = resolveWhatsAppCaption(text);
        const pluginStart = performance.now();
        await copyAndroidShareCaptionBackup(caption);

        if (typeof WhatsAppShare.shareToWhatsApp === "function") {
          try {
            await WhatsAppShare.shareToWhatsApp({
              base64Data,
              fileName,
              text: caption,
              mimeType,
            });
            debugLog(`✅ Direct WhatsApp share intent launched in ${Math.round(performance.now() - pluginStart)} ms`);
            return;
          } catch (waErr) {
            const waCanceled =
              waErr?.message?.toLowerCase().includes("cancel") ||
              waErr?.message?.toLowerCase().includes("cancelled");
            if (waCanceled) {
              debugLog("ℹ️ User cancelled share");
              return;
            }
          }
        }

        const shareText = await prepareAndroidImageShareCaption(caption);
        const result = await WhatsAppShare.shareImage({
          base64Data: base64Data,
          fileName: fileName,
          title: title,
          text: shareText || '',
          mimeType: mimeType,
        });
        debugLog(
          `✅ Native share intent launched in ${Math.round(performance.now() - pluginStart)} ms`,
          result,
        );
        return;
      } catch (pluginError) {
        console.error("❌ Custom plugin share failed:", pluginError);

        // Check if user canceled
        const isCanceled =
          pluginError?.message?.toLowerCase().includes("cancel") ||
          pluginError?.message?.toLowerCase().includes("cancelled");

        if (isCanceled) {
          debugLog("ℹ️ User cancelled share");
          return;
        }

        // Fall back to standard Capacitor share method
        debugLog("⚠️ Falling back to standard Capacitor share...");
        // Continue to fallback method below
      }
    }

    // iOS or Android fallback - use standard Capacitor share
    // For Android, use external storage for better sharing compatibility
    const platform = Capacitor.getPlatform();
    if (platform === "android" || platform === "ios") {
      debugLog("📱 Using standard Capacitor share method");

      try {
        const timestamp = Date.now();
        const ext = mimeType === "image/png" ? "png" : "jpg";
        const uniqueFileName = `wellness-valley-${timestamp}.${ext}`;
        const base64String = base64Data.split(",")[1];

        // Write to Cache directory (always exists, no permission issues)
        debugLog("💾 Writing file to cache storage...");
        debugLog(
          "📄 Document mode:",
          shareAsDocument ? "ENABLED (prevents compression)" : "DISABLED",
        );
        const writeResult = await Filesystem.writeFile({
          path: uniqueFileName,
          data: base64String,
          directory: Directory.Cache,
        });

        debugLog("✅ File written:", writeResult.uri);

        // Get the content URI
        let fileUri = writeResult.uri;

        // Log the URI for debugging
        debugLog("🔍 Original URI from writeFile:", fileUri);
        debugLog(
          "🔍 URI starts with content://:",
          fileUri.startsWith("content://"),
        );
        debugLog(
          "🔍 URI starts with file://:",
          fileUri.startsWith("file://"),
        );

        // Android WhatsApp duplicates the image when files + EXTRA_TEXT are both set.
        // iOS can keep caption text with the file.
        const shareText = isAndroidNative()
          ? await prepareAndroidImageShareCaption(text)
          : (shareAsDocument ? text : undefined);
        const shareOptions = {
          title: title,
          text: shareText,
          files: [fileUri],
          dialogTitle: "Share via",
        };

        debugLog(
          "💡 Share mode:",
          shareAsDocument ? "Document (full quality)" : "Image (may compress)",
        );

        debugLog("📤 Share options:", JSON.stringify(shareOptions, null, 2));

        // Check if Share API is available
        const canShare = await Share.canShare().catch(() => ({ value: false }));
        debugLog("📊 Can share:", canShare);

        if (!canShare.value) {
          throw new Error("Share API not available on this device");
        }

        // Perform the share
        debugLog(
          "🚀 Calling Share.share() with options:",
          JSON.stringify(shareOptions, null, 2),
        );
        const shareResult = await Share.share(shareOptions);

        debugLog("✅ Share completed:", shareResult);

        // Log activity type if available (iOS specific)
        if (shareResult && shareResult.activityType) {
          debugLog("📱 Shared via:", shareResult.activityType);
        }

        // Clean up the file from Cache after 2 minutes
        setTimeout(async () => {
          try {
            await Filesystem.deleteFile({
              path: uniqueFileName,
              directory: Directory.Cache,
            });
            debugLog("✅ Temporary file cleaned up from Cache");
          } catch (cleanupError) {
            console.warn("⚠️ Failed to clean up temporary file:", cleanupError);
          }
        }, 120000);
      } catch (shareError) {
        console.error("❌ Share error:", shareError);
        console.error("❌ Share error details:", JSON.stringify(shareError));

        // Check if user canceled the share
        const isCanceled =
          shareError?.message?.toLowerCase().includes("cancel") ||
          shareError?.message?.toLowerCase().includes("cancelled") ||
          shareError?.code === "0" ||
          shareError === "Share canceled";

        if (isCanceled) {
          debugLog("ℹ️ User cancelled share");
          // Don't throw error for user cancellation
          return;
        }

        // Show error for actual failures
        const errorMessage = shareError?.message || "Unknown error";
        alert(
          `Unable to share the image.\n\n` +
            `Error: ${errorMessage}\n\n` +
            `Please ensure:\n` +
            `1. You have sharing apps installed (Messages, WhatsApp, etc.)\n` +
            `2. Grant necessary permissions if prompted\n` +
            `3. Your device has enough storage space`,
        );

        throw shareError;
      }
    }
  } catch (error) {
    console.error("❌ Native share failed:", error);

    // Only alert if we haven't already shown an error
    if (!error?.message?.includes("cancelled")) {
      alert(
        "Failed to share image. Please try again or check your app permissions.",
      );
    }

    throw error;
  }
};

const openWhatsAppFallback = () => {
  try {
    const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
      typeof navigator !== "undefined" ? navigator.userAgent : "",
    );
    window.open(isMobile ? "whatsapp://send" : "https://web.whatsapp.com", "_blank");
  } catch {
    /* ignore blocked popup */
  }
};

/**
 * Download image as a file
 * @param {Blob} blob - Image blob to download
 * @param {string} fileName - Name for the downloaded file
 */
const downloadImage = async (blob, fileName) => {
  debugLog("💾 Downloading image...");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  debugLog("✅ Image downloaded successfully");
  
  // Show helpful message
  alert(
    "Image downloaded successfully! You can now share it from your downloads folder.",
  );
};

/**
 * Try Web Share API with retry and fallback to download
 * Handles edge cases like Windows share dialog errors
 * 
 * FIX NOTES (Web Mobile Browser):
 * 1. Removed canShare() gate — it returns false on many mobile browsers even when
 *    file sharing IS supported, causing silent fallback to download.
 * 2. Removed text+files combination — mixing files+text causes NotAllowedError on
 *    iOS Safari and some Android browsers.
 * 3. navigator.share() is called as early as possible to stay within the user
 *    gesture context window. The blob is passed in pre-built to avoid async delays.
 * 4. WhatsApp on mobile web restricts file sharing via Web Share API — when this
 *    happens we fall back to download with a clear instruction to the user.
 * 
 * @param {Blob} blob - Image blob to share (pre-built before user gesture)
 * @param {Object} options - Share options
 */
const shareWithRetryAndFallback = async (blob, options) => {
  const { title, text = "", fileName } = options;
  const caption = resolveWhatsAppCaption(text);

  const blobCheck = validateShareBlob(blob);
  if (!blobCheck.ok) {
    throw new Error(`Cannot share invalid image (${blobCheck.reason})`);
  }

  // Check if Web Share API exists at all
  if (!navigator.share) {
    debugLog("❌ Web Share API not supported in this browser, falling back to download and WhatsApp");
    await downloadImage(blob, fileName);
    if (caption) void copyWebShareCaptionBackup(caption);
    openWhatsAppFallback();
    return;
  }

  try {
    const file = new File([blob], fileName, { type: blob.type });
    debugLog(`📄 File prepared: ${fileName} | type: ${blob.type} | size: ${Math.round(blob.size / 1024)} KB`);

    try {
      await navigator.share(
        caption
          ? { files: [file], title, text: caption }
          : { files: [file], title },
      );
      if (caption) void copyWebShareCaptionBackup(caption);
      debugLog("✅ Web Share API: share completed with caption!");
      return;
    } catch (mixErr) {
      if (mixErr?.name === "AbortError" || mixErr?.message?.toLowerCase().includes("cancel")) {
        throw mixErr;
      }
      debugLog("⚠️ Web Share API files+text failed, retrying files only:", mixErr?.name);
      await navigator.share({ files: [file], title });
      if (caption) void copyWebShareCaptionBackup(caption);
      debugLog("✅ Web Share API: files-only fallback completed!");
      return;
    }

  } catch (error) {
    console.warn("⚠️ Web Share API failed:", error.name, "-", error.message);

    // User deliberately cancelled — no fallback, no alert
    if (error.name === "AbortError" ||
        error.message?.toLowerCase().includes("cancel")) {
      debugLog("ℹ️ User cancelled share");
      return;
    }

    // NotAllowedError = gesture chain broken OR browser blocked.
    // With JPEG + scale:2, file is ~300-700 KB so size is NOT the issue here.
    if (error.name === "NotAllowedError") {
      debugLog("⚠️ NotAllowedError — gesture context may have expired. Falling back to download and WhatsApp.");
      await downloadImage(blob, fileName);
      openWhatsAppFallback();
      return;
    }

    // File sharing not supported by this browser build — fall back to download
    if (error.name === "TypeError" || error.name === "DataError") {
      debugLog("⚠️ Browser does not support file sharing via Web Share API. Downloading instead.");
      await downloadImage(blob, fileName);
      return;
    }

    // Any other unexpected error — still fall back gracefully
    console.error("❌ Unexpected share error, falling back to download:", error);
    try {
      await downloadImage(blob, fileName);
    } catch (downloadError) {
      console.error("❌ Download also failed:", downloadError);
      alert("Unable to share or download. Please try again or check your browser settings.");
      throw downloadError;
    }
  }
};

/**
 * Convert blob to base64 string
 */
const blobToBase64 = (blob) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};

/**
 * Share directly to WhatsApp (if app is installed)
 * Note: This requires the WhatsApp app to be installed on the device
 */
export const shareToWhatsApp = async (element, message = "") => {
  try {
    const finalCanvas = await renderElementToShareCanvas(element, {}, { forPrecapture: false });
    if (!finalCanvas) {
      throw new Error("Blank or invalid canvas captured");
    }

    const blob = await new Promise((resolve, reject) => {
      finalCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Failed to create image blob"))),
        "image/jpeg",
        0.92,
      );
    });

    const blobCheck = validateShareBlob(blob);
    if (!blobCheck.ok) {
      throw new Error(`Invalid share image blob (${blobCheck.reason})`);
    }

    const base64Data = await blobToBase64(blob);
    const dataUrlCheck = validateShareDataUrl(base64Data);
    if (!dataUrlCheck.ok) {
      throw new Error(`Invalid encoded image (${dataUrlCheck.reason})`);
    }
    const base64String = base64Data.split(",")[1];

    const caption = resolveWhatsAppCaption(message);
    if (isAndroidNative() && Capacitor.Plugins?.WhatsAppShare?.shareToWhatsApp) {
      await Capacitor.Plugins.WhatsAppShare.shareToWhatsApp({
        base64Data,
        fileName: `wellness-valley-${Date.now()}.jpg`,
        text: caption,
        mimeType: "image/jpeg",
      });
      return;
    }

    // Save to filesystem
    const fileName = `wellness-valley-${Date.now()}.jpg`;
    const savedFile = await Filesystem.writeFile({
      path: fileName,
      data: base64String,
      directory: Directory.Cache,
    });

    // On Android, we can use Share with specific app
    const shareResult = await Share.share({
      title: "Share to WhatsApp",
      text: caption,
      files: [savedFile.uri],
      dialogTitle: "Share to WhatsApp",
    });

    debugLog("✅ Shared to WhatsApp:", shareResult);

    // Clean up
    setTimeout(async () => {
      try {
        await Filesystem.deleteFile({
          path: fileName,
          directory: Directory.Cache,
        });
      } catch (error) {
        console.warn("⚠️ Failed to clean up temporary file:", error);
      }
    }, 5000);
  } catch (error) {
    console.error("❌ WhatsApp share failed:", error);
    throw new Error(
      "Failed to share to WhatsApp. Make sure WhatsApp is installed.",
    );
  }
};

/**
 * Share a food-analysis image together with a clickable link.
 *
 * On native (iOS / Android):
 *   - Writes the base64 image to the device cache.
 *   - Calls Share.share({ files: [fileUri], text: caption\nurl }) so every
 *     messaging app (WhatsApp, Telegram, iMessage…) shows the photo AND a
 *     tappable URL in a single share-sheet action.
 *
 * On web:
 *   - Falls back to Share.share({ url, text }) — no file, just the link.
 *
 * @param {string|null} dataUrl  – base64 data URL ("data:image/jpeg;base64,…")
 * @param {string}      shareUrl – the public viewer URL to include in the text
 * @param {Object}      [options]
 * @param {string}      [options.title]
 * @param {string}      [options.text]
 * @param {string}      [options.fileName]
 */
export const shareImageWithLink = async (dataUrl, shareUrl, options = {}) => {
  const {
    title = "My Meal Analysis",
    text = "Check out my nutrition analysis! \uD83C\uDF7D\uFE0F",
    fileName = `wellness-valley-meal-${Date.now()}.jpg`,
  } = options;

  if (!Capacitor.isNativePlatform()) {
    // Web fallback — pass url separately so the OS/app makes it a tappable link.
    // Do NOT embed the URL in text as well or it appears twice in the message.
    const canShare = await Share.canShare().catch(() => ({ value: false }));
    if (canShare.value) {
      await Share.share({
        title,
        text,
        url: shareUrl,
        dialogTitle: "Share Meal Analysis",
      });
    }
    return;
  }

  // Native: write the image to cache then share file + URL in the text field.
  // (The `url` field is ignored by most native share targets when `files` is
  // present, so we embed the link in `text` instead.)
  const textWithLink = shareUrl ? `${text}\n${shareUrl}` : text;
  try {
    if (dataUrl) {
      const dataUrlCheck = validateShareDataUrl(dataUrl);
      if (!dataUrlCheck.ok) {
        throw new Error(`Invalid share image data URL (${dataUrlCheck.reason})`);
      }
      const base64String = dataUrl.split(",")[1];
      const writeResult = await Filesystem.writeFile({
        path: fileName,
        data: base64String,
        directory: Directory.Cache,
      });
      const shareText = isAndroidNative()
        ? await prepareAndroidImageShareCaption(textWithLink)
        : textWithLink;
      await Share.share({
        title,
        text: shareText,
        files: [writeResult.uri],
        dialogTitle: "Share Meal Analysis",
      });
    } else {
      // No image available — share URL only
      await Share.share({
        title,
        text: textWithLink,
        dialogTitle: "Share Meal Analysis",
      });
    }
  } catch (err) {
    const cancelled = err?.message?.toLowerCase().includes("cancel");
    if (!cancelled) throw err;
  }
};
