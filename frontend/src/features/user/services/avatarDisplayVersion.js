/**
 * Client-side generation counter for /api/user/avatar?userId= URLs.
 * R2 object keys change on upload, but the avatar redirect URL is stable —
 * bumping this version appends &_v= so browsers do not keep a stale 302.
 */
let generation = 0;
const listeners = new Set();
/** @type {Map<string, number>} userId → expiry epoch ms */
const failedAvatarUserIds = new Map();
/** Transient load failures should not hide avatars for the whole session. */
const FAILED_AVATAR_TTL_MS = 30 * 1000;

export function isAvatarFailed(userId) {
  if (userId == null || userId === '') return false;
  const key = String(userId);
  const expiresAt = failedAvatarUserIds.get(key);
  if (expiresAt == null) return false;
  if (Date.now() >= expiresAt) {
    failedAvatarUserIds.delete(key);
    return false;
  }
  return true;
}

export function markAvatarFailed(userId) {
  if (userId == null || userId === '') return;
  failedAvatarUserIds.set(String(userId), Date.now() + FAILED_AVATAR_TTL_MS);
}

export function clearAvatarFailed(userId) {
  if (userId == null || userId === '') {
    failedAvatarUserIds.clear();
  } else {
    failedAvatarUserIds.delete(String(userId));
  }
}

/** How long a failed mark sticks (ms) — used by UI retry timers. */
export function getAvatarFailedTtlMs() {
  return FAILED_AVATAR_TTL_MS;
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

/**
 * Build avatar GET URL with optional cache-bust query.
 * `version` may be a number or a composite string (e.g. "3-171000").
 */
export function buildUserAvatarUrl(apiBaseUrl, userId, version = generation, options = {}) {
  if (!apiBaseUrl || userId == null || userId === '') return null;
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  if (version != null && String(version) !== '' && String(version) !== '0') {
    params.set('_v', String(version));
  }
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
