/**
 * Relative keys stored in MySQL and written under wellnessvalley/uploads.
 * Folder names match the cPanel directories already created.
 */
const UPLOAD_FOLDERS = new Set([
  'avatars',
  'captures',
  'coach-portfolio',
  'education',
  'food',
  'gbp-requests',
  'good-habits',
  'nutrition-centres',
  'repository',
  'transformation',
  'weight',
]);

const SEGMENT = /^[A-Za-z0-9._-]+$/;

export function isAllowedUploadKey(key) {
  if (typeof key !== 'string' || key.length > 240) return false;
  if (key.includes('..') || key.includes('\\') || key.startsWith('/')) return false;
  const parts = key.split('/');
  if (parts.length < 2 || !UPLOAD_FOLDERS.has(parts[0])) return false;
  return parts.every((part) => SEGMENT.test(part));
}

export function mileswebRedirectUrl(key, env = process.env) {
  if (!isAllowedUploadKey(key)) return null;
  const base = String(env.MILESWEB_PUBLIC_UPLOAD_BASE || '').trim().replace(/\/+$/, '');
  const encoded = key.split('/').map(encodeURIComponent).join('/');
  // MilesWeb Apache serves wellnessvalley/uploads as /uploads. Prefer that over
  // /api/media (Node stream) so coach pages keep working when Passenger cannot
  // see the same disk path.
  if (base) return `${base}/${encoded}`;
  return `/uploads/${encoded}`;
}

/** Key inside a same-origin `/uploads/...` or `/api/media/...` URL. */
export function mediaKeyFromServedUrl(url) {
  if (typeof url !== 'string') return null;
  let raw = null;
  if (url.startsWith('/api/media/')) raw = url.slice('/api/media/'.length);
  else if (url.startsWith('/uploads/')) raw = url.slice('/uploads/'.length);
  else return null;
  raw = raw.split('?')[0];
  if (!raw) return null;
  let key;
  try {
    key = raw.split('/').map((part) => decodeURIComponent(part)).join('/');
  } catch {
    return null;
  }
  return isAllowedUploadKey(key) ? key : null;
}

export function isMileswebServedUrl(url, env = process.env) {
  if (typeof url !== 'string' || !url) return false;
  if (url.startsWith('/api/media/') || url.startsWith('/uploads/')) return true;
  const base = String(env.MILESWEB_PUBLIC_UPLOAD_BASE || '').trim().replace(/\/+$/, '');
  return Boolean(base && (url === base || url.startsWith(`${base}/`)));
}
