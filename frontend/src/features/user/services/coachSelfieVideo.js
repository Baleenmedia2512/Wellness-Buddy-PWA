/**
 * Upload and remove the profile selfie-with-coach video.
 * Chunked, same as testimonial result videos. The profile row stores the path only.
 */
import { getApiBaseUrl } from '../../../config/api.config.js';
import { apiFetch } from '../../../shared/services/apiFetch.js';
import { clearProfileCache } from './user.api.js';
import { getVideoDuration } from '../../testimonials/utils/getVideoMetadata.js';
import { compressVideoToMaxBytes } from '../../testimonials/utils/compressTestimonialVideo.js';
import { normalizeVideoUploadFile } from '../../testimonials/utils/normalizeVideoUploadFile.js';
import { isCoachSelfieDurationAllowed, COACH_SELFIE_MAX_BYTES } from '../domain/coachSelfieVideo.js';

const CHUNK_BINARY_SIZE = 2 * 1024 * 1024;
const BASE64_CHAR_CHUNK = 0x8000;

function endpoint(name) {
  return `${getApiBaseUrl()}/api/user/coach-selfie/${name}`;
}

function arrayBufferToDataUrl(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHAR_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHAR_CHUNK));
  }
  return `data:application/octet-stream;base64,${btoa(binary)}`;
}

async function readBlobAsBase64(blob) {
  const buffer = await blob.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('Video chunk is empty. Please try again.');
  }
  return arrayBufferToDataUrl(buffer);
}

async function postJson(name, body) {
  const res = await apiFetch(endpoint(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.success) {
    throw new Error(data?.message || 'Could not save the selfie video. Please try again.');
  }
  return data;
}

/**
 * Accept any video format/size. Enforce ≤30s when duration is readable,
 * then compress under 22 MB for upload.
 * @param {File} file
 * @returns {Promise<File>}
 */
export async function prepareCoachSelfieFile(file) {
  if (!file) {
    throw new Error('Selected video is empty. Please choose another file.');
  }

  // Soft duration gate: only reject when length is known and over the limit.
  // Many phone/WebM clips omit duration metadata; Record already caps at 30s.
  try {
    const duration = await getVideoDuration(file);
    if (!isCoachSelfieDurationAllowed(duration)) {
      throw new Error('Selfie with coach must be 30 seconds or less.');
    }
  } catch (err) {
    if (err?.message?.includes('30 seconds')) throw err;
  }

  // Android gallery picks often report size 0 until the bytes are read.
  const normalized = await normalizeVideoUploadFile(file);
  const compressed = await compressVideoToMaxBytes(normalized, COACH_SELFIE_MAX_BYTES);
  if (compressed.size > COACH_SELFIE_MAX_BYTES) {
    throw new Error('Could not compress video under 22 MB. Please use a shorter clip.');
  }
  return compressed;
}

/**
 * @param {File} file
 * @param {{ userId: string|number, email?: string, onProgress?: (done: number, total: number) => void }} opts
 * @returns {Promise<string|null>} playback URL
 */
export async function uploadCoachSelfieVideo(file, { userId, email, onProgress, prepared = false } = {}) {
  if (userId == null || userId === '') {
    throw new Error('Unable to identify your account. Please sign in again.');
  }
  const ready = prepared ? file : await prepareCoachSelfieFile(file);
  const preparedUpload = await postJson('prepare', { userId });
  const totalChunks = Math.max(1, Math.ceil(ready.size / CHUNK_BINARY_SIZE));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    const start = chunkIndex * CHUNK_BINARY_SIZE;
    const chunkBlob = ready.slice(start, start + CHUNK_BINARY_SIZE);
    const chunkBase64 = await readBlobAsBase64(chunkBlob);
    await postJson('chunk', {
      userId,
      sessionId: preparedUpload.sessionId,
      chunkIndex,
      totalChunks,
      chunkBase64,
      finalPath: preparedUpload.path,
    });
    onProgress?.(chunkIndex + 1, totalChunks);
  }

  const saved = await postJson('save', { userId, path: preparedUpload.path });
  clearProfileCache({ email, userId });
  return saved.coachSelfieVideoUrl || null;
}

export async function removeCoachSelfieVideo({ userId, email } = {}) {
  if (userId == null || userId === '') {
    throw new Error('Unable to identify your account. Please sign in again.');
  }
  await postJson('remove', { userId });
  clearProfileCache({ email, userId });
}
