/**
 * Local template photos for activity rows that have no R2 ImageKey
 * (older than the backfill window). Never use leftover Base64.
 * Profile avatars are not included — those stay letter / Google / R2.
 */
export const ACTIVITY_PHOTO_TEMPLATES = Object.freeze({
  food: '/emoji/1f37d.svg',
  weight: '/scale.png',
  education: '/education.svg',
  'good-habit': '/emoji/1f331.svg',
  unknown: '/emoji/1f4c2.svg',
  capture: '/emoji/1f4c2.svg',
});

export const ACTIVITY_IMAGE_RETRY_DELAYS_MS = Object.freeze([600, 1800]);

export function activityPhotoTemplate(kind) {
  return ACTIVITY_PHOTO_TEMPLATES[kind] || ACTIVITY_PHOTO_TEMPLATES.unknown;
}

/** True for network image URLs (API/CDN), false for data URIs or local static assets. */
export function isRetryableActivityImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/api/');
}

/**
 * Append a retry counter to unsigned API/CDN URLs so WebView does not reuse a
 * failed response. Presigned S3/R2 URLs must not be mutated (signature breaks).
 */
export function appendImageRetryParam(url, attempt) {
  if (!url || typeof url !== 'string' || !attempt || attempt <= 0) return url;
  if (/[?&]X-Amz-(Signature|Algorithm)=/i.test(url)) return url;
  const hashIdx = url.indexOf('#');
  const base = hashIdx === -1 ? url : url.slice(0, hashIdx);
  const hash = hashIdx === -1 ? '' : url.slice(hashIdx);
  const cleaned = base.replace(/([?&])_r=\d+(&?)/, (_, sep, trailing) => (
    trailing ? sep : ''
  )).replace(/[?&]$/, '');
  const sep = cleaned.includes('?') ? '&' : '?';
  return `${cleaned}${sep}_r=${attempt}${hash}`;
}

export function computeActivityImageRetryDelayMs(attempt, jitterFn = Math.random) {
  const base = ACTIVITY_IMAGE_RETRY_DELAYS_MS[attempt];
  if (typeof base !== 'number') return null;
  const jitter = Math.round(Math.max(0, Math.min(1, jitterFn())) * 250);
  return base + jitter;
}

/** Swap a broken R2 <img> to the kind template. Safe if the template also 404s. */
export function handleActivityPhotoError(event, kind) {
  const img = event?.currentTarget;
  if (!img || img.dataset.templateApplied === '1') return;
  img.dataset.templateApplied = '1';
  img.src = activityPhotoTemplate(kind);
}
