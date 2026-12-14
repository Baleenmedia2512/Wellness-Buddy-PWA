/**
 * Map coach (owner + uplines + downline) testimonials → public website media sections.
 * What We Say  = coach-verified health videos
 * What We Do   = coach-verified collage_before / manual_before single images
 *                ranked by |weight change| (loss or gain)
 *
 * Team rows need coach portfolio like + website display consent.
 * Portfolio owner band is treated as selected (no self-like required).
 */

export const PUBLIC_MEDIA_BANDS = Object.freeze({
  owner: 'owner',
  upline: 'upline',
  downline: 'downline',
});

export const PUBLIC_TEAM_MEDIA_LIMITS = Object.freeze({
  whatWeSay: 8,
  whatWeDo: 12,
});

/** Collage / manual single-slot before path (excludes classic before_*.jpg pairs). */
const COLLAGE_OR_MANUAL_BEFORE_RE = /(?:^|\/)(?:collage|manual)_before/i;

function isVerifiedPhoto(row) {
  return String(row?.status || '') === 'verified';
}

function isVerifiedHealthVideo(row) {
  return String(row?.video_status || row?.videoStatus || '') === 'verified'
    && Boolean(row?.health_video_path || row?.healthVideoPath);
}

function isVideoOnlyPlaceholder(path) {
  return typeof path === 'string' && path.endsWith('_video_only_placeholder.jpg');
}

/**
 * @param {string|null|undefined} path
 * @returns {boolean}
 */
export function isCollageOrManualBeforePath(path) {
  return typeof path === 'string' && COLLAGE_OR_MANUAL_BEFORE_RE.test(path.trim());
}

/**
 * @param {unknown} beforeWeightKg
 * @param {unknown} afterWeightKg
 * @returns {number|null} absolute kg change, or null if either weight missing/invalid
 */
export function absWeightChangeKg(beforeWeightKg, afterWeightKg) {
  if (beforeWeightKg == null || afterWeightKg == null || beforeWeightKg === '' || afterWeightKg === '') {
    return null;
  }
  const before = Number(beforeWeightKg);
  const after = Number(afterWeightKg);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  return Math.abs(before - after);
}

function livingCityFromUser(user) {
  const raw = user?.EventYourCity ?? user?.eventYourCity ?? null;
  if (raw == null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || /^other\s*city$/i.test(trimmed)) return '';
  return trimmed;
}

/**
 * Rank What We Do by largest |weight change|; missing weights last.
 * @param {object[]} candidates
 * @returns {object[]}
 */
export function sortWhatWeDoByAbsWeightChange(candidates) {
  return [...(candidates || [])].sort((a, b) => {
    const da = absWeightChangeKg(a.beforeWeightKg, a.afterWeightKg);
    const db = absWeightChangeKg(b.beforeWeightKg, b.afterWeightKg);
    if (da == null && db == null) return 0;
    if (da == null) return 1;
    if (db == null) return -1;
    return db - da;
  });
}

/**
 * @param {Array<{ user?: object, testimonial?: object|null, publicBand?: string }>} rows
 * @returns {{ sayCandidates: object[], doCandidates: object[] }}
 */
function hasWebsiteDisplayConsent(t) {
  if (!t) return false;
  const revokedAt = t.website_display_consent_revoked_at || t.websiteDisplayConsentRevokedAt;
  if (revokedAt) return false;
  const consentedAt = t.website_display_consent_at || t.websiteDisplayConsentAt;
  if (consentedAt) return true;
  // Legacy boolean column (migration may expose either name).
  const agreed = t.website_display_agreed ?? t.websiteDisplayAgreed;
  return agreed === true || agreed === 1 || agreed === '1' || agreed === 'true';
}

function isPortfolioLiked(row) {
  const v = row?.portfolioLiked;
  return v === true || v === 1 || v === '1' || v === 'true';
}

export function selectPublicTeamMediaCandidates(rows) {
  const sayCandidates = [];
  const doCandidates = [];

  for (const row of rows || []) {
    const user = row?.user || {};
    const t = row?.testimonial || row?.testimonialRaw || null;
    // Portfolio owner’s own media always eligible; team needs coach ♥ + member consent.
    const likedOrOwner = isPortfolioLiked(row) || row?.publicBand === 'owner';
    if (!t || !hasWebsiteDisplayConsent(t) || !likedOrOwner) continue;
    const band = PUBLIC_MEDIA_BANDS[row?.publicBand] || PUBLIC_MEDIA_BANDS.downline;

    const userId = Number(user.UserId || user.userId || t.user_id || t.userId) || null;
    const userName = String(user.UserName || user.userName || 'Member').trim() || 'Member';
    const beforePath = t.before_image_path || t.beforeImagePath || null;
    const healthPath = t.health_video_path || t.healthVideoPath || null;

    if (isVerifiedHealthVideo(t) && healthPath) {
      sayCandidates.push({
        userId,
        band,
        memberName: userName,
        healthVideoPath: healthPath,
      });
    }

    if (
      isVerifiedPhoto(t)
      && isCollageOrManualBeforePath(beforePath)
      && !isVideoOnlyPlaceholder(beforePath)
    ) {
      doCandidates.push({
        userId,
        band,
        livingCity: livingCityFromUser(user),
        imagePath: beforePath,
        beforeWeightKg: t.before_weight_kg ?? t.beforeWeightKg ?? null,
        afterWeightKg: t.after_weight_kg ?? t.afterWeightKg ?? null,
      });
    }
  }

  const rankedDo = sortWhatWeDoByAbsWeightChange(doCandidates);

  return {
    sayCandidates: sayCandidates.slice(0, PUBLIC_TEAM_MEDIA_LIMITS.whatWeSay),
    doCandidates: rankedDo.slice(0, PUBLIC_TEAM_MEDIA_LIMITS.whatWeDo),
  };
}

/**
 * @param {{ sayCandidates: object[], doCandidates: object[] }} candidates
 * @param {{
 *   signVideo: (path: string) => Promise<string|null>,
 *   signImage: (path: string) => Promise<string|null>,
 * }} signers
 */
export async function signPublicTeamMedia(candidates, signers) {
  const whatWeSay = [];
  for (const item of candidates.sayCandidates || []) {
    const url = item.healthVideoPath ? await signers.signVideo(item.healthVideoPath) : null;
    if (!url) continue;
    whatWeSay.push({
      userId: item.userId,
      band: item.band || PUBLIC_MEDIA_BANDS.downline,
      memberName: item.memberName,
      healthVideoUrl: url,
    });
  }

  const whatWeDo = [];
  for (const item of candidates.doCandidates || []) {
    const imageUrl = item.imagePath ? await signers.signImage(item.imagePath) : null;
    if (!imageUrl) continue;
    whatWeDo.push({
      userId: item.userId,
      band: item.band || PUBLIC_MEDIA_BANDS.downline,
      livingCity: item.livingCity || '',
      imageUrl,
      beforeWeightKg: item.beforeWeightKg,
      afterWeightKg: item.afterWeightKg,
    });
  }

  return { whatWeSay, whatWeDo };
}

export function emptyPublicTeamMedia() {
  return { whatWeSay: [], whatWeDo: [] };
}
