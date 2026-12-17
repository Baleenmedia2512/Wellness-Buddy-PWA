/**
 * Client-side generation counter for /api/user/avatar?userId= URLs.
 * R2 object keys change on upload, but the avatar redirect URL is stable —
 * bumping this version appends &_v= so browsers do not keep a stale 302.
 */
let generation = 0;
const listeners = new Set();
/** userId -> { at: ms of last failure, count: failures so far } */
const failedAvatarUserIds = new Map();

/**
 * A failed avatar (network blip, outage) is retried after this delay instead of
 * showing the letter circle until the app is restarted.
 */
export const AVATAR_FAILED_RETRY_MS = 30 * 1000;
/** After this many failures the avatar stays a letter circle (user has no photo). */
export const AVATAR_FAILED_MAX_ATTEMPTS = 3;

export function isAvatarFailed(userId, now = Date.now()) {
  if (userId == null || userId === '') return false;
  const entry = failedAvatarUserIds.get(String(userId));
  if (!entry) return false;
  if (entry.count >= AVATAR_FAILED_MAX_ATTEMPTS) return true;
  return now - entry.at < AVATAR_FAILED_RETRY_MS;
}

/** True when a failed avatar has used up its retries (stays a letter circle). */
export function isAvatarRetryExhausted(userId) {
  if (userId == null || userId === '') return false;
  const entry = failedAvatarUserIds.get(String(userId));
  return Boolean(entry) && entry.count >= AVATAR_FAILED_MAX_ATTEMPTS;
}

export function markAvatarFailed(userId, now = Date.now()) {
  if (userId == null || userId === '') return;
  const key = String(userId);
  const prev = failedAvatarUserIds.get(key);
  failedAvatarUserIds.set(key, { at: now, count: (prev?.count || 0) + 1 });
}

export function clearAvatarFailed(userId) {
  if (userId == null || userId === '') {
    failedAvatarUserIds.clear();
  } else {
    failedAvatarUserIds.delete(String(userId));
  }
}

export function getAvatarDisplayVersion() {
  return generation;
}

export function bumpAvatarDisplayVersion() {
  generation += 1;
  failedAvatarUserIds.clear();
  listeners.forEach((fn) => {
    try {
      fn(generation);
    } catch {
      /* ignore subscriber errors */
    }
  });
  return generation;
}

export function subscribeAvatarDisplayVersion(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Build avatar GET URL with optional cache-bust query. */
export function buildUserAvatarUrl(apiBaseUrl, userId, version = generation, options = {}) {
  if (!apiBaseUrl || userId == null || userId === '') return null;
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  if (Number(version) > 0) params.set('_v', String(version));
  if (options.inline) params.set('inline', '1');
  if (options.profileOnly) params.set('profileOnly', '1');
  return `${apiBaseUrl}/api/user/avatar?${params.toString()}`;
}

/**
 * Home / My Profile img src — never put raw Google/R2 URLs in the browser.
 * Prefer optimistic data: URIs; otherwise same-origin /api/user/avatar?inline=1
 * (streams bytes so iOS Safari + global no-referrer cannot break Google/R2 302s).
 */
export function resolveClientAvatarSrc({
  apiBaseUrl,
  userId,
  version = generation,
  optimisticSrc = null,
  failed = false,
  options = {},
} = {}) {
  if (failed) return null;
  const optimistic = typeof optimisticSrc === 'string' ? optimisticSrc.trim() : '';
  if (optimistic.startsWith('data:image/')) return optimistic;
  return buildUserAvatarUrl(apiBaseUrl, userId, version, { inline: true, ...options });
}

/**
 * Avatar for html2canvas share cards.
 * Prefer data: URIs — R2/Google https URLs fail browser CORS on canvas capture.
 * Order: legacy base64 ProfileImage → CORS-safe sharePhotoBase64 → other https.
 */
export function pickShareAvatarSrc({
  savedProfileImage = null,
  sharePhotoBase64 = null,
  photoURL = null,
} = {}) {
  const saved = typeof savedProfileImage === 'string' ? savedProfileImage.trim() : '';
  const share = typeof sharePhotoBase64 === 'string' ? sharePhotoBase64.trim() : '';
  const photo = typeof photoURL === 'string' ? photoURL.trim() : '';
  if (saved.startsWith('data:image/')) return saved;
  if (share.startsWith('data:image/')) return share;
  if (share) return share;
  return saved || photo || null;
}
