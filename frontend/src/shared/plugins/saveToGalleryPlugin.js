/**
 * saveToGalleryPlugin.js — Capacitor bridge to save images into the device gallery.
 * Android: MediaStore → Pictures/WellnessValley
 * Web: browser download fallback
 */
import { registerPlugin, Capacitor } from '@capacitor/core';

const SaveToGalleryNative = registerPlugin('SaveToGallery');

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image data'));
    reader.readAsDataURL(blob);
  });
}

function downloadBlobWeb(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function sanitizeDownloadFileName(fileName) {
  return String(fileName || 'download')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .trim() || 'download';
}

function isCanceledError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return msg.includes('cancel') || msg.includes('dismiss') || msg.includes('abort');
}

/**
 * Save/download any document or media Blob on Web, Android APK, or iOS.
 * - Web: triggers `<a download>` with a safe revoke delay.
 * - Android native: writes to `Downloads/WellnessValley` via `SaveToGallery.saveFile`,
 *   falling back to Capacitor `Filesystem` cache + native `Share.share` if unavailable
 *   (so older APK builds still open/save files cleanly).
 * - iOS native: writes to cache and opens the native Share / Save to Files sheet.
 */
export async function saveDownloadedBlobToDevice(blob, fileName = 'download', mimeType = '') {
  if (!blob) throw new Error('File data is required');
  const safeName = sanitizeDownloadFileName(fileName);
  const resolvedMime = String(mimeType || blob.type || 'application/octet-stream').trim();

  if (!Capacitor.isNativePlatform()) {
    downloadBlobWeb(blob, safeName);
    return { success: true, mode: 'web', location: safeName };
  }

  const dataUrl = await blobToBase64(blob);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;

  if (Capacitor.getPlatform() === 'android' && blob.size <= 18 * 1024 * 1024) {
    try {
      const saved = await SaveToGalleryNative.saveFile({
        base64,
        fileName: safeName,
        mimeType: resolvedMime,
      });
      return {
        success: true,
        mode: 'downloads',
        uri: saved?.uri,
        location: `Downloads/WellnessValley/${safeName}`,
      };
    } catch {
      // Fallback below handles older APKs without SaveToGallery.saveFile compiled yet.
    }
  }

  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);

  const cachePath = `dl-${Date.now()}-${safeName}`;
  const written = await Filesystem.writeFile({
    path: cachePath,
    data: base64,
    directory: Directory.Cache,
  });

  try {
    await Share.share({
      title: safeName,
      files: [written.uri],
      dialogTitle: `Save or open ${safeName}`,
    });
    return { success: true, mode: 'share', uri: written.uri, location: safeName };
  } catch (err) {
    if (isCanceledError(err)) {
      return { success: true, mode: 'cancelled', location: safeName };
    }
    throw err;
  } finally {
    setTimeout(() => {
      Filesystem.deleteFile({ path: cachePath, directory: Directory.Cache }).catch(() => {});
    }, 60000);
  }
}

/**
 * @param {Blob} blob
 * @param {string} [fileName]
 * @returns {Promise<{ success: true, uri?: string, webDownload?: boolean }>}
 */
export async function saveImageBlobToGallery(blob, fileName = `wellness-valley-${Date.now()}.png`) {
  if (!blob) throw new Error('Image blob is required');

  if (!Capacitor.isNativePlatform()) {
    downloadBlobWeb(blob, fileName);
    return { success: true, webDownload: true };
  }

  const dataUrl = await blobToBase64(blob);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const mimeType = blob.type || 'image/png';

  try {
    const result = await SaveToGalleryNative.saveImage({
      base64,
      fileName,
      mimeType,
    });
    return { success: true, uri: result?.uri };
  } catch (err) {
    // iOS (or missing native plugin): fall back to browser-style download via share cache
    // is not gallery — rethrow so UI can show error, unless web-like download works.
    if (Capacitor.getPlatform() === 'web') {
      downloadBlobWeb(blob, fileName);
      return { success: true, webDownload: true };
    }
    throw err;
  }
}
