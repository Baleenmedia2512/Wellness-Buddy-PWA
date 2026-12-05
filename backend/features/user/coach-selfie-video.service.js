/**
 * 30-second selfie-with-coach video on the profile.
 * Upload is chunked, like testimonial result videos, so the file never rides
 * on the profile JSON save. The team row stores the path only.
 */
import crypto from 'crypto';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import logger from '../../shared/lib/logger.js';
import { clearUserProfileCache } from './profileCache.js';
import * as repo from './user.repository.js';
import {
  COACH_SELFIE_MAX_BYTES,
  COACH_SELFIE_MAX_CHUNK_BASE64_LEN,
  coachSelfieVideoPath,
  isCoachSelfieSessionId,
  isCoachSelfieVideoPath,
} from './domain/coachSelfieVideo.rules.js';
import {
  coachSelfieObjectExists,
  coachSelfieSignedUrl,
  downloadCoachSelfieBuffer,
  removeCoachSelfiePaths,
  uploadCoachSelfieBuffer,
} from './coach-selfie-video.storage.js';

function parseUserId(userId) {
  const userIdN = parseInt(userId, 10);
  if (!Number.isFinite(userIdN) || userIdN < 1) {
    throw new ValidationError(400, 'userId must be a valid integer');
  }
  return userIdN;
}

async function assertMember(userId) {
  const row = await repo.findByUserId(userId, '"UserId", "Email"');
  if (!row) throw new ValidationError(404, 'Profile not found');
  return row;
}

function sniffVideoContentType(buffer) {
  if (!buffer || buffer.length < 4) return 'video/mp4';
  if (buffer[0] === 0x1A && buffer[1] === 0x45 && buffer[2] === 0xDF && buffer[3] === 0xA3) {
    return 'video/webm';
  }
  return 'video/mp4';
}

function tmpChunkPath(userId, sessionId, chunkIndex) {
  return `${userId}/tmp_coach_selfie_${sessionId}_chunk_${chunkIndex}.part`;
}

export async function playbackUrlForCoachSelfie(userId) {
  const path = await repo.getCoachSelfieVideoPath(userId);
  if (!path || !isCoachSelfieVideoPath(path, userId)) return null;
  return coachSelfieSignedUrl(path);
}

export async function prepareCoachSelfieUpload(body) {
  const userId = parseUserId(body?.userId);
  await assertMember(userId);
  const sessionId = crypto.randomUUID();
  return {
    httpStatus: 200,
    body: {
      success: true,
      path: coachSelfieVideoPath(userId, sessionId),
      sessionId,
    },
  };
}

export function validateCoachSelfieChunk(body) {
  if (!body) throw new ValidationError(400, 'Request body is missing');
  const userId = parseUserId(body.userId);
  const sessionId = body.sessionId;
  if (!isCoachSelfieSessionId(sessionId)) {
    throw new ValidationError(422, 'sessionId is invalid');
  }
  const chunkIndex = parseInt(body.chunkIndex, 10);
  const totalChunks = parseInt(body.totalChunks, 10);
  if (!Number.isFinite(chunkIndex) || chunkIndex < 0) {
    throw new ValidationError(422, 'chunkIndex must be a non-negative integer');
  }
  if (!Number.isFinite(totalChunks) || totalChunks < 1 || chunkIndex >= totalChunks) {
    throw new ValidationError(422, 'chunkIndex must be less than totalChunks');
  }
  if (typeof body.chunkBase64 !== 'string' || !body.chunkBase64) {
    throw new ValidationError(400, 'chunkBase64 is required');
  }
  if (body.chunkBase64.length > COACH_SELFIE_MAX_CHUNK_BASE64_LEN) {
    throw new ValidationError(422, 'Video chunk is too large. Please retry the upload.');
  }
  const expected = coachSelfieVideoPath(userId, sessionId);
  if (body.finalPath !== expected || !isCoachSelfieVideoPath(body.finalPath, userId)) {
    throw new ValidationError(422, 'finalPath does not match upload session');
  }
  return {
    userId,
    sessionId,
    chunkIndex,
    totalChunks,
    chunkBase64: body.chunkBase64,
    finalPath: expected,
  };
}

export async function uploadCoachSelfieChunk(rawBody) {
  const payload = validateCoachSelfieChunk(rawBody);
  await assertMember(payload.userId);

  const cleaned = payload.chunkBase64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length) {
    throw new ValidationError(422, 'Video chunk data is empty. Please retry the upload.');
  }

  if (payload.totalChunks === 1) {
    if (buffer.length > COACH_SELFIE_MAX_BYTES) {
      throw new ValidationError(422, 'Video exceeds 15 MB. Please use a clip of 30 seconds or less.');
    }
    await uploadCoachSelfieBuffer(payload.finalPath, buffer, sniffVideoContentType(buffer));
    return { httpStatus: 200, body: { success: true, complete: true, path: payload.finalPath } };
  }

  await uploadCoachSelfieBuffer(
    tmpChunkPath(payload.userId, payload.sessionId, payload.chunkIndex),
    buffer,
    'application/octet-stream',
  );

  if (payload.chunkIndex !== payload.totalChunks - 1) {
    return { httpStatus: 200, body: { success: true, complete: false } };
  }

  const tmpPaths = [];
  const parts = [];
  for (let i = 0; i < payload.totalChunks; i += 1) {
    const chunkPath = tmpChunkPath(payload.userId, payload.sessionId, i);
    tmpPaths.push(chunkPath);
    parts.push(await downloadCoachSelfieBuffer(chunkPath));
  }
  const assembled = Buffer.concat(parts);
  if (assembled.length > COACH_SELFIE_MAX_BYTES) {
    await removeCoachSelfiePaths(tmpPaths);
    throw new ValidationError(422, 'Video exceeds 15 MB. Please use a clip of 30 seconds or less.');
  }
  await uploadCoachSelfieBuffer(payload.finalPath, assembled, sniffVideoContentType(assembled));
  await removeCoachSelfiePaths(tmpPaths);
  return { httpStatus: 200, body: { success: true, complete: true, path: payload.finalPath } };
}

export async function saveCoachSelfieVideo(body) {
  const userId = parseUserId(body?.userId);
  const path = typeof body?.path === 'string' ? body.path : '';
  if (!isCoachSelfieVideoPath(path, userId)) {
    throw new ValidationError(422, 'Video path is invalid');
  }
  const member = await assertMember(userId);
  const exists = await coachSelfieObjectExists(path);
  if (!exists) {
    throw new ValidationError(422, 'Video upload was not found. Please upload again.');
  }

  const previous = await repo.getCoachSelfieVideoPath(userId);
  await repo.setCoachSelfieVideoPath(userId, path);
  if (previous && previous !== path && isCoachSelfieVideoPath(previous, userId)) {
    await removeCoachSelfiePaths([previous]);
  }
  clearUserProfileCache({ userId, email: member.Email });

  const coachSelfieVideoUrl = await coachSelfieSignedUrl(path);
  logger.info('[coach-selfie] saved', { userId });
  return {
    httpStatus: 200,
    body: { success: true, coachSelfieVideoUrl },
  };
}

export async function removeCoachSelfieVideo(body) {
  const userId = parseUserId(body?.userId);
  const member = await assertMember(userId);
  const previous = await repo.getCoachSelfieVideoPath(userId);
  await repo.setCoachSelfieVideoPath(userId, null);
  if (previous && isCoachSelfieVideoPath(previous, userId)) {
    await removeCoachSelfiePaths([previous]);
  }
  clearUserProfileCache({ userId, email: member.Email });
  return {
    httpStatus: 200,
    body: { success: true, coachSelfieVideoUrl: null },
  };
}
