/**
 * Storage for the profile selfie-with-coach clip.
 * Same bucket and upload style as testimonial result videos
 * (chunk assemble → object path → short-lived signed URL).
 */
import { getMysqlClient } from '../../utils/mysqlClient.js';
import logger from '../../shared/lib/logger.js';

const BUCKET = 'testimonials';
const SIGNED_URL_EXPIRY_SECONDS = 1800;

function throwStorageError(operation, path, error) {
  logger.error(`[coach-selfie] storage ${operation} failed`, { path, error });
  const err = new Error(error?.message || `Video storage ${operation} failed`);
  err.status = 502;
  throw err;
}

export async function uploadCoachSelfieBuffer(path, buffer, contentType = 'video/mp4') {
  const db = getMysqlClient();
  const body = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, body, { contentType, upsert: true });
  if (error) throwStorageError('upload', path, error);
  return path;
}

export async function downloadCoachSelfieBuffer(path) {
  const db = getMysqlClient();
  const { data, error } = await db.storage.from(BUCKET).download(path);
  if (error || !data) throwStorageError('download', path, error);
  return Buffer.from(await data.arrayBuffer());
}

export async function removeCoachSelfiePaths(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  const db = getMysqlClient();
  const { error } = await db.storage.from(BUCKET).remove(list);
  if (error) {
    logger.warn('[coach-selfie] failed to remove storage paths', { paths: list, error });
  }
}

export async function coachSelfieObjectExists(path) {
  if (!path) return false;
  const slash = path.lastIndexOf('/');
  const folder = slash >= 0 ? path.slice(0, slash) : '';
  const filename = slash >= 0 ? path.slice(slash + 1) : path;
  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .list(folder, { search: filename, limit: 5 });
  if (error) {
    logger.warn('[coach-selfie] storage list failed', { path, error });
    return false;
  }
  return (data || []).some((entry) => entry.name === filename);
}

export async function coachSelfieSignedUrl(path) {
  if (!path) return null;
  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .createSignedUrl(path, SIGNED_URL_EXPIRY_SECONDS);
  if (error) {
    logger.warn('[coach-selfie] signed URL failed', { path, error });
    return null;
  }
  return data?.signedUrl ?? null;
}
