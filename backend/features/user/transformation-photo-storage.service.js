/**
 * Upload Left / Centre / Right transformation photos to R2.
 * New saves persist *Key only; front/left/right base64 stays as orphan history.
 * Request may still carry data URIs for upload — they are not written back to JSONB.
 */
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { isR2Configured } from '../../shared/lib/r2/config.js';
import { uploadStoredImageToR2 } from '../../shared/lib/r2/putCompressedJpeg.js';
import { compressTransformationJpeg } from '../../shared/lib/images/clarityJpeg.js';
import { publicObjectUrl, avatarRedirectUrl } from '../../shared/lib/r2/s3.js';
import {
  buildTransformationObjectKey,
  isKeyInFolder,
  R2_FOLDERS,
} from '../../shared/lib/r2/objectKeys.js';
import logger from '../../shared/lib/logger.js';
import { isMileswebStorageEnabled } from '../../shared/lib/milesweb/config.js';
import {
  TRANSFORMATION_PHOTO_KEY_FIELDS,
  TRANSFORMATION_PHOTO_SLOTS,
  finalizeTransformationPhotosOrphanSlots,
  isDataTransformationPhoto,
  mapTransformationPhotosRecord,
  mergeTransformationPhotos,
  slotsNeedingTransformationR2Upload,
} from './domain/transformationPhotos.rules.js';

export function r2TransformationPhotosEnabled() {
  return isEnabled('ff.r2-transformation-photos') && isR2Configured();
}

function transformationUploadsEnabled() {
  return isEnabled('ff.r2-transformation-photos')
    && (isR2Configured() || isMileswebStorageEnabled());
}

/** Public (or signed) URL for a transformation object key. */
export function transformationPhotoUrlForKey(key) {
  if (!key || !isKeyInFolder(key, R2_FOLDERS.transformation)) return null;
  return publicObjectUrl(key) || avatarRedirectUrl(key);
}

/**
 * Profile reads for app versions that prefer file URLs.
 * A key is turned into a URL only when that file is on MilesWeb, or R2 is configured.
 * Otherwise the caller keeps the base64 already stored on the row.
 */
export async function resolveTransformationPhotoUrls(raw) {
  const { resolveStoredImageUrl } = await import('../../shared/lib/milesweb/storedImage.js');
  const rec = mapTransformationPhotosRecord(raw);
  const urls = new Map();
  for (const slot of TRANSFORMATION_PHOTO_SLOTS) {
    const key = rec[TRANSFORMATION_PHOTO_KEY_FIELDS[slot]];
    if (!key || urls.has(key)) continue;
    urls.set(key, await resolveStoredImageUrl(key));
  }
  return (key) => (urls.has(key) ? urls.get(key) : null);
}

/**
 * Upload missing R2 keys for data:image slots on the in-memory record.
 *
 * @param {string|number} userId
 * @param {unknown} photosRaw
 * @returns {Promise<object>}
 */
export async function persistTransformationPhotoKeys(userId, photosRaw) {
  const record = mapTransformationPhotosRecord(photosRaw);
  if (!transformationUploadsEnabled()) return record;

  const needing = slotsNeedingTransformationR2Upload(record);
  if (!needing.length) return record;

  const next = { ...record };
  await Promise.all(needing.map(async (slot) => {
    const dataUri = next[slot];
    if (!isDataTransformationPhoto(dataUri)) return;
    try {
      const key = await uploadStoredImageToR2({
        imageBase64: dataUri,
        folder: R2_FOLDERS.transformation,
        buildKey: (hash) => buildTransformationObjectKey(userId, slot, hash, 'jpg'),
        // Do not re-crush with the 22 KB diary avatar compressor.
        compress: compressTransformationJpeg,
      });
      if (!key) return;
      const keyField = TRANSFORMATION_PHOTO_KEY_FIELDS[slot];
      next[keyField] = key;
    } catch (err) {
      logger.warn('[transformation-photo-storage] slot upload skipped', {
        userId,
        slot,
        message: err?.message || String(err),
      });
    }
  }));
  return next;
}

function hasIncomingSlots(incoming) {
  if (incoming == null || typeof incoming !== 'object' || Array.isArray(incoming)) return false;
  return TRANSFORMATION_PHOTO_SLOTS.some((slot) => {
    if (!(slot in incoming)) return false;
    const value = incoming[slot];
    if (isDataTransformationPhoto(value)) return true;
    return typeof value === 'string' && /^https:\/\//i.test(value.trim());
  });
}

/**
 * Merge incoming → upload R2 → keys only (orphan prior front/left/right values).
 * @returns {Promise<object|null>}
 */
export async function persistTransformationPhotosR2Orphan(userId, existingRaw, incoming) {
  if (!hasIncomingSlots(incoming)) return null;
  const forUpload = mergeTransformationPhotos(existingRaw, incoming);
  if (!transformationUploadsEnabled()) {
    logger.info('[transformation-photo-storage] file storage off — keeping photos on the profile row', {
      userId,
    });
    return forUpload;
  }
  const needing = slotsNeedingTransformationR2Upload(forUpload);
  const withKeys = await persistTransformationPhotoKeys(userId, forUpload);
  const missing = needing.filter((slot) => {
    const keyField = TRANSFORMATION_PHOTO_KEY_FIELDS[slot];
    return !withKeys[keyField];
  });
  if (missing.length) {
    // Remote FTP/R2 can be flaky locally or mid-outage. Keep the data URIs on
    // the profile row so onboarding/profile save still succeeds; retry upload later.
    logger.warn('[transformation-photo-storage] remote upload incomplete — keeping photos on profile row', {
      userId,
      missing,
    });
    return forUpload;
  }
  return finalizeTransformationPhotosOrphanSlots(existingRaw, withKeys);
}

/**
 * Backfill: add keys; keep orphan base64 slots unchanged.
 * @returns {Promise<{ record: object, uploaded: string[] }>}
 */
export async function backfillTransformationPhotoKeys(userId, photosRaw) {
  const before = mapTransformationPhotosRecord(photosRaw);
  const after = await persistTransformationPhotoKeys(userId, before);
  const record = finalizeTransformationPhotosOrphanSlots(before, after);
  const uploaded = TRANSFORMATION_PHOTO_SLOTS.filter((slot) => {
    const keyField = TRANSFORMATION_PHOTO_KEY_FIELDS[slot];
    return !before[keyField] && Boolean(record[keyField]);
  });
  return { record, uploaded };
}
