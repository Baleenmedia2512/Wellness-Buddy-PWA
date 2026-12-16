/**
 * testimonialApi.js — CapacitorHttp wrappers for the testimonials feature.
 * All network calls for this feature go through this file.
 */
import { CapacitorHttp } from '@capacitor/core';
import { getApiBaseUrl } from '../../../config/api.config.js';
import { parseCapacitorHttpJson } from '../utils/testimonialMediaUrl.js';
import { notifyIfNoCoach } from '../../../shared/services/noCoachNotice.js';

function base() {
  return `${getApiBaseUrl()}/api/testimonials`;
}

function parseApiResponse(res, fallbackMessage) {
  let result = parseCapacitorHttpJson(res?.data);
  if (res?.status >= 200 && res?.status < 300 && result?.success) {
    return result;
  }
  notifyIfNoCoach(result?.message);
  throw new Error(result?.message || fallbackMessage);
}

/**
 * Submit a new testimonial (member).
 * @param {{ userId, beforeImageBase64, afterImageBase64, beforeWeightKg, afterWeightKg, goalType, durationText, recoveredHealthIssues? }} payload
 */
export async function submitTestimonial(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/submit`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to submit testimonial');
}

/**
 * Edit an existing testimonial (member).
 * @param {{ userId, recoveredHealthIssues?, ...partialFields }} payload
 */
export async function editTestimonial(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/edit`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to update testimonial');
}

/**
 * Sync Profile / BCM Left onto testimonial Before (no OTP). After is not updated from Profile Right.
 * @param {{ userId, beforeImageBase64?, afterImageBase64?, beforeWeightKg?, goalType?, recoveredHealthIssues? }} payload
 */
export async function syncProfilePhotosToTestimonial(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/sync-profile-photos`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to sync profile photos to testimonial');
}

/**
 * Fetch the current user's own testimonial.
 * @param {number} userId
 */
export async function getMyTestimonial(userId, { cacheBust = true } = {}) {
  const ts = cacheBust ? `&_t=${Date.now()}` : '';
  const res = await CapacitorHttp.get({
    url: `${base()}/my-testimonial?userId=${encodeURIComponent(userId)}${ts}`,
  });
  const result = parseCapacitorHttpJson(res.data);
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch testimonial');
  return result.data; // null if not submitted yet
}

/**
 * Fetch the current user's result-video status.
 * @param {number} userId
 */
export async function getMyVideoTestimonial(userId) {
  const ts = `&_t=${Date.now()}`;
  const res = await CapacitorHttp.get({
    url: `${base()}/my-video?userId=${encodeURIComponent(userId)}${ts}`,
  });
  const result = parseCapacitorHttpJson(res.data);
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch video testimonial');
  return result.data; // null if no videos uploaded
}

/**
 * Coach: verify a testimonial via OTP.
 * @param {{ testimonialId, otp }} payload
 */
export async function verifyTestimonialOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/verify-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  const result = res.data;
  if (!result?.success) throw new Error(result?.message || 'OTP verification failed');
  return result;
}

/**
 * Coach: paginated lean team list (thumbs only — no Base64, no video URLs).
 * @param {number} coachId
 * @param {{
 *   scope?: 'direct'|'full',
 *   page?: number,
 *   limit?: number,
 *   search?: string,
 *   healthIssue?: string,
 *   uploadFilter?: string,
 * }} [opts]
 * @returns {Promise<{ data: Array, pagination: object, uploadCounts: object }>}
 */
export async function listForCoach(coachId, opts = {}) {
  const scope = typeof opts === 'string' ? opts : (opts.scope || 'direct');
  const page = typeof opts === 'object' ? (opts.page ?? 1) : 1;
  const limit = typeof opts === 'object' ? (opts.limit ?? 10) : 10;
  const search = typeof opts === 'object' ? (opts.search || '') : '';
  const healthIssue = typeof opts === 'object' ? (opts.healthIssue || '') : '';
  const uploadFilter = typeof opts === 'object' ? (opts.uploadFilter || 'all') : 'all';

  const params = new URLSearchParams({
    coachId: String(coachId),
    page: String(page),
    limit: String(limit),
  });
  if (scope === 'full' || scope === 'team') params.set('scope', scope);
  if (search) params.set('search', search);
  if (healthIssue) params.set('healthIssue', healthIssue);
  if (uploadFilter && uploadFilter !== 'all') params.set('uploadFilter', uploadFilter);
  if (typeof opts === 'object' && opts.order === 'upload-priority') {
    params.set('order', 'upload-priority');
  }

  const res = await CapacitorHttp.get({
    url: `${base()}/list-for-coach?${params.toString()}`,
  });
  const result = parseCapacitorHttpJson(res?.data);
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch team testimonials');

  // Backward-compatible: older callers expected a bare array — still expose .data
  const rows = Array.isArray(result.data) ? result.data : [];
  const normalizeLiked = (value) => (
    value === true || value === 1 || value === '1' || value === 'true'
  );
  const likedMemberIds = [...new Set(
    (Array.isArray(result.likedMemberIds) ? result.likedMemberIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0),
  )];
  return {
    data: rows.map((row) => {
      const uid = Number(row?.user?.userId);
      const liked = normalizeLiked(row?.portfolioLiked)
        || (Number.isFinite(uid) && likedMemberIds.includes(uid));
      return { ...row, portfolioLiked: liked };
    }),
    pagination: result.pagination || {
      page: 1,
      limit,
      total: rows.length,
      totalPages: 1,
      hasMore: false,
    },
    uploadCounts: result.uploadCounts || {
      fully_uploaded: 0,
      partial_upload: 0,
      not_uploaded: 0,
    },
    likedMemberIds,
    coCoach: result.coCoach
      ? (() => {
        const uid = Number(result.coCoach?.user?.userId);
        const liked = normalizeLiked(result.coCoach.portfolioLiked)
          || (Number.isFinite(uid) && likedMemberIds.includes(uid));
        return { ...result.coCoach, portfolioLiked: liked };
      })()
      : null,
  };
}

/**
 * Full member detail (photos + videos + share fields). Lazy — not for list.
 * @param {number} userId
 * @param {number} [coachId]
 */
export async function getTestimonialDetail(userId, coachId) {
  const params = new URLSearchParams({ userId: String(userId) });
  if (coachId) params.set('coachId', String(coachId));
  const res = await CapacitorHttp.get({
    url: `${base()}/detail?${params.toString()}`,
  });
  const result = res.data;
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch testimonial detail');
  return result.data; // { userId, testimonial }
}

/**
 * Request signed MySQL Storage upload URLs for testimonial videos.
 * @param {{ userId, uploadHealth?: boolean, uploadBusiness?: boolean }} payload
 */
export async function prepareTestimonialVideoUpload(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/prepare-video-upload`,
    headers: { 'Content-Type': 'application/json' },
    connectTimeout: 30000,
    readTimeout: 60000,
    data: payload,
  });
  const result = parseCapacitorHttpJson(res.data);
  if (res.status < 200 || res.status >= 300 || !result?.success) {
    throw new Error(result?.message || 'Failed to prepare video upload');
  }
  return result.uploads;
}

/**
 * Upload a video file in chunks via the backend (Capacitor-safe, no direct MySQL fetch).
 * @param {File} file
 * @param {{ path: string, sessionId: string }} uploadInfo
 * @param {'health'|'business'} slot
 * @param {number} userId
 */
export { uploadTestimonialVideoInChunks as uploadTestimonialVideoFile } from './testimonialVideoUpload.js';

/**
 * Member finalises health/business result videos after direct storage upload.
 * At least one of healthVideoPath / businessVideoPath must be provided.
 * @param {{ userId, healthVideoPath?, businessVideoPath? }} payload
 */
export async function submitTestimonialVideo(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/submit-video`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to upload video testimonial');
}

/**
 * Member verifies their video testimonial using the OTP shared by the coach.
 * @param {{ testimonialId, otp }} payload
 */
export async function verifyTestimonialVideoOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/verify-video-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  const result = res.data;
  if (!result?.success) throw new Error(result?.message || 'Video OTP verification failed');
  return result;
}

/**
 * Coach: get the video upload/verification report for their team.
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 */
export async function getTestimonialVideoReport(coachId, scope = 'direct') {
  const params = new URLSearchParams({ coachId: String(coachId) });
  if (scope === 'full' || scope === 'team') params.set('scope', scope);
  const res = await CapacitorHttp.get({
    url: `${base()}/video-report?${params.toString()}`,
  });
  const result = res.data;
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch video report');
  return result.data; // Array<{ user, videoStatus, hasHealthVideo, hasBusinessVideo, videoVerifiedAt }>
}

/**
 * Coach: upload / not-upload percentages for photo and video team reports.
 * @param {number} coachId
 * @returns {Promise<{ photoReport: object, videoReport: object }>}
 */
export async function getTeamTestimonialReport(coachId) {
  const res = await CapacitorHttp.get({
    url: `${base()}/team-report?coachId=${encodeURIComponent(coachId)}`,
  });
  const result = res.data;
  if (!result?.success) throw new Error(result?.message || 'Failed to fetch team testimonial report');
  return {
    photoReport: result.photoReport,
    videoReport: result.videoReport,
    teamPerformanceByUserId: result.teamPerformanceByUserId ?? {},
  };
}

/**
 * Submit multiple edited slots in one request — generates a single unified OTP.
 * Videos must be pre-uploaded to storage; only their paths are sent here.
 * @param {{
 *   userId: number,
 *   dirtySlots: string[],
 *   beforeImageBase64?: string,
 *   afterImageBase64?: string,
 *   beforeWeightKg?: number,
 *   afterWeightKg?: number,
 *   goalType?: string,
 *   durationText?: string,
 *   healthVideoPath?: string,
 *   businessVideoPath?: string,
 *   recoveredHealthIssues?: string[],
 *   shareCardImageBase64?: string,
 * }} payload
 */
export async function submitAllEdits(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/submit-all-edits`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to submit updates');
}

/**
 * Verify the unified OTP generated by submit-all-edits.
 * One OTP marks both photo and video statuses as verified where pending.
 * @param {{ userId: number, otp: string }} payload
 */
export async function verifyUnifiedOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/verify-unified-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'OTP verification failed');
}

/**
 * Resend unified OTP to sponsor after expiry.
 * @param {{ userId: number }} payload
 */
export async function resendUnifiedOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/resend-unified-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to resend OTP');
}

/**
 * Cancel pending unified OTP and revert pending photo/video edits.
 * @param {{ userId: number, restoreData?: object }} payload
 */
export async function cancelUnifiedOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/cancel-unified-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to cancel OTP');
}

/**
 * Delete the member's transformation collage photo, weights, and duration.
 * @param {{ userId: number }} payload
 */
export async function deleteTestimonialPhoto(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/delete-photo`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to delete transformation photo');
}

/**
 * Member: request mobile SMS OTP to allow Transformation on all upline coach websites.
 * @param {{ userId: number, websiteDisplayAgreed?: boolean }} payload
 */
export async function requestDisplayConsentOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/request-display-consent-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to send website display consent OTP');
}

/**
 * Member: verify display-consent OTP.
 * @param {{ userId: number, otp: string }} payload
 */
export async function verifyDisplayConsentOtp(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/verify-display-consent-otp`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Website display consent verification failed');
}

/**
 * Member: revoke website display consent (hide from all upline sites).
 * @param {{ userId: number }} payload
 */
export async function revokeDisplayConsent(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/revoke-display-consent`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to remove from websites');
}

/**
 * Coach: toggle heart/like on a Team Testimony member card for their Digital Portfolio.
 * @param {{ coachId: number, memberUserId: number, liked: boolean }} payload
 */
export async function togglePortfolioLike(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/portfolio-like`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to update portfolio like');
}

/**
 * Legacy coach health-issue update (API always rejects — members edit on Mine).
 * @param {{ coachId: number, userId: number, recoveredHealthIssues: string[] }} payload
 */
export async function updateMemberHealthIssues(payload) {
  const res = await CapacitorHttp.post({
    url: `${base()}/update-health-issues`,
    headers: { 'Content-Type': 'application/json' },
    data: payload,
  });
  return parseApiResponse(res, 'Failed to update health issue');
}
