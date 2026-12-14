/**
 * testimonials.service.js â€” Business logic for the testimonials feature.
 * Orchestrates validation â†’ permissions â†’ data â†’ side-effects (email).
 * Zero HTTP concerns.
 */
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import * as repo from './testimonials.repository.js';
import {
  hasCompletePhotoTestimonial,
  isPhotoPairComplete,
  resolveHealthIssueOtpChannel,
  shouldHydratePhotosFromProfile,
  shouldSendPhotoApprovalOtp,
  displayedPairNeedsAfterCopy,
  hasRealBeforePhoto,
} from './domain/photoCompleteness.rules.js';
import { shouldClearUnapprovedPhotosOnCancel } from './domain/cancelApprovalPhotos.rules.js';
import {
  previousEmailCardPaths,
  shouldShowPreviousNewEmailCards,
} from './domain/emailPreviousCard.rules.js';
import {
  isSelfApprovalAllowed,
  isSelfCoachLink,
  resolveOtpRecipientIds,
  toPositiveUserId,
} from './domain/otpRecipient.rules.js';
import {
  hydrateTestimonialPhotosFromProfile,
  syncTestimonialPathsToProfileSafe,
} from './profilePhotoSync.service.js';
import logger from '../../shared/lib/logger.js';
import { sendTransactionalMail } from '../../shared/lib/smtp-mail.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import {
  validateSubmitTestimonial,
  validateVerifyOtp,
  validateEditTestimonial,
  validateListForCoach,
  validateMyTestimonial,
  validateTestimonialDetail,
  validatePrepareVideoUpload,
  validateSubmitVideo,
  validateUploadVideoChunk,
  validateVerifyVideoOtp,
  validateVideoReport,
  validateTeamReport,
  validateSubmitAllEdits,
  validateVerifyUnifiedOtp,
  validateResendUnifiedOtp,
  validateCancelUnifiedOtp,
  validateDeleteTransformationPhoto,
  validateUpdateMemberHealthIssues,
  MAX_HEALTH_VIDEO_BYTES,
  MAX_BUSINESS_VIDEO_BYTES,
} from './testimonials.validators.js';
import {
  mapTestimonialsListLeanFields,
  filterTestimonialsListBySearch,
  filterTestimonialsListByHealthIssue,
  filterTestimonialsListByUpload,
  paginateTestimonialsList,
  paginateUploadPriorityTeam,
  orderRowsByTransformationPriority,
  countTestimonialsUploadLevels,
} from './domain/testimonials-list.pagination.js';
import { isInlineImageReference } from './domain/profileTransformationPhotos.seed.js';
import {
  bufferFromOptionalBase64,
  composeTransformationShareCardJpeg,
  isManualSinglePath,
  isShareAsCollagePair,
} from './domain/composeTransformationShareCard.js';
import { scheduleDeferredCoachDelivery } from './deferredCoachDelivery.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import {
  buildTestimonialCoachEmailHtml,
  buildTestimonialCoachEmailText,
  buildTestimonialCoachEmailSubject,
  buildVideoCoachEmailHtml,
  buildVideoCoachEmailText,
  buildVideoCoachEmailSubject,
  buildUnifiedSubmitEmailHtml,
  buildUnifiedSubmitEmailText,
  buildUnifiedSubmitEmailSubject,
} from './testimonialCoachEmail.template.js';
import {
  COACH_REJECTED_MARKER,
  buildCoachDecisionUrls,
  generateDecisionNonce,
  hashDecisionNonce,
  isDecisionTokenHash,
  isPendingDecisionHash,
  isRejectedDecisionHash,
  renderCoachDecisionHtml,
  verifyCoachDecisionToken,
} from './domain/coachDecision.rules.js';
import {
  requestApproval,
  cancelApproval,
  handleApprovalActionHttpRequest,
} from '../approvals/approval.service.js';
import { APPROVAL_TYPE_TESTIMONIAL } from '../approvals/workflows/testimonial.workflow.js';

// ─── Coach decision helpers ───────────────────────────────────────────────────

/** How long a coach verification link remains valid (product copy + expiry). */
export const TESTIMONIAL_OTP_VALIDITY_HOURS = 24;

function issueCoachDecision(hoursFromNow = TESTIMONIAL_OTP_VALIDITY_HOURS) {
  const nonce = generateDecisionNonce();
  const tokenHash = hashDecisionNonce(nonce);
  const expiresAtIst = otpExpiryIst(hoursFromNow);
  const expiresAtMs = Date.now() + hoursFromNow * 60 * 60 * 1000;
  return { nonce, tokenHash, expiresAtIst, expiresAtMs };
}

/**
 * Resolve who receives Transformation OTP email.
 * Coach/sponsor first; if none (top-level admin), fall back to co-coach partner.
 *
 * @param {number} userId
 * @returns {Promise<{
 *   userName: string|null,
 *   coachId: number|null,
 *   coachInfo: { email: string|null, name: string|null }|null,
 *   source: 'coach'|'co-coach'|null,
 * }|null>}
 */
const SELF_COACH_LINK_MESSAGE =
  'Your coach link points to your own account, so approval cannot be sent. Please ask admin to assign a different coach.';

async function resolveVerificationRecipient(userId) {
  const userInfo = await repo.findCoachIdForUser(userId);
  if (!userInfo) return null;

  // A self-linked CoachId is not a real sponsor: ignore it and look for a co-coach instead.
  const selfLinked = !isSelfApprovalAllowed() && isSelfCoachLink(userId, userInfo.coachId);
  const memberCoachId = selfLinked ? null : userInfo.coachId;

  let coCoachPartnerId = null;
  if (!toPositiveUserId(memberCoachId)) {
    coCoachPartnerId = await repo.findCoCoachPartnerId(userId);
  }

  const { recipientId, source } = resolveOtpRecipientIds({
    memberCoachId,
    coCoachPartnerId,
  });

  if (!recipientId) {
    return {
      userName: userInfo.userName ?? null,
      coachId: null,
      coachInfo: null,
      source: null,
      selfLinked,
    };
  }

  const coachInfo = await repo.findCoachEmail(recipientId);
  if (source === 'co-coach') {
    logger.info('[testimonials] OTP recipient fallback to co-coach', {
      userId,
      recipientId,
    });
  }
  return {
    userName: userInfo.userName ?? null,
    phoneNumber: userInfo.phoneNumber ?? null,
    coachId: recipientId,
    coachInfo: coachInfo ?? null,
    source,
  };
}

function requireVerificationRecipient(recipient, message) {
  if (!recipient?.coachId) {
    if (recipient?.selfLinked) throw new ValidationError(422, SELF_COACH_LINK_MESSAGE);
    throw new ValidationError(400, message);
  }
  return recipient;
}

function otpExpiryIst(hoursFromNow = TESTIMONIAL_OTP_VALIDITY_HOURS) {
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const expiresAt = new Date(now.getTime() + istOffset + hoursFromNow * 60 * 60 * 1000);
  return expiresAt.toISOString().replace('T', ' ').replace('Z', '').substring(0, 23);
}

/** Same clock convention as verifyUnifiedOtp / verifyOtp. */
function isOtpExpired(otpExpiresAt) {
  if (!otpExpiresAt) return true;
  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return istNow > new Date(otpExpiresAt);
}

function storagePath(userId, side, timestamp) {
  return `${userId}/${side}_${timestamp}.jpg`;
}

/** Inline CIDs for Before/After photos in the Transformation card email block. */
const BEFORE_PHOTO_CID = 'transformation-before@wellnessvalley';
const AFTER_PHOTO_CID = 'transformation-after@wellnessvalley';
const PREV_BEFORE_PHOTO_CID = 'transformation-before-prev@wellnessvalley';
const PREV_AFTER_PHOTO_CID = 'transformation-after-prev@wellnessvalley';
const SHARE_CARD_CID = 'transformation-card@wellnessvalley';
const PREV_SHARE_CARD_CID = 'transformation-card-prev@wellnessvalley';

/**
 * Resolve Before/After photo buffers for share-card compose + email thumbs.
 * Prefers submit base64, else downloads the storage path (same source for both).
 */
async function resolveShareCardPhotoBuffers(composeFromPhotos = null) {
  const beforePath = composeFromPhotos?.beforeImagePath;
  const afterPath = composeFromPhotos?.afterImagePath;
  if (
    (beforePath && repo.isVideoOnlyPlaceholder?.(beforePath))
    || (afterPath && repo.isVideoOnlyPlaceholder?.(afterPath))
  ) {
    return { beforeBuffer: null, afterBuffer: null };
  }

  let beforeBuffer = bufferFromOptionalBase64(composeFromPhotos?.beforeImageBase64);
  let afterBuffer = bufferFromOptionalBase64(composeFromPhotos?.afterImageBase64);
  const downloads = [];
  if (!beforeBuffer && beforePath) {
    downloads.push(
      repo.downloadBuffer(beforePath, { retries: 2 }).then((buf) => { beforeBuffer = buf; }),
    );
  }
  if (!afterBuffer && afterPath) {
    downloads.push(
      repo.downloadBuffer(afterPath, { retries: 2 }).then((buf) => { afterBuffer = buf; }),
    );
  }
  if (downloads.length) await Promise.all(downloads);
  return {
    beforeBuffer: beforeBuffer?.length ? beforeBuffer : null,
    afterBuffer: afterBuffer?.length ? afterBuffer : null,
  };
}

/**
 * Upload Transformation share card for coach email Previous | New compare.
 * Always composes from the same Before/After photo bytes the email thumbs use
 * (submit base64 or storage paths). Client capture is fallback only — it can
 * diverge from persisted paths and make "NEW" thumbs disagree with tap-preview.
 * Rotates the prior card to share_card_prev.jpg when it differs.
 *
 * @param {number} userId
 * @param {string|null|undefined} shareCardImageBase64 - client capture (fallback)
 * @param {{
 *   beforeImagePath?: string|null,
 *   afterImagePath?: string|null,
 *   beforeImageBase64?: string|null,
 *   afterImageBase64?: string|null,
 *   memberName?: string|null,
 *   beforeWeightKg?: number|null,
 *   afterWeightKg?: number|null,
 *   goalType?: string|null,
 *   durationText?: string|null,
 *   recoveredHealthIssues?: string[]|null,
 * }|null} [composeFromPhotos]
 * @returns {Promise<string|null>} storage path when uploaded
 */
async function uploadShareCardImage(userId, shareCardImageBase64, composeFromPhotos = null) {
  let newJpeg = null;

  const beforePath = composeFromPhotos?.beforeImagePath;
  const afterPath = composeFromPhotos?.afterImagePath;
  const canCompose = Boolean(
    (composeFromPhotos?.beforeImageBase64 || beforePath)
    && (composeFromPhotos?.afterImageBase64 || afterPath)
    && !(beforePath && repo.isVideoOnlyPlaceholder?.(beforePath))
    && !(afterPath && repo.isVideoOnlyPlaceholder?.(afterPath)),
  );

  // Prefer path/base64 compose so tap-preview matches NEW collage / Before|After card.
  if (canCompose) {
    try {
      const { beforeBuffer, afterBuffer } = await resolveShareCardPhotoBuffers(composeFromPhotos);
      if (beforeBuffer && afterBuffer) {
        const shareAsCollage = isShareAsCollagePair({
          beforeBuffer,
          afterBuffer,
          beforePath,
          afterPath,
          shareAsCollage: composeFromPhotos?.shareAsCollage,
        });
        newJpeg = await composeTransformationShareCardJpeg({
          beforeBuffer,
          afterBuffer,
          memberName: composeFromPhotos.memberName,
          beforeWeightKg: composeFromPhotos.beforeWeightKg,
          afterWeightKg: composeFromPhotos.afterWeightKg,
          goalType: composeFromPhotos.goalType,
          durationText: composeFromPhotos.durationText,
          recoveredHealthIssues: composeFromPhotos.recoveredHealthIssues,
          shareAsCollage,
        });
      }
    } catch (err) {
      logger.warn('[testimonials.service] Server share-card compose failed', {
        userId,
        message: err?.message || String(err),
      });
    }
  }

  if (!newJpeg?.length) {
    newJpeg = bufferFromOptionalBase64(shareCardImageBase64);
  }

  if (!newJpeg?.length) {
    logger.warn('[testimonials.service] No share card for email (compose and client capture both missing)', {
      userId,
      hadClientCapture: Boolean(shareCardImageBase64),
      canCompose,
    });
    return null;
  }

  const path = repo.shareCardStoragePath(userId);
  const prevPath = repo.previousShareCardStoragePath(userId);
  // Always rotate the prior full card → share_card_prev.jpg so Previous tap-preview
  // can open the last card, and cancel can restore it.
  try {
    const existing = await repo.downloadBuffer(path, { retries: 1 });
    if (existing?.length && !existing.equals(newJpeg)) {
      await repo.uploadBuffer(prevPath, existing, 'image/jpeg');
    }
  } catch {
    // No previous card yet — first upload.
  }
  await repo.uploadBuffer(path, newJpeg, 'image/jpeg');
  return path;
}

/**
 * After cancel/revert, restore share_card.jpg to match restored Before/After paths.
 * Prefer the archived previous card; otherwise recompose from restored photo paths.
 * Does not rotate current → prev (that would wipe the archive we are restoring from).
 */
async function restoreShareCardAfterCancel(userId, composeFromPhotos = null) {
  const path = repo.shareCardStoragePath(userId);
  const prevPath = repo.previousShareCardStoragePath(userId);
  try {
    const prev = await repo.downloadBuffer(prevPath, { retries: 1 });
    if (prev?.length > 2000) {
      await repo.uploadBuffer(path, prev, 'image/jpeg');
      return true;
    }
  } catch {
    // No archive — try compose below.
  }

  if (!composeFromPhotos?.beforeImagePath || !composeFromPhotos?.afterImagePath) {
    return false;
  }
  try {
    const { beforeBuffer, afterBuffer } = await resolveShareCardPhotoBuffers(composeFromPhotos);
    if (!beforeBuffer || !afterBuffer) return false;
    const jpeg = await composeTransformationShareCardJpeg({
      beforeBuffer,
      afterBuffer,
      memberName: composeFromPhotos.memberName,
      beforeWeightKg: composeFromPhotos.beforeWeightKg,
      afterWeightKg: composeFromPhotos.afterWeightKg,
      goalType: composeFromPhotos.goalType,
      durationText: composeFromPhotos.durationText,
      shareAsCollage: isShareAsCollagePair({
        beforeBuffer,
        afterBuffer,
        beforePath: composeFromPhotos.beforeImagePath,
        afterPath: composeFromPhotos.afterImagePath,
        shareAsCollage: composeFromPhotos.shareAsCollage,
      }),
      recoveredHealthIssues: composeFromPhotos.recoveredHealthIssues,
    });
    if (!jpeg?.length) return false;
    await repo.uploadBuffer(path, jpeg, 'image/jpeg');
    return true;
  } catch (err) {
    logger.warn('[testimonials.service] Could not restore share card after cancel', {
      userId,
      message: err?.message || String(err),
    });
    return false;
  }
}

/**
 * Load a storage photo as an inline email attachment (Gmail-safe).
 * @param {string|null|undefined} path
 * @param {string} cid
 * @param {string} filename
 * @returns {Promise<{ cid: string, content: Buffer, filename: string, contentType: string, contentDisposition: string }|null>}
 */
async function loadPhotoEmailAttachment(path, cid, filename) {
  if (!path || repo.isVideoOnlyPlaceholder?.(path)) return null;
  try {
    const content = await repo.downloadBuffer(path, { retries: 2 });
    if (!content?.length) return null;
    return {
      cid,
      content,
      filename,
      contentType: 'image/jpeg',
      contentDisposition: 'inline',
    };
  } catch (err) {
    logger.info('[testimonials.service] Photo not available for email CID', {
      path,
      message: err?.message || String(err),
    });
    return null;
  }
}

/**
 * Resolve Before/After src for an email Transformation card.
 * Prefer inline CID attachments so left/right always show the uploaded photos.
 * @param {string|null|undefined} beforeImagePath
 * @param {string|null|undefined} afterImagePath
 * @param {{ beforeCid?: string, afterCid?: string, beforeFile?: string, afterFile?: string }} [ids]
 * @returns {Promise<{ beforeSrc: string|null, afterSrc: string|null, attachments: object[] }>}
 */
async function resolveTransformationCardEmailPhotos(beforeImagePath, afterImagePath, ids = {}) {
  const beforeCid = ids.beforeCid || BEFORE_PHOTO_CID;
  const afterCid = ids.afterCid || AFTER_PHOTO_CID;
  const beforeFile = ids.beforeFile || 'before.jpg';
  const afterFile = ids.afterFile || 'after.jpg';
  const [beforeAtt, afterAtt, beforeSigned, afterSigned] = await Promise.all([
    loadPhotoEmailAttachment(beforeImagePath, beforeCid, beforeFile),
    loadPhotoEmailAttachment(afterImagePath, afterCid, afterFile),
    beforeImagePath ? repo.getEmailSignedUrl(beforeImagePath) : Promise.resolve(null),
    afterImagePath ? repo.getEmailSignedUrl(afterImagePath) : Promise.resolve(null),
  ]);
  const attachments = [beforeAtt, afterAtt].filter(Boolean);
  return {
    beforeSrc: beforeAtt ? `cid:${beforeCid}` : beforeSigned,
    afterSrc: afterAtt ? `cid:${afterCid}` : afterSigned,
    attachments,
  };
}

function healthIssuesEqual(left, right) {
  const normalize = (value) => (
    (Array.isArray(value) ? value : [])
      .map((item) => String(item ?? '').trim().toLowerCase())
      .filter(Boolean)
      .sort()
      .join('|')
  );
  return normalize(left) === normalize(right);
}

/**
 * Dedupe a health-issue list (case-insensitive). Does not merge with prior DB values.
 * Clients send the full current selection (DiseaseMultiSelect / draftIssues), so
 * removals must replace — not union — or deleted issues keep reappearing.
 */
function normalizeHealthIssuesList(list) {
  const seen = new Set();
  const result = [];
  for (const item of (Array.isArray(list) ? list : [])) {
    const label = String(item || '').trim();
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(label);
  }
  return result;
}

async function sendHealthIssueOtpEmail({
  channel,
  existing,
  coachInfo,
  userInfo,
  recoveredHealthIssues,
  saveUpdates,
}) {
  const decision = issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS);
  const targetUserId = existing.user_id ?? userInfo?.userId;

  if (channel === 'photo') {
    saveUpdates.status = 'pending';
    saveUpdates.verifiedAt = null;
    saveUpdates.otpHash = decision.tokenHash;
    saveUpdates.otpExpiresAt = decision.expiresAtIst;

    await repo.updateTestimonial(existing.id, saveUpdates);
    const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
      userId: targetUserId,
      testimonialId: existing.id,
      nonce: decision.nonce,
      channel: 'photo',
      expiresAtMs: decision.expiresAtMs,
    });

    scheduleDeferredCoachDelivery('health-issue photo approval email', () => sendCoachEmail({
      coachId: userInfo?.coachId ?? null,
      coachName: coachInfo.name ?? '',
      testimonialId: existing.id,
      coachEmail: coachInfo.email,
      memberName: userInfo.userName,
      memberPhone: userInfo.phoneNumber,
      goalType: existing.goal_type,
      beforeWeight: existing.before_weight_kg,
      afterWeight: existing.after_weight_kg,
      durationText: existing.duration_text,
      approveUrl,
      rejectUrl,
      beforeImagePath: existing.before_image_path,
      afterImagePath: existing.after_image_path,
      recoveredHealthIssues,
      userId: targetUserId ?? null,
    }));

    return 'Health issues updated. Your coach will receive an email with Approve and Reject buttons.';
  }

  await repo.updateTestimonial(existing.id, saveUpdates);
  await repo.updateTestimonialVideos(existing.id, {
    videoStatus: 'pending',
    videoOtpHash: decision.tokenHash,
    videoOtpExpiresAt: decision.expiresAtIst,
    videoVerifiedAt: null,
  });
  const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
    userId: targetUserId,
    testimonialId: existing.id,
    nonce: decision.nonce,
    channel: 'video',
    expiresAtMs: decision.expiresAtMs,
  });

  scheduleDeferredCoachDelivery('health-issue video approval email', () => sendVideoCoachEmail({
    userId: targetUserId,
    testimonialId: existing.id,
    coachId: userInfo?.coachId ?? null,
    coachName: coachInfo.name ?? '',
    coachEmail: coachInfo.email,
    memberName: userInfo.userName,
    memberPhone: userInfo.phoneNumber,
    approveUrl,
    rejectUrl,
    healthVideoPath: existing.health_video_path ?? null,
    businessVideoPath: existing.business_video_path ?? null,
    recoveredHealthIssues,
  }));

  return 'Health issues updated. Your coach will receive an email with Approve and Reject buttons.';
}

async function resolveDisplayImageUrl(path) {
  if (!path) return null;
  if (isInlineImageReference(path)) return path;
  return repo.getSignedUrl(path);
}

const SHARE_AS_COLLAGE_CACHE_MAX = 500;
const shareAsCollageCache = new Map();

const COACH_LIST_CACHE_TTL_MS = 30 * 1000;
const COACH_LIST_CACHE_MAX = 100;
const coachListCache = new Map();

/**
 * Invalidate cached coach testimonial list rows after any mutation.
 * @param {number|string|null} [coachId]
 */
export function bustCoachTestimonialsListCache(coachId) {
  if (coachId == null) {
    coachListCache.clear();
    return;
  }
  const prefix = `${Number(coachId)}:`;
  for (const key of coachListCache.keys()) {
    if (key.startsWith(prefix)) coachListCache.delete(key);
  }
}

async function resolveRowShareAsCollage(beforePath, afterPath) {
  if (!beforePath || !afterPath) return false;
  if (repo.isVideoOnlyPlaceholder(beforePath) || repo.isVideoOnlyPlaceholder(afterPath)) return false;
  if (/(?:^|\/)manual_/i.test(beforePath) || /(?:^|\/)manual_/i.test(afterPath)) return false;
  if (isShareAsCollagePair({ beforePath, afterPath })) return true;
  if (isInlineImageReference(beforePath) || isInlineImageReference(afterPath)) {
    return beforePath === afterPath;
  }
  const cacheKey = `${beforePath}::${afterPath}`;
  if (shareAsCollageCache.has(cacheKey)) {
    return shareAsCollageCache.get(cacheKey);
  }
  try {
    const [beforeBuffer, afterBuffer] = await Promise.all([
      repo.downloadBuffer(beforePath, { retries: 1 }),
      repo.downloadBuffer(afterPath, { retries: 1 }),
    ]);
    const result = isShareAsCollagePair({ beforeBuffer, afterBuffer, beforePath, afterPath });
    if (shareAsCollageCache.size >= SHARE_AS_COLLAGE_CACHE_MAX) {
      const oldestKey = shareAsCollageCache.keys().next().value;
      if (oldestKey !== undefined) shareAsCollageCache.delete(oldestKey);
    }
    shareAsCollageCache.set(cacheKey, result);
    return result;
  } catch {
    return false;
  }
}

/**
 * Build API testimonial payload with signed photo/video URLs.
 * Video-only rows (placeholder before image) still return video URLs when present.
 * @param {object|null} testimonial
 * @param {{ includeVideos?: boolean }} [opts]
 */
async function enrichTestimonialForDisplay(testimonial, opts = {}) {
  if (!testimonial) return null;
  const includeVideos = opts.includeVideos !== false;

  const videoOnly = repo.isVideoOnlyPlaceholder(testimonial.before_image_path);
  const hasVideos = !!(testimonial.health_video_path || testimonial.business_video_path);

  if (videoOnly && !hasVideos) return null;

  const [beforeUrl, afterUrl, healthVideoUrl, businessVideoUrl, shareAsCollage] = await Promise.all([
    videoOnly ? Promise.resolve(null) : resolveDisplayImageUrl(testimonial.before_image_path),
    videoOnly ? Promise.resolve(null) : resolveDisplayImageUrl(testimonial.after_image_path),
    includeVideos && testimonial.health_video_path
      ? repo.getSignedUrl(testimonial.health_video_path)
      : Promise.resolve(null),
    includeVideos && testimonial.business_video_path
      ? repo.getSignedUrl(testimonial.business_video_path)
      : Promise.resolve(null),
    videoOnly
      ? Promise.resolve(false)
      : resolveRowShareAsCollage(testimonial.before_image_path, testimonial.after_image_path),
  ]);

  const photoRejected = isRejectedDecisionHash(testimonial.otp_hash);
  const videoRejected = isRejectedDecisionHash(testimonial.video_otp_hash);
  const effectiveStatus = photoRejected ? 'rejected' : testimonial.status;
  const effectiveVideoStatus = videoRejected ? 'rejected' : (testimonial.video_status ?? 'none');
  const pendingApproval = isPendingDecisionHash(testimonial.otp_hash)
    && (effectiveStatus === 'pending' || effectiveVideoStatus === 'pending');

  return {
    id: testimonial.id,
    beforeWeightKg: videoOnly ? null : testimonial.before_weight_kg,
    afterWeightKg: videoOnly ? null : testimonial.after_weight_kg,
    goalType: videoOnly ? null : testimonial.goal_type,
    durationText: videoOnly ? null : testimonial.duration_text,
    status: effectiveStatus,
    verifiedAt: testimonial.verified_at,
    createdAt: testimonial.created_at,
    updatedAt: testimonial.updated_at,
    beforeImageUrl: beforeUrl,
    afterImageUrl: afterUrl,
    beforeImagePath: testimonial.before_image_path ?? null,
    afterImagePath: testimonial.after_image_path ?? null,
    shareAsCollage,
    healthVideoPath: testimonial.health_video_path ?? null,
    businessVideoPath: testimonial.business_video_path ?? null,
    healthVideoUrl: healthVideoUrl,
    businessVideoUrl: businessVideoUrl,
    videoStatus: effectiveVideoStatus,
    videoVerifiedAt: testimonial.video_verified_at ?? null,
    coachRejected: photoRejected,
    videoCoachRejected: videoRejected,
    recoveredHealthIssues: testimonial.recovered_health_issues ?? [],
    websiteDisplayAgreed: testimonial.website_display_agreed === true
      || testimonial.website_display_agreed === 1,
    websiteDisplayConsentAt: testimonial.website_display_consent_at ?? null,
    websiteDisplayConsentRevokedAt: testimonial.website_display_consent_revoked_at ?? null,
    // Approval metadata for member UI (never expose hash).
    otpExpiresAt: pendingApproval ? (testimonial.otp_expires_at ?? null) : null,
    otpExpired: pendingApproval
      ? isOtpExpired(testimonial.otp_expires_at)
      : false,
    otpValidityHours: TESTIMONIAL_OTP_VALIDITY_HOURS,
    hasPendingOtp: pendingApproval,
    // Alias kept for older clients that read otpPending.
    otpPending: pendingApproval,
    approvalMethod: isDecisionTokenHash(testimonial.otp_hash) ? 'email_buttons' : 'otp',
  };
}

async function sendCoachEmail({
  coachEmail,
  coachName = '',
  coachId = null,
  testimonialId = null,
  memberName,
  goalType,
  beforeWeight,
  afterWeight,
  durationText,
  approveUrl = '',
  rejectUrl = '',
  beforeImagePath,
  afterImagePath,
  recoveredHealthIssues,
  userId = null,
}) {
  void userId;
  const cardPhotos = await resolveTransformationCardEmailPhotos(beforeImagePath, afterImagePath);

  const baseEmailParams = {
    memberName,
    goalType,
    beforeWeight,
    afterWeight,
    durationText,
    approveUrl,
    rejectUrl,
    beforeUrl: cardPhotos.beforeSrc,
    afterUrl: cardPhotos.afterSrc,
    recoveredHealthIssues: recoveredHealthIssues ?? [],
    shareCardSrc: null,
  };

  let resolvedTestimonialId = testimonialId;
  let resolvedCoachId = coachId;
  if (userId != null && resolvedTestimonialId == null) {
    const existingRow = await repo.findByUserId(userId).catch(() => null);
    resolvedTestimonialId = existingRow?.id ?? null;
    if (resolvedCoachId == null) resolvedCoachId = existingRow?.coach_id ?? null;
  }

  await dispatchCentralTestimonialMail({
    userId,
    testimonialId: resolvedTestimonialId,
    coachId: resolvedCoachId,
    coachEmail,
    coachName,
    memberName,
    channel: 'photo',
    attachments: cardPhotos.attachments,
    buildEmail: ({ approveUrl: centralApprove, rejectUrl: centralReject }) => {
      const emailParams = {
        ...baseEmailParams,
        approveUrl: centralApprove || approveUrl,
        rejectUrl: centralReject || rejectUrl,
      };
      return {
        subject: buildTestimonialCoachEmailSubject({ memberName }),
        text: buildTestimonialCoachEmailText(emailParams),
        html: buildTestimonialCoachEmailHtml(emailParams),
      };
    },
  });

  logger.info('[testimonials.service] Coach email dispatched', {
    coachEmail,
    memberName,
    hasBeforePhoto: Boolean(cardPhotos.beforeSrc),
    hasAfterPhoto: Boolean(cardPhotos.afterSrc),
  });
}

// â”€â”€â”€ Service functions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Submit a new testimonial (or update an existing one) for a member.
 * If no after photo is provided â†’ status: 'incomplete' (no email sent).
 * If after photo is present    â†’ status: 'pending'    (email + OTP sent to coach).
 */
export async function submitTestimonial(rawBody) {
  const payload = validateSubmitTestimonial(rawBody);

  logger.info('[testimonials] submit', { userId: payload.userId, hasAfter: payload.hasAfter });

  const recipient = requireVerificationRecipient(
    await resolveVerificationRecipient(payload.userId),
    'User has no coach or co-coach assigned. Cannot submit testimonial.',
  );
  const userInfo = { coachId: recipient.coachId, userName: recipient.userName, phoneNumber: recipient.phoneNumber };

  const ts = Date.now();
  const isCollageUpload = Boolean(
    payload.hasAfter
    && payload.beforeImageBase64
    && payload.afterImageBase64
    && payload.beforeImageBase64 === payload.afterImageBase64,
  );
  const beforePath = storagePath(payload.userId, isCollageUpload ? 'collage_before' : 'before', ts);

  await repo.uploadImage(payload.beforeImageBase64, beforePath);

  let afterPath = null;
  if (payload.hasAfter) {
    afterPath = storagePath(payload.userId, isCollageUpload ? 'collage_after' : 'after', ts);
    await repo.uploadImage(payload.afterImageBase64, afterPath);
  }

  await syncTestimonialPathsToProfileSafe({
    userId: payload.userId,
    beforeImagePath: beforePath,
    afterImagePath: afterPath,
  });

  // Generate coach decision token only when after photo is present (complete submission)
  const decision = payload.hasAfter ? issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS) : null;
  const otpHash = decision ? decision.tokenHash : null;
  const otpExpiry = decision ? decision.expiresAtIst : null;

  const newStatus = payload.hasAfter ? 'pending' : 'incomplete';
  const existing = await repo.findByUserId(payload.userId);

  let row;
  const rowData = {
    beforeImagePath: beforePath,
    beforeWeightKg: payload.beforeWeightKg,
    goalType: payload.goalType,
    durationText: payload.durationText,
    status: newStatus,
    otpHash,
    otpExpiresAt: otpExpiry,
    verifiedAt: null,
    recoveredHealthIssues: payload.recoveredHealthIssues ?? [],
    // Checkbox intent only — consent_at is set after member email OTP.
    websiteDisplayAgreed: payload.websiteDisplayAgreed === true,
    ...(afterPath ? { afterImagePath: afterPath, afterWeightKg: payload.afterWeightKg } : {}),
  };

  if (existing) {
    row = await repo.updateTestimonial(existing.id, rowData);
  } else {
    row = await repo.insertTestimonial({
      userId: payload.userId,
      coachId: userInfo.coachId,
      // After stays empty until a separate Transformation After is uploaded.
      afterImagePath: afterPath ?? repo.videoOnlyPlaceholderPath(payload.userId),
      afterWeightKg: payload.afterWeightKg ?? payload.beforeWeightKg,
      ...rowData,
    });
  }

  // Share card + coach email must not block OTP UI — schedule after DB commit.
  if (payload.hasAfter) {
    const coachInfo = recipient.coachInfo;
    scheduleDeferredCoachDelivery('submit share-card + coach email', async () => {
      try {
        await uploadShareCardImage(payload.userId, payload.shareCardImageBase64, {
          beforeImagePath: beforePath,
          afterImagePath: afterPath,
          beforeImageBase64: payload.beforeImageBase64,
          afterImageBase64: payload.afterImageBase64,
          memberName: userInfo.userName,
          beforeWeightKg: payload.beforeWeightKg,
          afterWeightKg: payload.afterWeightKg,
          goalType: payload.goalType,
          durationText: payload.durationText,
          recoveredHealthIssues: payload.recoveredHealthIssues,
        });
      } catch (err) {
        logger.warn('[testimonials.service] Submit share card failed; continuing with OTP email', {
          userId: payload.userId,
          message: err?.message || String(err),
        });
      }
      if (coachInfo?.email && decision) {
        const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
          userId: payload.userId,
          testimonialId: row.id,
          nonce: decision.nonce,
          channel: 'photo',
          expiresAtMs: decision.expiresAtMs,
        });
        await sendCoachEmail({
          coachId: userInfo.coachId,
          testimonialId: row.id,
          coachEmail: coachInfo.email,
          coachName: coachInfo.name,
          memberName: userInfo.userName,
          goalType: payload.goalType,
          beforeWeight: payload.beforeWeightKg,
          afterWeight: payload.afterWeightKg,
          durationText: payload.durationText,
          approveUrl,
          rejectUrl,
          beforeImagePath: beforePath,
          afterImagePath: afterPath,
          recoveredHealthIssues: payload.recoveredHealthIssues,
          userId: payload.userId,
        });
      }
    });
  }

  const message = payload.hasAfter
    ? 'Testimonial submitted! Your coach will receive an email with Approve and Reject buttons.'
    : 'Before photo saved! Come back later to add your after photo and complete your testimonial.';

  return {
    httpStatus: 200,
    body: {
      success: true,
      message,
      testimonialId: row.id,
      status: newStatus,
      ...(payload.hasAfter ? { otpSent: true } : {}),
    },
  };
}

/**
 * Coach verifies the testimonial using the emailed OTP.
 */
export async function verifyOtp(rawBody) {
  const { testimonialId, otp } = validateVerifyOtp(rawBody);

  const row = await repo.findById(testimonialId);
  if (!row) throw new ValidationError(404, 'Testimonial not found');
  if (row.status === 'incomplete') throw new ValidationError(422, 'Testimonial is incomplete â€” after photo not yet added');
  if (row.status === 'verified') throw new ValidationError(409, 'This testimonial is already verified');

  if (!row.otp_hash) throw new ValidationError(422, 'No OTP is set for this testimonial');
  if (isDecisionTokenHash(row.otp_hash)) {
    throw new ValidationError(422, 'Approval is handled directly via the Approve / Reject button in your coach email.');
  }

  // Check expiry (IST string comparison is safe since both are IST)
  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const expiry = new Date(row.otp_expires_at);
  if (istNow > expiry) throw new ValidationError(422, 'OTP has expired. Ask the member to re-submit their testimonial.');

  const valid = await bcrypt.compare(otp, row.otp_hash);
  if (!valid) throw new ValidationError(422, 'Invalid OTP');

  const verifiedAt = nowUtc();
  await repo.updateTestimonial(testimonialId, { status: 'verified', verifiedAt, otpHash: null });

  try {
    const { bustPortfolioTeamMediaCache } = await import(
      '../coach-portfolio/api/public-team-media.service.js'
    );
    bustCoachTestimonialsListCache(row.coach_id);
    bustPortfolioTeamMediaCache(row.coach_id);
  } catch {
    /* non-fatal — public site cache refresh */
  }

  try {
    const { maybeAutoSendDisplayConsentOtp } = await import('./websiteDisplayConsent.service.js');
    const latest = await repo.findById(testimonialId);
    await maybeAutoSendDisplayConsentOtp(latest || { ...row, status: 'verified' });
  } catch {
    /* non-fatal — member display-consent OTP */
  }

  return {
    httpStatus: 200,
    body: { success: true, message: 'Testimonial verified successfully.' },
  };
}

/**
 * Member edits their testimonial â€” resets to pending and re-emails coach.
 */
export async function editTestimonial(rawBody) {
  const payload = validateEditTestimonial(rawBody);

  const existing = await repo.findByUserId(payload.userId);
  if (!existing) throw new ValidationError(404, 'No testimonial found for this user');

  const recipient = await resolveVerificationRecipient(payload.userId);
  const userInfo = recipient
    ? { coachId: recipient.coachId, userName: recipient.userName, phoneNumber: recipient.phoneNumber }
    : null;
  const coachInfo = recipient?.coachInfo ?? null;

  const updates = {};
  const ts = Date.now();

  if (payload.beforeImageBase64) {
    const beforePath = storagePath(payload.userId, 'before', ts);
    await repo.uploadImage(payload.beforeImageBase64, beforePath);
    updates.beforeImagePath = beforePath;
  }
  if (payload.afterImageBase64) {
    const afterPath = storagePath(payload.userId, 'after', ts);
    await repo.uploadImage(payload.afterImageBase64, afterPath);
    updates.afterImagePath = afterPath;
  }

  if (updates.beforeImagePath || updates.afterImagePath) {
    await syncTestimonialPathsToProfileSafe({
      userId: payload.userId,
      beforeImagePath: updates.beforeImagePath || null,
      afterImagePath: updates.afterImagePath || null,
    });
  }

  if (payload.beforeWeightKg !== undefined) updates.beforeWeightKg = payload.beforeWeightKg;
  if (payload.afterWeightKg !== undefined) updates.afterWeightKg = payload.afterWeightKg;
  if (payload.goalType !== undefined) updates.goalType = payload.goalType;
  if (payload.durationText !== undefined) updates.durationText = payload.durationText;
  if (payload.recoveredHealthIssues !== undefined) {
    // Full list from client — replace so removals persist
    updates.recoveredHealthIssues = normalizeHealthIssuesList(payload.recoveredHealthIssues);
  }

  const requiresReverification = [
    'beforeImagePath',
    'afterImagePath',
    'beforeWeightKg',
    'afterWeightKg',
    'goalType',
    'durationText',
  ].some((field) => updates[field] !== undefined);

  const resolvedHealthIssues = updates.recoveredHealthIssues !== undefined
    ? updates.recoveredHealthIssues
    : (existing.recovered_health_issues ?? []);

  // Health-only edits: shared list for photo + video. Resend coach OTP with the latest entry.
  if (!requiresReverification) {
    const issuesChanged = payload.recoveredHealthIssues !== undefined
      && !healthIssuesEqual(resolvedHealthIssues, existing.recovered_health_issues);

    const otpChannel = issuesChanged ? resolveHealthIssueOtpChannel(existing) : null;
    const saveUpdates = { ...updates };
    let message = 'Health issues saved successfully.';

    if (issuesChanged && otpChannel && coachInfo?.email && userInfo?.userName) {
      message = await sendHealthIssueOtpEmail({
        channel: otpChannel,
        existing,
        coachInfo,
        userInfo,
        recoveredHealthIssues: resolvedHealthIssues,
        saveUpdates,
      });
    } else {
      await repo.updateTestimonial(existing.id, saveUpdates);
    }

    return {
      httpStatus: 200,
      body: {
        success: true,
        message,
        testimonialId: existing.id,
        status: otpChannel === 'photo' ? 'pending' : existing.status,
        otpChannel: otpChannel ?? undefined,
        videoStatus: otpChannel === 'video' ? 'pending' : (existing.video_status ?? 'none'),
      },
    };
  }

  // Determine if this request is submitting / changing the after photo
  const includesAfterPhoto = !!payload.afterImageBase64 || updates.afterImagePath !== undefined;

  // Before-only or metadata-only edit — no coach OTP, no health-issue gate here.
  if (requiresReverification && !includesAfterPhoto) {
    const hasCompleteAfter = existing.status !== 'incomplete'
      && existing.after_image_path
      && existing.after_image_path !== existing.before_image_path
      && !repo.isVideoOnlyPlaceholder(existing.after_image_path);

    if (!hasCompleteAfter) {
      updates.status = 'incomplete';
      updates.verifiedAt = null;
    } else if (existing.status === 'verified') {
      // Content changed on an approved card — revoke share until coach re-approves.
      updates.status = 'pending';
      updates.verifiedAt = null;
    }

    await repo.updateTestimonial(existing.id, updates);

    return {
      httpStatus: 200,
      body: {
        success: true,
        message: hasCompleteAfter
          ? (existing.status === 'verified'
            ? 'Before photo details updated. Submit for coach approval before sharing again.'
            : 'Before photo details updated.')
          : 'Before photo updated. Add your after photo when you\'re ready to complete your testimonial.',
        testimonialId: existing.id,
        status: updates.status ?? existing.status,
      },
    };
  }

  // After photo is part of this update — full verification path
  const afterPathNow = updates.afterImagePath ?? existing.after_image_path;
  const hasRealAfterPhoto = !!updates.afterImagePath
    || (
      existing.status !== 'incomplete'
      && existing.after_image_path
      && existing.after_image_path !== existing.before_image_path
      && !repo.isVideoOnlyPlaceholder(existing.after_image_path)
    );
  const isNowComplete = hasRealAfterPhoto;
  const afterWeightNow = updates.afterWeightKg ?? existing.after_weight_kg;

  if (isNowComplete) {
    // Full testimonial — reset to pending and issue new coach decision links
    const decision = issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS);
    updates.status = 'pending';
    updates.otpHash = decision.tokenHash;
    updates.otpExpiresAt = decision.expiresAtIst;
    updates.verifiedAt = null;

    await repo.updateTestimonial(existing.id, updates);

    if (coachInfo?.email && userInfo?.userName) {
      const currentBeforePath = updates.beforeImagePath ?? existing.before_image_path;
      const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
        userId: payload.userId,
        testimonialId: existing.id,
        nonce: decision.nonce,
        channel: 'photo',
        expiresAtMs: decision.expiresAtMs,
      });
      scheduleDeferredCoachDelivery('edit share-card + coach email', async () => {
        try {
          await uploadShareCardImage(payload.userId, payload.shareCardImageBase64, {
            beforeImagePath: currentBeforePath,
            afterImagePath: afterPathNow,
            beforeImageBase64: payload.beforeImageBase64,
            afterImageBase64: payload.afterImageBase64,
            memberName: userInfo.userName,
            beforeWeightKg: updates.beforeWeightKg ?? existing.before_weight_kg,
            afterWeightKg: afterWeightNow,
            goalType: updates.goalType ?? existing.goal_type,
            durationText: updates.durationText ?? existing.duration_text,
            recoveredHealthIssues: resolvedHealthIssues,
          });
        } catch (err) {
          logger.warn('[testimonials.service] Edit share card failed; continuing with coach email', {
            userId: payload.userId,
            message: err?.message || String(err),
          });
        }
        await sendCoachEmail({
          coachId: userInfo.coachId,
          testimonialId: existing.id,
          coachEmail: coachInfo.email,
          coachName: coachInfo.name,
          memberName: userInfo.userName,
          goalType: updates.goalType ?? existing.goal_type,
          beforeWeight: updates.beforeWeightKg ?? existing.before_weight_kg,
          afterWeight: afterWeightNow,
          durationText: updates.durationText ?? existing.duration_text,
          approveUrl,
          rejectUrl,
          beforeImagePath: currentBeforePath,
          afterImagePath: afterPathNow,
          recoveredHealthIssues: resolvedHealthIssues,
          userId: payload.userId,
        });
      });
    }

    return {
      httpStatus: 200,
      body: {
        success: true,
        message: 'Testimonial updated! Your coach will receive an email with Approve and Reject buttons.',
        testimonialId: existing.id,
        status: 'pending',
        otpSent: true,
      },
    };
  }

  // Still incomplete — after photo not yet in this flow (should not reach here after before-only branch)
  updates.status = 'incomplete';
  await repo.updateTestimonial(existing.id, updates);

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Before photo updated. Add your after photo when you\'re ready to complete your testimonial.',
      testimonialId: existing.id,
      status: 'incomplete',
    },
  };
}

/**
 * Fetch a member's own testimonial with signed image and video URLs.
 */
export async function getMyTestimonial(rawQuery) {
  const { userId } = validateMyTestimonial(rawQuery);
  const row = await repo.findByUserId(userId);
  if (!row) {
    return { httpStatus: 200, body: { success: true, data: null } };
  }

  const data = await enrichTestimonialForDisplay(row);
  let sponsorName = null;
  try {
    const recipient = await resolveVerificationRecipient(userId);
    if (recipient?.coachId) {
      sponsorName = recipient.coachInfo?.name ? String(recipient.coachInfo.name).trim() : null;
    }
  } catch (err) {
    logger.warn('[testimonials] sponsor name lookup failed', { userId, message: err?.message });
  }
  if (data) data.sponsorName = sponsorName;

  return {
    httpStatus: 200,
    body: { success: true, data },
  };
}

/**
 * Fetch a member's own result-video status (independent of photo testimonial).
 */
export async function getMyVideoTestimonial(rawQuery) {
  const { userId } = validateMyTestimonial(rawQuery);
  const row = await repo.findByUserId(userId);
  if (!row) {
    return { httpStatus: 200, body: { success: true, data: null } };
  }

  const videoStatus = isRejectedDecisionHash(row.video_otp_hash)
    ? 'rejected'
    : (row.video_status ?? 'none');
  if (videoStatus === 'none' && !row.health_video_path && !row.business_video_path) {
    return { httpStatus: 200, body: { success: true, data: null } };
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      data: {
        testimonialId: row.id,
        videoStatus,
        videoCoachRejected: isRejectedDecisionHash(row.video_otp_hash),
        hasHealthVideo: !!row.health_video_path,
        hasBusinessVideo: !!row.business_video_path,
        videoVerifiedAt: row.video_verified_at ?? null,
        recoveredHealthIssues: row.recovered_health_issues ?? [],
      },
    },
  };
}

/**
 * Coach toggles heart/like on a Team Testimony member card for their Digital Portfolio.
 * @param {{ coachId?: number|string, memberUserId?: number|string, liked?: boolean }} rawBody
 */
export async function togglePortfolioTestimonialLike(rawBody = {}) {
  const coachId = Number(rawBody.coachId);
  const memberUserId = Number(rawBody.memberUserId);
  const liked = rawBody.liked === true || rawBody.liked === 'true' || rawBody.liked === 1;
  if (!Number.isFinite(coachId) || coachId <= 0) {
    throw new ValidationError(400, 'Invalid coachId');
  }
  if (!Number.isFinite(memberUserId) || memberUserId <= 0) {
    throw new ValidationError(400, 'Invalid memberUserId');
  }
  const result = await repo.setPortfolioTestimonialLike(coachId, memberUserId, liked);
  bustCoachTestimonialsListCache(coachId);
  try {
    const { bustPortfolioTeamMediaCache } = await import(
      '../coach-portfolio/api/public-team-media.service.js'
    );
    bustPortfolioTeamMediaCache(coachId);
  } catch {
    /* non-fatal — public site cache refresh */
  }
  return {
    httpStatus: 200,
    body: {
      success: true,
      coachId,
      memberUserId,
      liked: result.liked,
    },
  };
}

/**
 * Paginated lean team list for a coach.
 * Signs thumbnail URLs only for the current page (not the full hierarchy).
 * No Base64. No full video URLs — use getTestimonialDetail for media.
 */
export async function listForCoach(rawQuery) {
  const apiStarted = Date.now();
  const { coachId, scope, page, limit, search, healthIssue, uploadFilter, order } = validateListForCoach(rawQuery);

  const sqlStarted = Date.now();
  const listCacheKey = `${Number(coachId)}:${scope}`;
  const cachedEntry = coachListCache.get(listCacheKey);
  const nowMs = Date.now();
  let rows;
  let listCacheHit = false;
  if (cachedEntry && cachedEntry.expiresAt > nowMs) {
    rows = cachedEntry.rows;
    listCacheHit = true;
  } else {
    rows = await repo.listForCoach(coachId, scope);
    if (coachListCache.size >= COACH_LIST_CACHE_MAX) {
      const oldestKey = coachListCache.keys().next().value;
      if (oldestKey !== undefined) coachListCache.delete(oldestKey);
    }
    coachListCache.set(listCacheKey, { rows, expiresAt: Date.now() + COACH_LIST_CACHE_TTL_MS });
  }
  const sqlMs = Date.now() - sqlStarted;
  let queryCount = listCacheHit ? 0 : 2; // hierarchy context + testimonials batch (best-effort)

  // Map to lean fields (paths only) before filter/paginate — no signed URLs yet.
  const leanJoined = rows.map((row) => {
    const lean = mapTestimonialsListLeanFields(row);
    return {
      ...lean,
      user: { UserId: lean.userId, UserName: lean.userName, userName: lean.userName },
      testimonialRaw: row.testimonial,
      uploadLevel: lean.uploadLevel,
      teamBand: row.teamBand || null,
    };
  });

  const useUploadPriority = order === 'upload-priority' && scope === 'team';
  let coCoachSource = null;
  let listSource = leanJoined;
  if (useUploadPriority) {
    const coCoachId = await repo.findCoCoachPartnerId(coachId);
    queryCount += 1;
    if (coCoachId && Number(coCoachId) !== Number(coachId)) {
      listSource = leanJoined.filter((row) => Number(row.userId) !== Number(coCoachId));
      if (page <= 1) {
        const partnerRow = await repo.loadCoCoachTestimonialRow(coCoachId);
        queryCount += 1;
        if (partnerRow) {
          const lean = mapTestimonialsListLeanFields(partnerRow);
          coCoachSource = {
            ...lean,
            user: { UserId: lean.userId, UserName: lean.userName, userName: lean.userName },
            testimonialRaw: partnerRow.testimonial,
            uploadLevel: lean.uploadLevel,
          };
        }
      }
    }
  }

  const searched = filterTestimonialsListByHealthIssue(
    filterTestimonialsListBySearch(listSource, search),
    healthIssue,
  );
  const filtered = filterTestimonialsListByUpload(searched, uploadFilter);
  const uploadCounts = countTestimonialsUploadLevels(searched);

  let pageRows;
  let pagination;
  if (useUploadPriority) {
    const directRows = orderRowsByTransformationPriority(
      filtered.filter((row) => row.teamBand !== 'full'),
    );
    const fullRows = orderRowsByTransformationPriority(
      filtered.filter((row) => row.teamBand === 'full'),
    );
    ({ pageRows, pagination } = paginateUploadPriorityTeam(directRows, fullRows, { page, limit }));
    if (coCoachSource) {
      const coCoachMatches = filterTestimonialsListByUpload(
        filterTestimonialsListByHealthIssue(
          filterTestimonialsListBySearch([coCoachSource], search),
          healthIssue,
        ),
        uploadFilter,
      );
      if (!coCoachMatches.length) coCoachSource = null;
    }
  } else {
    ({ pageRows, pagination } = paginateTestimonialsList(filtered, { page, limit }));
  }

  // Sign photo thumbs only for this page (≤ 2 × limit storage calls).
  const signStarted = Date.now();
  const likedMemberIds = await repo.getPortfolioLikedMemberIds(coachId);
  const rowsToSign = coCoachSource ? [...pageRows, coCoachSource] : pageRows;
  const signedRows = await Promise.all(
    rowsToSign.map(async (lean) => {
      const [beforeThumb, afterThumb, shareAsCollage] = await Promise.all([
        lean.beforeImagePath ? resolveDisplayImageUrl(lean.beforeImagePath) : null,
        lean.afterImagePath ? resolveDisplayImageUrl(lean.afterImagePath) : null,
        resolveRowShareAsCollage(lean.beforeImagePath, lean.afterImagePath),
      ]);
      if (lean.beforeImagePath) queryCount += 1;
      if (lean.afterImagePath) queryCount += 1;

      // Shape matches existing MemberCard contract; thumbs stand in for list display.
      const hasListMedia = !!(lean.beforeImagePath || lean.afterImagePath
        || lean.healthVideoPath || lean.businessVideoPath);
      const singlePhoto = Boolean(
        shareAsCollage
        || isManualSinglePath(lean.beforeImagePath)
        || isManualSinglePath(lean.afterImagePath)
        || !lean.afterImagePath
        || (lean.beforeImagePath && lean.beforeImagePath === lean.afterImagePath),
      );
      const testimonial = lean.testimonialId == null && !hasListMedia
        ? null
        : {
          id: lean.testimonialId,
          beforeWeightKg: lean.beforeWeightKg,
          afterWeightKg: lean.afterWeightKg,
          goalType: lean.goalType,
          durationText: lean.durationText,
          status: lean.status,
          verifiedAt: lean.verifiedAt,
          createdAt: lean.createdAt,
          updatedAt: lean.lastUpdated,
          beforeImagePath: lean.beforeImagePath,
          afterImagePath: lean.afterImagePath,
          beforeImageUrl: beforeThumb,
          afterImageUrl: afterThumb,
          beforeImageThumbUrl: beforeThumb,
          afterImageThumbUrl: afterThumb,
          shareAsCollage,
          singlePhoto,
          healthVideoPath: lean.healthVideoPath,
          businessVideoPath: lean.businessVideoPath,
          healthVideoUrl: null,
          businessVideoUrl: null,
          videoStatus: lean.videoStatus,
          coachRejected: Boolean(lean.coachRejected),
          videoCoachRejected: Boolean(lean.videoCoachRejected),
          videoVerifiedAt: null,
          recoveredHealthIssues: lean.recoveredHealthIssues,
          uploadStatus: lean.uploadStatus,
          progress: lean.progress,
        };

      return {
        user: {
          userId: lean.userId,
          userName: lean.userName,
          profileImage: null,
          phoneNumber: lean.phoneNumber,
        },
        testimonial,
        lastUpdated: lean.lastUpdated,
        uploadStatus: lean.uploadStatus,
        progress: lean.progress,
        canEditHealthIssues: lean.canEditHealthIssues === true,
        portfolioLiked: (() => {
          const uid = typeof lean.userId === 'bigint'
            ? Number(lean.userId)
            : Number(lean.userId);
          return Number.isFinite(uid) && likedMemberIds.has(uid);
        })(),
      };
    }),
  );
  const signMs = Date.now() - signStarted;

  const data = coCoachSource ? signedRows.slice(0, -1) : signedRows;
  const signedCoCoach = coCoachSource ? signedRows[signedRows.length - 1] : null;

  const body = {
    success: true,
    data,
    pagination,
    uploadCounts,
    // So Mine card in Team Testimony can restore ♥ after app restart
    // (mineRow comes from my-testimonial, not this list).
    likedMemberIds: [...likedMemberIds].map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0),
    ...(useUploadPriority ? { coCoach: signedCoCoach } : {}),
  };
  const payloadBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  const apiMs = Date.now() - apiStarted;

  logger.info('[testimonials.listForCoach] perf', {
    coachId,
    scope,
    listCacheHit,
    page: pagination.page,
    limit: pagination.limit,
    total: pagination.total,
    search: search || null,
    healthIssue: healthIssue || null,
    uploadFilter,
    order,
    section: pagination.section || null,
    sqlMs,
    signMs,
    apiMs,
    queryCount,
    payloadBytes,
    pageSize: data.length,
  });

  return {
    httpStatus: 200,
    body,
  };
}

/**
 * Full member testimonial detail — photos, videos, share fields.
 * Call only when opening / editing / sharing a card.
 */
export async function getTestimonialDetail(rawQuery) {
  const apiStarted = Date.now();
  const { userId, coachId } = validateTestimonialDetail(rawQuery);

  const sqlStarted = Date.now();
  let row = await repo.findByUserId(userId);
  const sqlMs = Date.now() - sqlStarted;

  // Optional coach-tree gate when coachId provided (hierarchy only — no SELECT *)
  if (coachId != null && coachId !== userId) {
    const allowed = await repo.isReportingMember(coachId, userId, 'full');
    const coCoachPartnerId = allowed ? null : await repo.findCoCoachPartnerId(coachId);
    if (!allowed && Number(coCoachPartnerId) !== Number(userId)) {
      throw new ValidationError(403, 'Member is not in your team hierarchy');
    }
  }

  if (!row) {
    row = await repo.buildTestimonialFromProfilePhotos(userId);
  }

  const enriched = await enrichTestimonialForDisplay(row, { includeVideos: true });
  const body = {
    success: true,
    data: {
      userId,
      testimonial: enriched,
    },
  };
  const payloadBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
  const apiMs = Date.now() - apiStarted;

  logger.info('[testimonials.getTestimonialDetail] perf', {
    userId,
    coachId,
    sqlMs,
    apiMs,
    payloadBytes,
    hasTestimonial: !!enriched,
  });

  return {
    httpStatus: 200,
    body,
  };
}

function sanitizeUser(user) {
  return {
    userId: user.UserId,
    userName: user.UserName,
    // Avatars via /api/user/avatar — never embed base64 in list payloads.
    profileImage: null,
    phoneNumber: user.PhoneNumber ?? null,
  };
}

// ─── Video email helper ───────────────────────────────────────────────────────

async function dispatchCentralTestimonialMail({
  userId = null,
  testimonialId = null,
  coachId = null,
  coachEmail,
  coachName = '',
  memberName = 'Member',
  channel = 'unified',
  buildEmail,
  attachments = undefined,
}) {
  if (userId != null && testimonialId != null) {
    await requestApproval({
      approvalType: APPROVAL_TYPE_TESTIMONIAL,
      entityId: String(testimonialId),
      requesterUserId: userId,
      requesterName: memberName,
      approverUserId: coachId,
      approverEmail: coachEmail,
      approverName: coachName,
      expiresInMs: TESTIMONIAL_OTP_VALIDITY_HOURS * 60 * 60 * 1000,
      allowMultiplePending: true,
      requestDetails: {
        memberName,
        channel,
        testimonialId,
      },
      metadata: {
        testimonialId,
        channel,
      },
      attachments,
      cancelOnMailFailure: true,
      emailContent: ({ approveUrl, rejectUrl }) => buildEmail({ approveUrl, rejectUrl }),
    });
    return;
  }

  const mail = buildEmail({ approveUrl: '', rejectUrl: '' });
  await sendTransactionalMail({
    to: coachEmail,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    ...(Array.isArray(attachments) && attachments.length > 0 ? { attachments } : {}),
  });
}

async function sendVideoCoachEmail({
  userId = null,
  testimonialId = null,
  coachId = null,
  coachName = '',
  coachEmail,
  memberName,
  approveUrl = '',
  rejectUrl = '',
  healthVideoPath,
  businessVideoPath,
  recoveredHealthIssues,
}) {
  // Generate 7-day signed URLs so coach can watch the videos directly from their email client
  const [healthVideoUrl, businessVideoUrl] = await Promise.all([
    repo.getEmailSignedUrl(healthVideoPath ?? null),
    repo.getEmailSignedUrl(businessVideoPath ?? null),
  ]);

  await dispatchCentralTestimonialMail({
    userId,
    testimonialId,
    coachId,
    coachEmail,
    coachName,
    memberName,
    channel: 'video',
    buildEmail: ({ approveUrl: centralApprove, rejectUrl: centralReject }) => {
      const emailParams = {
        memberName,
        approveUrl: centralApprove || approveUrl,
        rejectUrl: centralReject || rejectUrl,
        healthVideoUrl,
        businessVideoUrl,
        recoveredHealthIssues: recoveredHealthIssues ?? [],
      };
      return {
        subject: buildVideoCoachEmailSubject({ memberName }),
        text: buildVideoCoachEmailText(emailParams),
        html: buildVideoCoachEmailHtml(emailParams),
      };
    },
  });

  logger.info('[testimonials.service] Video coach email dispatched', { coachEmail, memberName });
}

// ─── Video service functions ──────────────────────────────────────────────────

async function assertVideoUploadEligible(userId) {
  const recipient = requireVerificationRecipient(
    await resolveVerificationRecipient(userId),
    'User has no coach or co-coach assigned. Cannot submit video testimonial.',
  );
  const userInfo = { coachId: recipient.coachId, userName: recipient.userName, phoneNumber: recipient.phoneNumber };

  let existing = await repo.findByUserId(userId);
  if (!existing) {
    existing = await repo.insertVideoOnlyTestimonial({
      userId,
      coachId: userInfo.coachId,
    });
    logger.info('[testimonials] Created video-only testimonial stub', { userId });
  }

  return { existing, userInfo, recipient };
}

/**
 * Reserve storage paths + session IDs for chunked client video upload.
 * Each chunk is posted separately to stay under Vercel's ~4.5 MB body limit.
 */
export async function prepareVideoUpload(rawBody) {
  const payload = validatePrepareVideoUpload(rawBody);

  logger.info('[testimonials] prepareVideoUpload', { userId: payload.userId });

  await assertVideoUploadEligible(payload.userId);

  const uploads = {};

  if (payload.uploadHealth) {
    const sessionId = crypto.randomUUID();
    uploads.health = {
      path: `${payload.userId}/health_video_${sessionId}.mp4`,
      sessionId,
    };
  }
  if (payload.uploadBusiness) {
    const sessionId = crypto.randomUUID();
    uploads.business = {
      path: `${payload.userId}/business_video_${sessionId}.mp4`,
      sessionId,
    };
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      uploads,
    },
  };
}

function tmpChunkPath(userId, sessionId, chunkIndex) {
  return `${userId}/tmp_${sessionId}_chunk_${chunkIndex}.part`;
}

function sniffVideoContentType(buffer) {
  if (!buffer || buffer.length < 4) return 'video/mp4';
  if (buffer[0] === 0x1A && buffer[1] === 0x45 && buffer[2] === 0xDF && buffer[3] === 0xA3) {
    return 'video/webm';
  }
  return 'video/mp4';
}

function assertAssembledVideoSize(buffer, slot) {
  const maxBytes = slot === 'health' ? MAX_HEALTH_VIDEO_BYTES : MAX_BUSINESS_VIDEO_BYTES;
  if (buffer.length > maxBytes) {
    throw new ValidationError(
      422,
      `Video exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit. Please compress or trim and try again.`,
    );
  }
}

/**
 * Accept one chunk of a video upload, assemble on the final chunk, and store in MySQL.
 */
export async function uploadVideoChunk(rawBody) {
  const payload = validateUploadVideoChunk(rawBody);

  logger.info('[testimonials] uploadVideoChunk', {
    userId: payload.userId,
    sessionId: payload.sessionId,
    chunkIndex: payload.chunkIndex,
    totalChunks: payload.totalChunks,
  });

  await assertVideoUploadEligible(payload.userId);

  const cleaned = payload.chunkBase64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length) {
    throw new ValidationError(422, 'Video chunk data is empty. Please retry the upload.');
  }

  // Single-chunk videos upload directly — avoids tmp write/read race on small files.
  if (payload.totalChunks === 1) {
    assertAssembledVideoSize(buffer, payload.slot);
    await repo.uploadBuffer(payload.finalPath, buffer, sniffVideoContentType(buffer));
    return {
      httpStatus: 200,
      body: { success: true, complete: true, path: payload.finalPath },
    };
  }

  const tmpPath = tmpChunkPath(payload.userId, payload.sessionId, payload.chunkIndex);
  await repo.uploadBuffer(tmpPath, buffer, 'application/octet-stream');

  if (payload.chunkIndex !== payload.totalChunks - 1) {
    return {
      httpStatus: 200,
      body: { success: true, complete: false },
    };
  }

  const tmpPaths = [];
  const parts = [];
  for (let i = 0; i < payload.totalChunks; i++) {
    const chunkPath = tmpChunkPath(payload.userId, payload.sessionId, i);
    tmpPaths.push(chunkPath);
    parts.push(await repo.downloadBuffer(chunkPath));
  }

  const assembled = Buffer.concat(parts);
  assertAssembledVideoSize(assembled, payload.slot);
  await repo.uploadBuffer(payload.finalPath, assembled, sniffVideoContentType(assembled));
  await repo.removePaths(tmpPaths);

  return {
    httpStatus: 200,
    body: { success: true, complete: true, path: payload.finalPath },
  };
}

/**
 * Finalise health/business result videos after direct storage upload.
 * Creates a testimonial record automatically when the member has not uploaded photos yet.
 * Always sends an OTP email to the coach for video verification.
 * Both videos are optional — at least one must be provided.
 */
export async function submitVideo(rawBody) {
  const payload = validateSubmitVideo(rawBody);

  logger.info('[testimonials] submitVideo', { userId: payload.userId });

  const { existing, userInfo, recipient } = await assertVideoUploadEligible(payload.userId);

  const uploads = {};

  if (payload.healthVideoPath) {
    const exists = await repo.objectExists(payload.healthVideoPath);
    if (!exists) {
      throw new ValidationError(422, 'Health video upload was not found. Please upload again.');
    }
    uploads.healthVideoPath = payload.healthVideoPath;
  }
  if (payload.businessVideoPath) {
    const exists = await repo.objectExists(payload.businessVideoPath);
    if (!exists) {
      throw new ValidationError(422, 'Business video upload was not found. Please upload again.');
    }
    uploads.businessVideoPath = payload.businessVideoPath;
  }

  // Replace directly so removals are honoured. Health issues are optional.
  const resolvedHealthIssues = payload.recoveredHealthIssues !== undefined
    ? normalizeHealthIssuesList(payload.recoveredHealthIssues)
    : (existing.recovered_health_issues ?? []);

  const decision = issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS);

  await repo.updateTestimonialVideos(existing.id, {
    ...uploads,
    videoStatus: 'pending',
    videoOtpHash: decision.tokenHash,
    videoOtpExpiresAt: decision.expiresAtIst,
    videoVerifiedAt: null,
  });

  if (payload.recoveredHealthIssues !== undefined) {
    await repo.updateTestimonial(existing.id, { recoveredHealthIssues: resolvedHealthIssues });
  }

  const coachInfo = recipient.coachInfo;
  if (coachInfo?.email) {
    const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
      userId: payload.userId,
      testimonialId: existing.id,
      nonce: decision.nonce,
      channel: 'video',
      expiresAtMs: decision.expiresAtMs,
    });
    scheduleDeferredCoachDelivery('video approval email', () => sendVideoCoachEmail({
      userId: payload.userId,
      testimonialId: existing.id,
      coachId: userInfo.coachId ?? recipient.coachId,
      coachName: coachInfo.name ?? '',
      coachEmail: coachInfo.email,
      memberName: userInfo.userName,
      approveUrl,
      rejectUrl,
      healthVideoPath: uploads.healthVideoPath ?? existing.health_video_path ?? null,
      businessVideoPath: uploads.businessVideoPath ?? existing.business_video_path ?? null,
      recoveredHealthIssues: resolvedHealthIssues,
    }));
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Videos uploaded! Your coach will receive an email with Approve and Reject buttons.',
      testimonialId: existing.id,
      videoStatus: 'pending',
    },
  };
}

/**
 * Coach verifies the video testimonial using the emailed OTP.
 */
export async function verifyVideoOtp(rawBody) {
  const { testimonialId, otp } = validateVerifyVideoOtp(rawBody);

  const row = await repo.findById(testimonialId);
  if (!row) throw new ValidationError(404, 'Testimonial not found');
  if (row.video_status === 'none') throw new ValidationError(422, 'No videos have been uploaded for this testimonial');
  if (row.video_status === 'verified') throw new ValidationError(409, 'Videos are already verified');

  if (!row.video_otp_hash) throw new ValidationError(422, 'No video OTP is set for this testimonial');
  if (isDecisionTokenHash(row.video_otp_hash)) {
    throw new ValidationError(422, 'Approval is handled directly via the Approve / Reject button in your coach email.');
  }

  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const expiry = new Date(row.video_otp_expires_at);
  if (istNow > expiry) {
    throw new ValidationError(422, 'OTP has expired. Ask the member to re-upload their videos.');
  }

  const valid = await bcrypt.compare(otp, row.video_otp_hash);
  if (!valid) throw new ValidationError(422, 'Invalid OTP');

  const videoVerifiedAt = nowUtc();
  await repo.updateTestimonialVideos(testimonialId, {
    videoStatus: 'verified',
    videoVerifiedAt,
    videoOtpHash: null,
  });

  try {
    const { bustPortfolioTeamMediaCache } = await import(
      '../coach-portfolio/api/public-team-media.service.js'
    );
    bustCoachTestimonialsListCache(row.coach_id);
    bustPortfolioTeamMediaCache(row.coach_id);
  } catch {
    /* non-fatal — public site cache refresh */
  }

  try {
    const { maybeAutoSendDisplayConsentOtp } = await import('./websiteDisplayConsent.service.js');
    const latest = await repo.findById(testimonialId);
    await maybeAutoSendDisplayConsentOtp(
      latest || { ...row, video_status: 'verified' },
    );
  } catch {
    /* non-fatal — member display-consent OTP */
  }

  return {
    httpStatus: 200,
    body: { success: true, message: 'Video testimonial verified successfully.' },
  };
}

/**
 * Coach: get video upload/verification report for their team.
 */
export async function getVideoReport(rawQuery) {
  const { coachId, scope } = validateVideoReport(rawQuery);
  const rows = await repo.listVideoReportForCoach(coachId, scope);
  return {
    httpStatus: 200,
    body: { success: true, data: rows },
  };
}

function buildTeamUploadStats(uploaded, notUploaded) {
  const total = uploaded + notUploaded;
  if (!total) {
    return {
      uploaded,
      notUploaded,
      totalMembers: 0,
      uploadPercentage: 0,
      notUploadPercentage: 0,
    };
  }
  return {
    uploaded,
    notUploaded,
    totalMembers: total,
    uploadPercentage: Math.round((uploaded / total) * 10000) / 100,
    notUploadPercentage: Math.round((notUploaded / total) * 10000) / 100,
  };
}

/**
 * Coach: upload / not-upload percentages for photo and video reports
 * across direct and full team scopes.
 */
export async function getTeamTestimonialReport(rawQuery) {
  const { coachId } = validateTeamReport(rawQuery);

  const reportingContext = await repo.loadTeamReportingContext(coachId);

  const [
    photoDirect,
    photoFull,
    videoDirect,
    videoFull,
    teamPerformanceByUserId,
  ] = await Promise.all([
    repo.countPhotoUploadStatsForCoach(coachId, 'direct', reportingContext),
    repo.countPhotoUploadStatsForCoach(coachId, 'full', reportingContext),
    repo.countVideoUploadStatsForCoach(coachId, 'direct', reportingContext),
    repo.countVideoUploadStatsForCoach(coachId, 'full', reportingContext),
    repo.buildTeamUploadPerformanceByUserId(coachId, reportingContext),
  ]);

  return {
    httpStatus: 200,
    body: {
      success: true,
      photoReport: {
        directTeam: buildTeamUploadStats(photoDirect.uploaded, photoDirect.notUploaded),
        fullTeam: buildTeamUploadStats(photoFull.uploaded, photoFull.notUploaded),
      },
      videoReport: {
        directTeam: buildTeamUploadStats(videoDirect.uploaded, videoDirect.notUploaded),
        fullTeam: buildTeamUploadStats(videoFull.uploaded, videoFull.notUploaded),
      },
      teamPerformanceByUserId,
    },
  };
}

// ─── Unified edit + OTP ───────────────────────────────────────────────────────

/**
 * Helper: build and send the unified coach email via shared SMTP helper.
 */
async function sendUnifiedCoachEmail({
  userId = null,
  testimonialId = null,
  coachId = null,
  coachName = '',
  coachEmail,
  memberName,
  approveUrl = '',
  rejectUrl = '',
  changedSlots,
  goalType,
  beforeWeight,
  afterWeight,
  durationText,
  beforeImagePath,
  afterImagePath,
  previousBeforeImagePath,
  previousAfterImagePath,
  previousBeforeWeight = null,
  previousAfterWeight = null,
  previousGoalType = null,
  previousDurationText = null,
  previousRecoveredHealthIssues = null,
  healthVideoPath,
  businessVideoPath,
  recoveredHealthIssues,
  isComplete,
  /** When false, do not link tap-preview to a possibly stale share_card.jpg. */
  shareCardReady = false,
  /** Submit already knew Before+After bytes are the same collage. */
  shareAsCollageHint = false,
}) {
  const slots = new Set(changedSlots);

  // Previous card = DB state before this submit. Clone After (same path as Before) is kept.
  const { beforePath: previousCardBeforePath, afterPath: previousCardAfterPath } = previousEmailCardPaths({
    previousBeforePath: previousBeforeImagePath,
    previousAfterPath: previousAfterImagePath,
    currentBeforePath: beforeImagePath,
    currentAfterPath: afterImagePath,
  });

  const photoSlotChanged = Boolean(
    (slots.has('before') || slots.has('after'))
    && (
      (previousCardBeforePath && previousCardBeforePath !== beforeImagePath)
      || (previousCardAfterPath && previousCardAfterPath !== afterImagePath)
    ),
  );

  const prevBeforeWeightNum = previousBeforeWeight != null ? Number(previousBeforeWeight) : null;
  const prevAfterWeightNum = previousAfterWeight != null ? Number(previousAfterWeight) : null;
  const curBeforeWeightNum = beforeWeight != null ? Number(beforeWeight) : null;
  const curAfterWeightNum = afterWeight != null ? Number(afterWeight) : null;

  const weightChanged = Boolean(
    slots.has('weight')
    || (prevBeforeWeightNum !== null && curBeforeWeightNum !== null && prevBeforeWeightNum !== curBeforeWeightNum)
    || (prevAfterWeightNum !== null && curAfterWeightNum !== null && prevAfterWeightNum !== curAfterWeightNum)
    || (prevBeforeWeightNum === null && curBeforeWeightNum !== null)
    || (prevAfterWeightNum === null && curAfterWeightNum !== null),
  );

  const prevDurationSafe = String(previousDurationText ?? '').trim();
  const curDurationSafe = String(durationText ?? '').trim();
  const durationChanged = Boolean(
    slots.has('duration')
    || (prevDurationSafe !== curDurationSafe && (prevDurationSafe !== '' || curDurationSafe !== '')),
  );

  const prevGoalSafe = String(previousGoalType ?? '').trim();
  const curGoalSafe = String(goalType ?? '').trim();
  const goalChanged = Boolean(
    slots.has('goal')
    || (prevGoalSafe !== curGoalSafe && prevGoalSafe !== '' && curGoalSafe !== ''),
  );

  const prevIssuesArr = Array.isArray(previousRecoveredHealthIssues) ? previousRecoveredHealthIssues : [];
  const curIssuesArr = Array.isArray(recoveredHealthIssues) ? recoveredHealthIssues : [];
  const issuesChanged = Boolean(
    slots.has('issues')
    || (
      JSON.stringify([...prevIssuesArr].sort()) !== JSON.stringify([...curIssuesArr].sort())
    ),
  );

  const cardDetailsChanged = photoSlotChanged || weightChanged || durationChanged || goalChanged || issuesChanged;

  const previousPairDistinct = shouldShowPreviousNewEmailCards({
    previousBeforePath: previousBeforeImagePath,
    previousAfterPath: previousAfterImagePath,
    cardDetailsChanged,
  });

  const [
    currentBeforeHref,
    currentAfterHref,
    previousBeforeHref,
    previousAfterHref,
    currentSharePreviewHref,
    healthVideoUrl,
    businessVideoUrl,
  ] = await Promise.all([
    (isComplete && beforeImagePath) ? repo.getEmailSignedUrl(beforeImagePath) : Promise.resolve(null),
    (isComplete && afterImagePath) ? repo.getEmailSignedUrl(afterImagePath) : Promise.resolve(null),
    (previousPairDistinct && previousCardBeforePath)
      ? repo.getEmailSignedUrl(previousCardBeforePath)
      : Promise.resolve(null),
    (previousPairDistinct && previousCardAfterPath)
      ? repo.getEmailSignedUrl(previousCardAfterPath)
      : Promise.resolve(null),
    userId ? repo.getEmailSignedUrl(repo.shareCardStoragePath(userId)) : Promise.resolve(null),
    (slots.has('health') && healthVideoPath) ? repo.getEmailSignedUrl(healthVideoPath) : Promise.resolve(null),
    (slots.has('business') && businessVideoPath) ? repo.getEmailSignedUrl(businessVideoPath) : Promise.resolve(null),
  ]);

  // Previous full card: always compose from the same previous Before|After paths used
  // for the Previous column — never link a stale archive that can disagree with thumbs.
  let previousPreviewHref = null;
  let previousShareAsCollage = isShareAsCollagePair({
    beforePath: previousCardBeforePath,
    afterPath: previousCardAfterPath,
  });
  if (userId && previousPairDistinct && previousCardBeforePath && previousCardAfterPath) {
    const prevSharePath = repo.previousShareCardStoragePath(userId);
    try {
      const [prevBeforeBuf, prevAfterBuf] = await Promise.all([
        repo.downloadBuffer(previousCardBeforePath, { retries: 2 }),
        repo.downloadBuffer(previousCardAfterPath, { retries: 2 }),
      ]);
      if (prevBeforeBuf?.length && prevAfterBuf?.length) {
        previousShareAsCollage = isShareAsCollagePair({
          beforeBuffer: prevBeforeBuf,
          afterBuffer: prevAfterBuf,
          beforePath: previousCardBeforePath,
          afterPath: previousCardAfterPath,
        });
        const prevJpeg = await composeTransformationShareCardJpeg({
          beforeBuffer: prevBeforeBuf,
          afterBuffer: prevAfterBuf,
          memberName,
          beforeWeightKg: previousBeforeWeight ?? beforeWeight,
          afterWeightKg: previousAfterWeight ?? afterWeight,
          goalType: previousGoalType ?? goalType,
          durationText: previousDurationText ?? durationText,
          recoveredHealthIssues: previousRecoveredHealthIssues ?? recoveredHealthIssues,
          shareAsCollage: previousShareAsCollage,
        });
        if (prevJpeg?.length > 2000) {
          await repo.uploadBuffer(prevSharePath, prevJpeg, 'image/jpeg');
          previousPreviewHref = await repo.getEmailSignedUrl(prevSharePath);
        }
      }
    } catch (err) {
      logger.warn('[testimonials.service] Could not compose Previous share card for email', {
        userId,
        message: err?.message || String(err),
      });
    }
  }

  // New full card: only when share_card.jpg was written for this email.
  let currentPreviewHref = null;
  if (userId && shareCardReady && currentSharePreviewHref) {
    try {
      const currentSharePath = repo.shareCardStoragePath(userId);
      const currentShareBuf = await repo.downloadBuffer(currentSharePath, { retries: 1 });
      if (currentShareBuf?.length > 2000) {
        currentPreviewHref = currentSharePreviewHref;
      }
    } catch {
      currentPreviewHref = null;
    }
  }

  let shareAsCollage = Boolean(shareAsCollageHint)
    || isShareAsCollagePair({
      beforePath: beforeImagePath,
      afterPath: afterImagePath,
    });
  if (!shareAsCollage && isComplete && beforeImagePath && afterImagePath
    && beforeImagePath !== afterImagePath) {
    try {
      const [curBeforeBuf, curAfterBuf] = await Promise.all([
        repo.downloadBuffer(beforeImagePath, { retries: 1 }),
        repo.downloadBuffer(afterImagePath, { retries: 1 }),
      ]);
      shareAsCollage = isShareAsCollagePair({
        beforeBuffer: curBeforeBuf,
        afterBuffer: curAfterBuf,
        beforePath: beforeImagePath,
        afterPath: afterImagePath,
      });
    } catch {
      // Keep path-based detection.
    }
  }

  const hasPhotoCompare = Boolean(
    previousPairDistinct
    && (previousPreviewHref || (previousBeforeHref && previousAfterHref)
      || (shareAsCollage && previousBeforeHref)
      || (previousShareAsCollage && previousBeforeHref))
    && (currentPreviewHref || (currentBeforeHref && currentAfterHref)
      || (shareAsCollage && currentBeforeHref)),
  );

  // No CID photo attachments — HTTPS only (no "4 Attachments" strip in Gmail).
  const attachments = [];

  const emailParams = {
    memberName,
    approveUrl,
    rejectUrl,
    changedSlots,
    goalType,
    beforeWeight,
    afterWeight,
    durationText,
    beforeUrl: currentBeforeHref,
    afterUrl: currentAfterHref,
    previousBeforeUrl: hasPhotoCompare ? previousBeforeHref : null,
    previousAfterUrl: hasPhotoCompare ? previousAfterHref : null,
    previousBeforeWeight: hasPhotoCompare ? (previousBeforeWeight ?? beforeWeight) : null,
    previousAfterWeight: hasPhotoCompare ? (previousAfterWeight ?? afterWeight) : null,
    previousGoalType: hasPhotoCompare ? (previousGoalType ?? goalType) : null,
    previousDurationText: hasPhotoCompare ? (previousDurationText ?? durationText) : null,
    previousRecoveredHealthIssues: hasPhotoCompare ? (previousRecoveredHealthIssues ?? recoveredHealthIssues) : null,
    // Prefer full share-card JPEGs in Previous | New so thumb === tap target.
    previousCardImageUrl: hasPhotoCompare ? previousPreviewHref : null,
    currentCardImageUrl: currentPreviewHref,
    previousPreviewHref: hasPhotoCompare ? previousPreviewHref : null,
    currentPreviewHref,
    healthVideoUrl,
    businessVideoUrl,
    recoveredHealthIssues: recoveredHealthIssues ?? [],
    isComplete,
    shareCardSrc: null,
    shareAsCollage,
    previousShareAsCollage: hasPhotoCompare ? previousShareAsCollage : false,
  };

  await dispatchCentralTestimonialMail({
    userId,
    testimonialId,
    coachId,
    coachEmail,
    coachName,
    memberName,
    channel: 'unified',
    attachments,
    buildEmail: ({ approveUrl: centralApprove, rejectUrl: centralReject }) => {
      const mergedParams = {
        ...emailParams,
        approveUrl: centralApprove || approveUrl,
        rejectUrl: centralReject || rejectUrl,
      };
      return {
        subject: buildUnifiedSubmitEmailSubject({ memberName }),
        text: buildUnifiedSubmitEmailText(mergedParams),
        html: buildUnifiedSubmitEmailHtml(mergedParams),
      };
    },
  });

  logger.info('[testimonials.service] Unified coach email dispatched', {
    coachEmail,
    memberName,
    changedSlots,
    hasPhotoCompare,
    hasPreviousSharePreview: Boolean(previousPreviewHref),
    hasCurrentSharePreview: Boolean(currentPreviewHref),
  });
}

async function bytesFromDisplayedImage(ref) {
  const text = String(ref || '').trim();
  if (/^data:image\//i.test(text)) {
    return Buffer.from(text.replace(/^data:[^;]+;base64,/, ''), 'base64');
  }
  if (/^https?:\/\//i.test(text)) {
    const response = await fetch(text);
    if (!response.ok) return null;
    return Buffer.from(await response.arrayBuffer());
  }
  return null;
}

async function storeDisplayedTransformationPhotos({
  userId,
  existing,
  coachId,
  beforeUrl,
  afterUrl,
}) {
  const beforeBytes = await bytesFromDisplayedImage(beforeUrl);
  if (!beforeBytes || beforeBytes.length < 32) return existing ?? null;
  const ts = Date.now();
  const beforePath = `${userId}/before_${ts}.jpg`;
  await repo.uploadImage(beforeBytes.toString('base64'), beforePath);
  const afterBytes = await bytesFromDisplayedImage(afterUrl);
  const afterSource = afterBytes && afterBytes.length >= 32 ? afterBytes : beforeBytes;
  const afterPath = `${userId}/after_${ts}.jpg`;
  await repo.uploadImage(afterSource.toString('base64'), afterPath);
  if (!existing) {
    if (!coachId) return null;
    return repo.insertTestimonial({
      userId,
      coachId,
      beforeImagePath: beforePath,
      afterImagePath: afterPath,
      beforeWeightKg: 0,
      afterWeightKg: 0,
      goalType: 'loss',
      durationText: '1 days',
      status: 'incomplete',
      otpHash: null,
      otpExpiresAt: null,
    });
  }
  await repo.updateTestimonial(existing.id, {
    beforeImagePath: beforePath,
    afterImagePath: afterPath,
    status: existing.status === 'verified' ? existing.status : 'incomplete',
  });
  return repo.findByUserId(userId);
}

async function readBeforePhotoBytes(beforeRef) {
  const ref = String(beforeRef || '').trim();
  if (!ref) return null;
  if (/^https?:\/\//i.test(ref) || /^data:image\//i.test(ref)) {
    return bytesFromDisplayedImage(ref);
  }
  try {
    return await repo.downloadBuffer(ref);
  } catch (err) {
    logger.warn('[testimonials.service] storage download for Before failed', {
      message: err?.message || String(err),
    });
    return null;
  }
}

/**
 * @param {object} existing
 * @param {number} userId
 * @param {string|null} [beforePathOverride] - Before file uploaded in this same request.
 *   Must be used in preference to the stored DB path, which may be stale or missing.
 */
async function copyBeforePhotoToAfter(existing, userId, beforePathOverride = null) {
  if (!displayedPairNeedsAfterCopy(existing)) return existing;
  const beforeRef = beforePathOverride || existing.before_image_path || existing.beforeImagePath;
  const bytes = await readBeforePhotoBytes(beforeRef);
  if (!bytes || bytes.length < 32) {
    throw new Error('Could not read Before photo to create After for coach approval.');
  }
  const ts = Date.now();
  const updates = { afterImagePath: `${userId}/after_${ts}.jpg` };
  // If Before was stored as a raw URL, rewrite it to a real storage object too.
  if (/^https?:\/\//i.test(String(beforeRef || '')) || /^data:image\//i.test(String(beforeRef || ''))) {
    updates.beforeImagePath = `${userId}/before_${ts}.jpg`;
    await repo.uploadImage(bytes.toString('base64'), updates.beforeImagePath);
  }
  await repo.uploadImage(bytes.toString('base64'), updates.afterImagePath);
  await repo.updateTestimonial(existing.id, updates);
  return repo.findByUserId(userId);
}

/**
 * Member submits multiple edited slots in one request; generates a single unified OTP.
 *
 * Logic:
 * - Issues-only with no visible before/after card and no video → silent save, no OTP.
 * - Issues-only on a visible photo card (including seeded after clone) or video → unified OTP.
 * - First after-weight change on a seeded clone completes the photo pair and sends OTP.
 * - Any photo/video change on a complete pair → one OTP stored in otp_hash / video_otp_hash.
 * - Photo status is 'pending' when the testimonial is or becomes complete.
 * - Video status is 'pending' when video slots are dirty.
 */
export async function submitAllEdits(rawBody) {
  const payload = validateSubmitAllEdits(rawBody);

  const recipient = requireVerificationRecipient(
    await resolveVerificationRecipient(payload.userId),
    'User has no coach or co-coach assigned. Cannot submit for approval.',
  );
  const userInfo = { coachId: recipient.coachId, userName: recipient.userName, phoneNumber: recipient.phoneNumber };

  const slots = new Set(payload.dirtySlots);
  const hasPhotoDirty = slots.has('before') || slots.has('after')
    || payload.beforeWeightKg !== undefined || payload.afterWeightKg !== undefined
    || payload.goalType !== undefined || payload.durationText !== undefined;
  const hasVideoDirty = slots.has('health') || slots.has('business');
  const hasIssuesDirty = slots.has('issues');
  const hasPhotoBytes = Boolean(payload.beforeImageBase64 || payload.afterImageBase64)
    || slots.has('before') || slots.has('after');

  let existing = await repo.findByUserId(payload.userId);

  // Profile-seeded Mine cards often have no DB row (or a video-only stub).
  // Hydrate Left → Before/After clone before OTP so submit is not a silent save.
  if ((hasPhotoDirty || hasIssuesDirty) && shouldHydratePhotosFromProfile(existing)) {
    const hydrated = await hydrateTestimonialPhotosFromProfile({
      userId: payload.userId,
      existing,
      coachId: userInfo.coachId,
    });
    if (hydrated) existing = hydrated;
  }

  if (
    payload.submitForApproval
    && !hasPhotoBytes
    && (payload.displayedBeforeUrl || payload.displayedAfterUrl)
  ) {
    const stored = await storeDisplayedTransformationPhotos({
      userId: payload.userId,
      existing,
      coachId: userInfo.coachId,
      beforeUrl: payload.displayedBeforeUrl,
      afterUrl: payload.displayedAfterUrl || payload.displayedBeforeUrl,
    });
    if (stored) existing = stored;
  }

  // Upload the Before the member just sent BEFORE any Before→After copy. Otherwise the copy
  // reads the old stored path (possibly missing from storage) and ignores the new photo.
  const ts = Date.now();
  const isCollageUpload = Boolean(
    slots.has('before')
    && slots.has('after')
    && payload.beforeImageBase64
    && payload.afterImageBase64
    && payload.beforeImageBase64 === payload.afterImageBase64,
  );
  const isManualUpload = payload.uploadSource === 'manual';
  const beforePrefix = isCollageUpload ? (isManualUpload ? 'manual_before' : 'collage_before') : 'before';
  const afterPrefix = isCollageUpload ? (isManualUpload ? 'manual_after' : 'collage_after') : 'after';
  const photoUpdates = {};

  if (slots.has('before') && payload.beforeImageBase64) {
    const beforePath = storagePath(payload.userId, beforePrefix, ts);
    await repo.uploadImage(payload.beforeImageBase64, beforePath);
    photoUpdates.beforeImagePath = beforePath;
  }

  if (payload.submitForApproval && existing && displayedPairNeedsAfterCopy(existing)) {
    const copied = await copyBeforePhotoToAfter(
      existing,
      payload.userId,
      photoUpdates.beforeImagePath ?? null,
    );
    if (copied) existing = copied;
  }

  const photosReady = Boolean(existing && hasRealBeforePhoto(existing) && !displayedPairNeedsAfterCopy(existing));

  // Unified Transformation UI keeps photos as local drafts until Submit.
  // A card that already shows Before and After is ready without a new upload.
  if (!existing || !photosReady) {
    if ((hasPhotoDirty || payload.submitForApproval) && !hasPhotoBytes && !photosReady) {
      const hasBefore = Boolean(existing && hasRealBeforePhoto(existing));
      throw new ValidationError(
        422,
        'Please upload transformation image.',
      );
    }
  }
  if (!existing) {
    existing = await repo.insertVideoOnlyTestimonial({
      userId: payload.userId,
      coachId: userInfo.coachId,
    });
    logger.info('[testimonials.service] Created testimonial stub for first unified submit', {
      userId: payload.userId,
      testimonialId: existing.id,
      dirtySlots: payload.dirtySlots,
    });
  }
  // When the issues slot is dirty we replace with the exact incoming list so removals are honoured.
  const mergedIssues = hasIssuesDirty
    ? normalizeHealthIssuesList(payload.recoveredHealthIssues)
    : (existing.recovered_health_issues ?? []);

  const issuesOtpChannel = hasIssuesDirty && !hasPhotoDirty && !hasVideoDirty
    ? resolveHealthIssueOtpChannel(existing)
    : null;

  // Issues-only on an incomplete record → silent save, no OTP required
  if (hasIssuesDirty && !hasPhotoDirty && !hasVideoDirty && !issuesOtpChannel) {
    await repo.updateTestimonial(existing.id, {
      recoveredHealthIssues: mergedIssues,
    });
    const display = await enrichTestimonialForDisplay(await repo.findByUserId(payload.userId));
    return {
      httpStatus: 200,
      body: {
        success: true,
        message: 'Health issues saved.',
        testimonialId: existing.id,
        status: existing.status,
        videoStatus: existing.video_status ?? 'none',
        otpSent: false,
        testimonial: display,
      },
    };
  }

  // Upload new After photo (Before was uploaded above, before the copy step).
  if (slots.has('after') && payload.afterImageBase64) {
    const afterPath = storagePath(payload.userId, afterPrefix, ts);
    await repo.uploadImage(payload.afterImageBase64, afterPath);
    photoUpdates.afterImagePath = afterPath;
  }

  if (photoUpdates.beforeImagePath || photoUpdates.afterImagePath) {
    await syncTestimonialPathsToProfileSafe({
      userId: payload.userId,
      beforeImagePath: photoUpdates.beforeImagePath || null,
      afterImagePath: photoUpdates.afterImagePath || null,
    });
  }

  if (payload.beforeWeightKg !== undefined) photoUpdates.beforeWeightKg = payload.beforeWeightKg;
  if (payload.afterWeightKg !== undefined) photoUpdates.afterWeightKg = payload.afterWeightKg;
  // First submit may omit goalType if the UI default was never touched — default loss.
  if (payload.goalType !== undefined) {
    photoUpdates.goalType = payload.goalType;
  } else if (repo.isVideoOnlyPlaceholder(existing.before_image_path)) {
    photoUpdates.goalType = 'loss';
  }
  if (payload.durationText !== undefined) {
    photoUpdates.durationText = payload.durationText;
  } else if (repo.isVideoOnlyPlaceholder(existing.before_image_path) && !existing.duration_text) {
    photoUpdates.durationText = '—';
  }
  if (hasIssuesDirty) photoUpdates.recoveredHealthIssues = mergedIssues;

  // Determine if testimonial is/becomes complete (distinct after photo, or
  // seeded clone whose after weight now differs from before).
  const newBeforePath = photoUpdates.beforeImagePath ?? existing.before_image_path;
  const newAfterPath = photoUpdates.afterImagePath ?? existing.after_image_path;
  const isComplete = isPhotoPairComplete(existing, {
    beforePath: newBeforePath,
    afterPath: newAfterPath,
    beforeWeightKg: photoUpdates.beforeWeightKg ?? existing.before_weight_kg,
    afterWeightKg: photoUpdates.afterWeightKg ?? existing.after_weight_kg,
  });

  // OTP only when Before and After are two different stored files.
  let photoNeedsOtp = (hasPhotoDirty || payload.submitForApproval)
    && shouldSendPhotoApprovalOtp(existing, {
      beforePath: newBeforePath,
      afterPath: newAfterPath,
      beforeWeightKg: photoUpdates.beforeWeightKg ?? existing.before_weight_kg,
      afterWeightKg: photoUpdates.afterWeightKg ?? existing.after_weight_kg,
      status: existing.status,
    });

  // Approval submit with Left-in-both / missing After: materialize a distinct After
  // so coach OTP can start (weight/duration-only edits used to save with otpSent:false).
  if (payload.submitForApproval && !photoNeedsOtp && hasRealBeforePhoto(existing)) {
    if (displayedPairNeedsAfterCopy(existing)) {
      const copied = await copyBeforePhotoToAfter(
        existing,
        payload.userId,
        photoUpdates.beforeImagePath ?? null,
      );
      if (copied) existing = copied;
    }
    const retryBefore = photoUpdates.beforeImagePath ?? existing.before_image_path;
    const retryAfter = photoUpdates.afterImagePath ?? existing.after_image_path;
    photoNeedsOtp = shouldSendPhotoApprovalOtp(existing, {
      beforePath: retryBefore,
      afterPath: retryAfter,
      beforeWeightKg: photoUpdates.beforeWeightKg ?? existing.before_weight_kg,
      afterWeightKg: photoUpdates.afterWeightKg ?? existing.after_weight_kg,
      status: existing.status,
    });
  }

  // Health issues are optional — empty list is allowed on photo submit.
  const resolvedHealthIssues = mergedIssues;

  // Capture previous photo paths for email diff BEFORE saving
  const prevBeforeImagePath = slots.has('before') ? existing.before_image_path : null;
  const prevAfterImagePath = slots.has('after') ? existing.after_image_path : null;
  const isBeforeFirstUpload = !prevBeforeImagePath || repo.isVideoOnlyPlaceholder(prevBeforeImagePath);
  const isAfterFirstUpload =
    !prevAfterImagePath
    || repo.isVideoOnlyPlaceholder(prevAfterImagePath)
    || prevAfterImagePath === existing.before_image_path
    || existing.status === 'incomplete';

  const needsOtp = photoNeedsOtp || Boolean(issuesOtpChannel) || hasVideoDirty;

  // A Before-only or After-only edit is saved below without OTP.
  // Reject approval only when nothing was uploaded and the pair is still incomplete.
  if (payload.submitForApproval && !needsOtp && !hasPhotoDirty && !hasVideoDirty && !hasIssuesDirty) {
    throw new ValidationError(
      422,
      'Add before and after photos on Transformation, then submit for coach approval.',
    );
  }

  if (!needsOtp) {
    // Do not return otpSent:false for an approval tap — that showed a confusing
    // "Coach approval did not start" error after a silent save.
    if (payload.submitForApproval) {
      throw new ValidationError(
        422,
        'Please upload transformation image.',
      );
    }
    if (hasPhotoDirty && !isComplete) {
      photoUpdates.status = 'incomplete';
    }
    await repo.updateTestimonial(existing.id, photoUpdates);
    const saved = await enrichTestimonialForDisplay(await repo.findByUserId(payload.userId));
    return {
      httpStatus: 200,
      body: {
        success: true,
        message: 'Updates saved.',
        testimonialId: existing.id,
        status: photoUpdates.status ?? existing.status,
        videoStatus: existing.video_status ?? 'none',
        otpSent: false,
        testimonial: saved,
      },
    };
  }

  // Save baseline snapshot of existing record before applying pending updates
  if (existing) {
    await repo.saveBaselineSnapshot(payload.userId, {
      status: existing.status,
      verified_at: existing.verified_at,
      before_image_path: existing.before_image_path,
      after_image_path: existing.after_image_path,
      before_weight_kg: existing.before_weight_kg,
      after_weight_kg: existing.after_weight_kg,
      goal_type: existing.goal_type,
      duration_text: existing.duration_text,
      recovered_health_issues: existing.recovered_health_issues,
      video_status: existing.video_status,
      video_verified_at: existing.video_verified_at,
      health_video_path: existing.health_video_path,
      business_video_path: existing.business_video_path,
    });
  }

  // Generate single coach approval decision token
  const decision = issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS);

  // Save photo changes
  const photoDbUpdates = {
    ...photoUpdates,
    otpHash: decision.tokenHash,
    otpExpiresAt: decision.expiresAtIst,
  };
  if (photoNeedsOtp || issuesOtpChannel === 'photo') {
    photoDbUpdates.status = 'pending';
    photoDbUpdates.verifiedAt = null;
  } else if (hasPhotoDirty && !isComplete) {
    photoDbUpdates.status = 'incomplete';
  }
  await repo.updateTestimonial(existing.id, photoDbUpdates);

  // Save video changes
  if (hasVideoDirty || issuesOtpChannel === 'video') {
    const videoUpdates = {
      videoStatus: 'pending',
      videoOtpHash: decision.tokenHash,
      videoOtpExpiresAt: decision.expiresAtIst,
      videoVerifiedAt: null,
    };
    if (slots.has('health')) videoUpdates.healthVideoPath = payload.healthVideoPath;
    if (slots.has('business')) videoUpdates.businessVideoPath = payload.businessVideoPath;
    await repo.updateTestimonialVideos(existing.id, videoUpdates);
  } else if (!hasPhotoDirty && issuesOtpChannel !== 'photo') {
    // video-only path won't reach here but guard for clarity
    await repo.updateTestimonialVideos(existing.id, {
      videoOtpHash: decision.tokenHash,
      videoOtpExpiresAt: decision.expiresAtIst,
    });
  }

  // Share card + unified coach email after response — UI must not wait on SMTP.
  const coachInfo = recipient.coachInfo;
  if (coachInfo?.email && userInfo?.userName) {
    const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
      userId: payload.userId,
      testimonialId: existing.id,
      nonce: decision.nonce,
      channel: 'unified',
      expiresAtMs: decision.expiresAtMs,
    });
    const finalBeforePath = photoUpdates.beforeImagePath ?? existing.before_image_path;
    const finalAfterPath = photoUpdates.afterImagePath ?? existing.after_image_path;
    const finalHealthVideo = slots.has('health') ? payload.healthVideoPath : (existing.health_video_path ?? null);
    const finalBusinessVideo = slots.has('business') ? payload.businessVideoPath : (existing.business_video_path ?? null);
    const resolvedDuration = photoUpdates.durationText ?? existing.duration_text;
    const emailChangedSlots = [...payload.dirtySlots];
    if (
      photoUpdates.durationText !== undefined
      && String(photoUpdates.durationText).trim() !== String(existing.duration_text ?? '').trim()
      && !emailChangedSlots.includes('duration')
    ) {
      emailChangedSlots.push('duration');
    }

    const prevBeforeWeight = existing.before_weight_kg != null ? Number(existing.before_weight_kg) : null;
    const prevAfterWeight = existing.after_weight_kg != null ? Number(existing.after_weight_kg) : null;
    const newBeforeWeight = photoUpdates.beforeWeightKg !== undefined
      ? (photoUpdates.beforeWeightKg != null ? Number(photoUpdates.beforeWeightKg) : null)
      : prevBeforeWeight;
    const newAfterWeight = photoUpdates.afterWeightKg !== undefined
      ? (photoUpdates.afterWeightKg != null ? Number(photoUpdates.afterWeightKg) : null)
      : prevAfterWeight;

    const beforeWeightDiffers = photoUpdates.beforeWeightKg !== undefined && (
      (prevBeforeWeight === null && newBeforeWeight !== null)
      || (prevBeforeWeight !== null && newBeforeWeight !== null && newBeforeWeight !== prevBeforeWeight)
    );
    const afterWeightDiffers = photoUpdates.afterWeightKg !== undefined && (
      (prevAfterWeight === null && newAfterWeight !== null)
      || (prevAfterWeight !== null && newAfterWeight !== null && newAfterWeight !== prevAfterWeight)
    );

    if ((beforeWeightDiffers || afterWeightDiffers) && !emailChangedSlots.includes('weight')) {
      emailChangedSlots.push('weight');
    }

    if (
      photoUpdates.goalType !== undefined
      && String(photoUpdates.goalType).trim() !== String(existing.goal_type ?? '').trim()
      && !emailChangedSlots.includes('goal')
    ) {
      emailChangedSlots.push('goal');
    }

    scheduleDeferredCoachDelivery('unified share-card + coach email', async () => {
      const collageFromPayload = Boolean(
        payload.beforeImageBase64
        && payload.afterImageBase64
        && payload.beforeImageBase64 === payload.afterImageBase64,
      );
      const shareAsCollageHint = payload.uploadSource === 'manual'
        ? false
        : (collageFromPayload || isShareAsCollagePair({
          beforePath: finalBeforePath,
          afterPath: finalAfterPath,
        }));
      const shareCardExtras = {
        beforeImagePath: finalBeforePath,
        afterImagePath: finalAfterPath,
        beforeImageBase64: payload.beforeImageBase64,
        afterImageBase64: payload.afterImageBase64,
        memberName: userInfo.userName,
        beforeWeightKg: photoUpdates.beforeWeightKg ?? existing.before_weight_kg,
        afterWeightKg: photoUpdates.afterWeightKg ?? existing.after_weight_kg,
        goalType: photoUpdates.goalType ?? existing.goal_type,
        durationText: resolvedDuration,
        recoveredHealthIssues: resolvedHealthIssues,
        shareAsCollage: shareAsCollageHint,
      };
      // Never let share-card compose/upload block the OTP email.
      let shareCardPath = null;
      try {
        shareCardPath = await uploadShareCardImage(
          payload.userId,
          payload.shareCardImageBase64,
          shareCardExtras,
        );
      } catch (err) {
        logger.warn('[testimonials.service] Share card upload failed; sending OTP email without tap-preview', {
          userId: payload.userId,
          message: err?.message || String(err),
        });
      }
      await sendUnifiedCoachEmail({
        userId: payload.userId,
        testimonialId: existing.id,
        coachId: userInfo.coachId ?? recipient.coachId,
        coachName: coachInfo.name ?? '',
        coachEmail: coachInfo.email,
        memberName: userInfo.userName,
        approveUrl,
        rejectUrl,
        changedSlots: emailChangedSlots,
        shareAsCollageHint,
        goalType: photoUpdates.goalType ?? existing.goal_type,
        beforeWeight: photoUpdates.beforeWeightKg ?? existing.before_weight_kg,
        afterWeight: photoUpdates.afterWeightKg ?? existing.after_weight_kg,
        durationText: resolvedDuration,
        beforeImagePath: finalBeforePath,
        afterImagePath: finalAfterPath,
        // Keep previous paths for the Previous Transformation Card (even if first real After).
        previousBeforeImagePath: existing.before_image_path ?? null,
        previousAfterImagePath: existing.after_image_path ?? null,
        previousBeforeWeight: existing.before_weight_kg,
        previousAfterWeight: existing.after_weight_kg,
        previousGoalType: existing.goal_type,
        previousDurationText: existing.duration_text,
        previousRecoveredHealthIssues: existing.recovered_health_issues ?? [],
        healthVideoPath: finalHealthVideo,
        businessVideoPath: finalBusinessVideo,
        recoveredHealthIssues: resolvedHealthIssues,
        isComplete,
        shareCardReady: Boolean(shareCardPath),
      });
    });
  }

  const finalStatus = (photoNeedsOtp || issuesOtpChannel === 'photo')
    ? 'pending'
    : (photoDbUpdates.status ?? existing.status);
  const finalVideoStatus = (hasVideoDirty || issuesOtpChannel === 'video')
    ? 'pending'
    : (existing.video_status ?? 'none');
  const display = await enrichTestimonialForDisplay(await repo.findByUserId(payload.userId));
  if (display) {
    display.sponsorName = coachInfo?.name ? String(coachInfo.name).trim() : null;
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Updates submitted for approval. Your coach will receive an email with Approve and Reject buttons.',
      testimonialId: existing.id,
      status: finalStatus,
      videoStatus: finalVideoStatus,
      otpSent: true,
      testimonial: display,
      otpExpiresAt: decision.expiresAtIst,
      otpValidityHours: TESTIMONIAL_OTP_VALIDITY_HOURS,
      sponsorName: coachInfo?.name ? String(coachInfo.name).trim() : null,
    },
  };
}

/**
 * Verify a unified OTP that was generated by submitAllEdits.
 * Marks both photo status and video status as 'verified' where pending.
 */
export async function verifyUnifiedOtp(rawBody) {
  const { userId, otp } = validateVerifyUnifiedOtp(rawBody);

  const row = await repo.findByUserId(userId);
  if (!row) throw new ValidationError(404, 'Testimonial not found');
  if (!row.otp_hash || isRejectedDecisionHash(row.otp_hash)) {
    throw new ValidationError(422, 'No pending verification found. Please re-submit your updates.');
  }
  if (isDecisionTokenHash(row.otp_hash)) {
    throw new ValidationError(422, 'Approval is handled directly via the Approve / Reject button in your coach email.');
  }

  const now = new Date();
  const istNow = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const expiry = new Date(row.otp_expires_at);
  if (istNow > expiry) {
    throw new ValidationError(422, 'OTP has expired. Use Resend OTP to send a new code to your sponsor.');
  }

  const valid = await bcrypt.compare(otp, row.otp_hash);
  if (!valid) throw new ValidationError(422, 'Invalid OTP. Please check with your coach and try again.');

  const verifiedAt = nowUtc();

  // Mark photo as verified if it was pending (or incomplete with a complete pair + OTP)
  const photoPending = row.status === 'pending'
    || (row.status === 'incomplete' && hasCompletePhotoTestimonial(row));
  const videoPending = (row.video_status ?? 'none') === 'pending';

  const photoUpdates = { otpHash: null, otpExpiresAt: null };
  if (photoPending) {
    photoUpdates.status = 'verified';
    photoUpdates.verifiedAt = verifiedAt;
  }
  await repo.updateTestimonial(row.id, photoUpdates);

  if (videoPending) {
    await repo.updateTestimonialVideos(row.id, {
      videoStatus: 'verified',
      videoOtpHash: null,
      videoOtpExpiresAt: null,
      videoVerifiedAt: verifiedAt,
    });
  }

  await repo.clearBaselineSnapshot(userId);

  try {
    const { maybeAutoSendDisplayConsentOtp } = await import('./websiteDisplayConsent.service.js');
    const latest = await repo.findByUserId(userId);
    await maybeAutoSendDisplayConsentOtp(latest);
  } catch {
    /* non-fatal — member display-consent OTP */
  }

  const verifiedItems = [
    photoPending && 'photos',
    videoPending && 'videos',
  ].filter(Boolean).join(' and ');

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: verifiedItems
        ? `Your ${verifiedItems} have been verified successfully.`
        : 'Verification complete.',
    },
  };
}

/**
 * Resend the Approve / Reject approval email to the sponsor for a pending submission.
 */
export async function resendUnifiedOtp(rawBody) {
  const { userId } = validateResendUnifiedOtp(rawBody);

  const row = await repo.findByUserId(userId);
  if (!row) throw new ValidationError(404, 'Testimonial not found');

  const photoPending = row.status === 'pending';
  const videoPending = (row.video_status ?? 'none') === 'pending';
  if (!photoPending && !videoPending) {
    throw new ValidationError(422, 'Nothing is awaiting coach approval.');
  }

  const recipient = await resolveVerificationRecipient(userId);
  if (recipient?.selfLinked) {
    throw new ValidationError(422, SELF_COACH_LINK_MESSAGE);
  }
  if (!recipient?.coachId) {
    throw new ValidationError(422, 'You do not have a sponsor or co-coach assigned yet.');
  }
  const userInfo = { coachId: recipient.coachId, userName: recipient.userName, phoneNumber: recipient.phoneNumber };
  const coachInfo = recipient.coachInfo;
  if (!coachInfo?.email) {
    throw new ValidationError(422, 'Sponsor email is not available. Please contact support.');
  }

  const decision = issueCoachDecision(TESTIMONIAL_OTP_VALIDITY_HOURS);

  // Keep testimonials_table.coach_id in sync with team_table so the approval authorizes the real coach.
  await repo.updateTestimonial(row.id, {
    coachId: recipient.coachId,
    otpHash: decision.tokenHash,
    otpExpiresAt: decision.expiresAtIst,
  });
  if (videoPending || isPendingDecisionHash(row.video_otp_hash)) {
    await repo.updateTestimonialVideos(row.id, {
      videoOtpHash: decision.tokenHash,
      videoOtpExpiresAt: decision.expiresAtIst,
    });
  }

  const isComplete = hasCompletePhotoTestimonial({
    ...row,
    before_image_path: row.before_image_path,
    after_image_path: row.after_image_path,
    status: row.status,
  });

  // Rebuild share card from current DB paths so Resend never links a stale JPEG.
  // Failures must not block the approval email.
  let shareCardReady = false;
  if (isComplete && row.before_image_path && row.after_image_path) {
    try {
      const shareCardPath = await uploadShareCardImage(userId, null, {
        beforeImagePath: row.before_image_path,
        afterImagePath: row.after_image_path,
        memberName: userInfo.userName,
        beforeWeightKg: row.before_weight_kg,
        afterWeightKg: row.after_weight_kg,
        goalType: row.goal_type,
        durationText: row.duration_text,
        recoveredHealthIssues: row.recovered_health_issues ?? [],
      });
      shareCardReady = Boolean(shareCardPath);
    } catch (err) {
      logger.warn('[testimonials.service] Resend share card failed; sending approval email without tap-preview', {
        userId,
        message: err?.message || String(err),
      });
    }
  }

  const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
    userId,
    testimonialId: row.id,
    nonce: decision.nonce,
    channel: 'unified',
    expiresAtMs: decision.expiresAtMs,
  });

  await sendUnifiedCoachEmail({
    userId,
    testimonialId: row.id,
    coachId: userInfo.coachId ?? recipient.coachId,
    coachName: coachInfo.name ?? '',
    coachEmail: coachInfo.email,
    memberName: userInfo.userName,
    approveUrl,
    rejectUrl,
    changedSlots: [],
    goalType: row.goal_type,
    beforeWeight: row.before_weight_kg,
    afterWeight: row.after_weight_kg,
    durationText: row.duration_text,
    beforeImagePath: row.before_image_path,
    afterImagePath: row.after_image_path,
    previousBeforeImagePath: null,
    previousAfterImagePath: null,
    healthVideoPath: row.health_video_path,
    businessVideoPath: row.business_video_path,
    recoveredHealthIssues: row.recovered_health_issues ?? [],
    isComplete,
    userId,
    shareCardReady,
  });

  const display = await enrichTestimonialForDisplay(await repo.findByUserId(userId));
  if (display) {
    display.sponsorName = coachInfo.name ? String(coachInfo.name).trim() : null;
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: `A new approval email was sent to your sponsor${coachInfo.name ? ` (${coachInfo.name})` : ''}.`,
      otpExpiresAt: decision.expiresAtIst,
      otpValidityHours: TESTIMONIAL_OTP_VALIDITY_HOURS,
      sponsorName: coachInfo.name ? String(coachInfo.name).trim() : null,
      testimonial: display,
    },
  };
}

/**
 * Coach health-issue edits on Transformation are not allowed.
 * Members edit their own issues via Mine submit/edit flows (OTP when needed).
 * Endpoint kept so older clients get a clear 403 instead of a silent no-op.
 */
export async function updateMemberHealthIssues(rawBody) {
  validateUpdateMemberHealthIssues(rawBody);
  throw new ValidationError(
    403,
    'Coaches cannot edit health issues for team members. Only the member can update their own health issues.',
  );
}

/**
 * Cancel a pending unified OTP approval flow and optionally restore pre-edit baseline data.
 */
export async function cancelUnifiedOtp(rawBody) {
  const { userId, restoreData } = validateCancelUnifiedOtp(rawBody);

  const row = await repo.findByUserId(userId);
  if (!row) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        message: 'No testimonial found to cancel.',
        testimonial: null,
      },
    };
  }

  // Load server-side baseline snapshot if restoreData is not provided or incomplete
  const serverSnapshot = await repo.getBaselineSnapshot(userId);
  const snapshot = (restoreData && typeof restoreData === 'object' && Object.keys(restoreData).length > 0)
    ? restoreData
    : serverSnapshot;

  const updates = {
    otpHash: null,
    otpExpiresAt: null,
  };
  const videoUpdates = {
    videoOtpHash: null,
    videoOtpExpiresAt: null,
  };

  if (snapshot && typeof snapshot === 'object') {
    const isComplete = hasCompletePhotoTestimonial(snapshot);
    if (snapshot.status !== undefined) {
      updates.status = snapshot.status;
    } else {
      updates.status = snapshot.verifiedAt || snapshot.verified_at || row.verified_at || isComplete ? 'verified' : 'incomplete';
    }

    if (snapshot.verifiedAt !== undefined) updates.verifiedAt = snapshot.verifiedAt;
    else if (snapshot.verified_at !== undefined) updates.verifiedAt = snapshot.verified_at;
    else if (updates.status === 'verified') updates.verifiedAt = row.verified_at || nowUtc();

    const beforePath = snapshot.beforeImagePath ?? snapshot.before_image_path;
    if (beforePath !== undefined) updates.beforeImagePath = beforePath;

    const afterPath = snapshot.afterImagePath ?? snapshot.after_image_path;
    if (afterPath !== undefined) updates.afterImagePath = afterPath;

    const beforeKg = snapshot.beforeWeightKg ?? snapshot.before_weight_kg;
    if (beforeKg !== undefined) updates.beforeWeightKg = beforeKg;

    const afterKg = snapshot.afterWeightKg ?? snapshot.after_weight_kg;
    if (afterKg !== undefined) updates.afterWeightKg = afterKg;

    const goal = snapshot.goalType ?? snapshot.goal_type;
    if (goal !== undefined) updates.goalType = goal;

    const duration = snapshot.durationText ?? snapshot.duration_text;
    if (duration !== undefined) updates.durationText = duration;

    const issues = snapshot.recoveredHealthIssues ?? snapshot.recovered_health_issues;
    if (issues !== undefined) updates.recoveredHealthIssues = normalizeHealthIssuesList(issues);

    if (snapshot.videoStatus !== undefined || snapshot.video_status !== undefined) {
      videoUpdates.videoStatus = snapshot.videoStatus ?? snapshot.video_status;
    } else {
      videoUpdates.videoStatus = row.video_verified_at ? 'verified' : 'none';
    }
    const healthVid = snapshot.healthVideoPath ?? snapshot.health_video_path;
    if (healthVid !== undefined) videoUpdates.healthVideoPath = healthVid;
    const bizVid = snapshot.businessVideoPath ?? snapshot.business_video_path;
    if (bizVid !== undefined) videoUpdates.businessVideoPath = bizVid;

    if (updates.beforeImagePath || updates.afterImagePath) {
      await syncTestimonialPathsToProfileSafe({
        userId,
        beforeImagePath: updates.beforeImagePath || null,
        afterImagePath: updates.afterImagePath || null,
      });
    }
  } else {
    // If no snapshot exists (e.g. legacy pending submission),
    // and the row was previously verified, keep that approved photo.
    // A pending upload that was never approved is cleared below.
    if (row.verified_at) {
      updates.status = 'verified';
      updates.verifiedAt = row.verified_at;
    } else if (hasCompletePhotoTestimonial(row) && row.status === 'verified') {
      updates.status = 'verified';
      updates.verifiedAt = row.verified_at || nowUtc();
    } else {
      updates.status = 'incomplete';
    }
    if (row.video_verified_at) {
      videoUpdates.videoStatus = 'verified';
    } else {
      videoUpdates.videoStatus = 'none';
    }
  }

  if (shouldClearUnapprovedPhotosOnCancel({ snapshot, row })) {
    // Column is NOT NULL. Placeholder is the existing "no photo" path.
    const placeholder = repo.videoOnlyPlaceholderPath(userId);
    updates.beforeImagePath = placeholder;
    updates.afterImagePath = placeholder;
    updates.status = 'incomplete';
    updates.verifiedAt = null;
  }

  await repo.updateTestimonial(row.id, updates);
  await repo.updateTestimonialVideos(row.id, videoUpdates);
  await repo.clearBaselineSnapshot(userId);

  // DB paths revert, but share_card.jpg was already overwritten on submit —
  // restore the archived card (or recompose) so tap-preview matches Before/After.
  const restoredBefore = Object.prototype.hasOwnProperty.call(updates, 'beforeImagePath')
    ? updates.beforeImagePath
    : row.before_image_path;
  const restoredAfter = Object.prototype.hasOwnProperty.call(updates, 'afterImagePath')
    ? updates.afterImagePath
    : row.after_image_path;
  if (restoredBefore && restoredAfter && !repo.isVideoOnlyPlaceholder(restoredBefore)) {
    await restoreShareCardAfterCancel(userId, {
      beforeImagePath: restoredBefore,
      afterImagePath: restoredAfter,
      memberName: null,
      beforeWeightKg: updates.beforeWeightKg ?? row.before_weight_kg,
      afterWeightKg: updates.afterWeightKg ?? row.after_weight_kg,
      goalType: updates.goalType ?? row.goal_type,
      durationText: updates.durationText ?? row.duration_text,
      recoveredHealthIssues: updates.recoveredHealthIssues ?? row.recovered_health_issues ?? [],
    });
  }

  const updatedRow = await repo.findByUserId(userId);
  try {
    await cancelApproval({
      approvalType: APPROVAL_TYPE_TESTIMONIAL,
      entityId: String(row.id),
      requesterUserId: userId,
      actor: { userId },
      reason: 'Cancelled by member',
    });
  } catch {
    /* non-fatal — centralized audit sync */
  }
  const display = await enrichTestimonialForDisplay(updatedRow);

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Pending approval cancelled and changes reverted.',
      testimonial: display,
    },
  };
}

/**
 * Delete the member's transformation photo, weights, and duration.
 * Soft-deletes the row when no result videos exist; otherwise resets photo/weight fields.
 */
export async function deleteTransformationPhoto(rawBody) {
  const { userId } = validateDeleteTransformationPhoto(rawBody);
  const row = await repo.findByUserId(userId);
  if (!row) {
    return {
      httpStatus: 200,
      body: { success: true, deleted: true, testimonial: null },
    };
  }

  await repo.clearBaselineSnapshot(userId);

  const hasVideos = Boolean(row.health_video_path || row.business_video_path);
  if (hasVideos) {
    await repo.clearTransformationPhotoFields(row.id, userId);
    const updatedRow = await repo.findByUserId(userId);
    const display = await enrichTestimonialForDisplay(updatedRow);
    return {
      httpStatus: 200,
      body: { success: true, deleted: true, testimonial: display },
    };
  }

  await repo.softDeleteTestimonial(row.id);
  return {
    httpStatus: 200,
    body: { success: true, deleted: true, testimonial: null },
  };
}

async function executeTestimonialDecisionTransition({
  row,
  userId,
  memberName,
  photoPending,
  videoPending,
  matchesPhotoHash = false,
  matchesVideoHash = false,
  action,
}) {
  if (action === 'approve') {
    const verifiedAt = nowUtc();
    if (photoPending || matchesPhotoHash) {
      await repo.updateTestimonial(row.id, {
        otpHash: null,
        otpExpiresAt: null,
        ...(photoPending ? { status: 'verified', verifiedAt } : {}),
      });
    }
    if (videoPending || matchesVideoHash) {
      await repo.updateTestimonialVideos(row.id, {
        videoOtpHash: null,
        videoOtpExpiresAt: null,
        ...(videoPending ? { videoStatus: 'verified', videoVerifiedAt: verifiedAt } : {}),
      });
    }
    await repo.clearBaselineSnapshot(userId);

    try {
      const { bustPortfolioTeamMediaCache } = await import(
        '../coach-portfolio/api/public-team-media.service.js'
      );
      bustCoachTestimonialsListCache(row.coach_id);
    bustPortfolioTeamMediaCache(row.coach_id);
    } catch {
      /* non-fatal — public site cache refresh */
    }

    try {
      const { maybeAutoSendDisplayConsentOtp } = await import('./websiteDisplayConsent.service.js');
      const latest = await repo.findByUserId(userId);
      await maybeAutoSendDisplayConsentOtp(latest);
    } catch {
      /* non-fatal — member display-consent OTP */
    }

    logger.info('[testimonials] Coach approved via email button', {
      userId,
      testimonialId: row.id,
      photoPending,
      videoPending,
    });

    return {
      httpStatus: 200,
      resultStatus: 'approved',
      memberName,
      detail: `${memberName}'s transformation has been approved.`,
      html: renderCoachDecisionHtml({ resultStatus: 'approved', memberName }),
    };
  }

  // Coach clicked Reject — mark rejected (not accepted by coach).
  if (photoPending) {
    await repo.updateTestimonial(row.id, {
      status: 'incomplete',
      verifiedAt: null,
      otpHash: COACH_REJECTED_MARKER,
      otpExpiresAt: null,
    });
  } else if (matchesPhotoHash) {
    await repo.updateTestimonial(row.id, {
      otpHash: null,
      otpExpiresAt: null,
    });
  }

  if (videoPending) {
    await repo.updateTestimonialVideos(row.id, {
      videoStatus: 'none',
      videoVerifiedAt: null,
      videoOtpHash: COACH_REJECTED_MARKER,
      videoOtpExpiresAt: null,
    });
  } else if (matchesVideoHash) {
    await repo.updateTestimonialVideos(row.id, {
      videoOtpHash: null,
      videoOtpExpiresAt: null,
    });
  }

  await repo.clearBaselineSnapshot(userId);

  try {
    const { bustPortfolioTeamMediaCache } = await import(
      '../coach-portfolio/api/public-team-media.service.js'
    );
    bustCoachTestimonialsListCache(row.coach_id);
    bustPortfolioTeamMediaCache(row.coach_id);
  } catch {
    /* non-fatal — public site cache refresh */
  }

  logger.info('[testimonials] Coach rejected via email button', {
    userId,
    testimonialId: row.id,
    photoPending,
    videoPending,
  });

  return {
    httpStatus: 200,
    resultStatus: 'rejected',
    memberName,
    detail: `${memberName}'s transformation was marked as rejected.`,
    html: renderCoachDecisionHtml({ resultStatus: 'rejected', memberName }),
  };
}

/**
 * Workflow entry point invoked by the centralized approval service.
 */
export async function applyTestimonialCoachDecisionByContext({
  userId,
  testimonialId = null,
  channel = 'unified',
  action = 'approve',
} = {}) {
  const row = (testimonialId ? await repo.findById(testimonialId) : null)
    || (userId ? await repo.findByUserId(userId) : null);
  if (!row) {
    throw new ValidationError(404, 'Transformation record not found.');
  }

  let memberName = 'Member';
  try {
    const userInfo = await repo.findCoachIdForUser(row.user_id);
    if (userInfo?.userName) memberName = String(userInfo.userName).trim() || 'Member';
  } catch {
    // Non-fatal — keep fallback label.
  }

  const photoPending = channel !== 'video' && (
    row.status === 'pending'
    || channel === 'photo'
    || (row.status === 'incomplete' && hasCompletePhotoTestimonial(row))
  );
  const videoPending = (channel === 'video' || channel === 'unified')
    && ((row.video_status ?? 'none') === 'pending' || channel === 'video');

  return executeTestimonialDecisionTransition({
    row,
    userId: row.user_id,
    memberName,
    photoPending,
    videoPending,
    matchesPhotoHash: photoPending,
    matchesVideoHash: videoPending,
    action,
  });
}

/**
 * Apply a signed coach Approve / Reject decision from legacy v1 emailed action buttons
 * or delegate v2 tokens to the centralized approval service.
 */
export async function applyCoachTestimonialDecision(rawToken) {
  const verified = verifyCoachDecisionToken(rawToken);
  if (!verified.valid) {
    const resultStatus = verified.reason === 'expired' ? 'expired' : 'invalid';
    return {
      httpStatus: resultStatus === 'expired' ? 410 : 400,
      resultStatus,
      html: renderCoachDecisionHtml({ resultStatus }),
    };
  }

  const { userId, testimonialId, nonce, action, channel } = verified.payload;
  const row = (await repo.findById(testimonialId)) || (await repo.findByUserId(userId));
  if (!row || Number(row.user_id) !== Number(userId)) {
    return {
      httpStatus: 404,
      resultStatus: 'invalid',
      html: renderCoachDecisionHtml({ resultStatus: 'invalid' }),
    };
  }

  let memberName = 'Member';
  try {
    const userInfo = await repo.findCoachIdForUser(userId);
    if (userInfo?.userName) memberName = String(userInfo.userName).trim() || 'Member';
  } catch {
    // Non-fatal — keep fallback label.
  }

  const expectedHash = hashDecisionNonce(nonce);
  const matchesPhotoHash = row.otp_hash === expectedHash;
  const matchesVideoHash = row.video_otp_hash === expectedHash;
  const tokenMatches = channel === 'video'
    ? (matchesVideoHash || matchesPhotoHash)
    : (matchesPhotoHash || matchesVideoHash);

  if (!tokenMatches) {
    let resultStatus = 'superseded';
    if (isRejectedDecisionHash(row.otp_hash) || isRejectedDecisionHash(row.video_otp_hash)) {
      resultStatus = 'already_rejected';
    } else if (
      (channel === 'video' && row.video_status === 'verified' && !row.video_otp_hash)
      || (channel !== 'video' && row.status === 'verified' && !row.otp_hash)
    ) {
      resultStatus = 'already_approved';
    }
    return {
      httpStatus: 200,
      resultStatus,
      memberName,
      html: renderCoachDecisionHtml({ resultStatus, memberName }),
    };
  }

  const expiryColumn = channel === 'video'
    ? (row.video_otp_expires_at || row.otp_expires_at)
    : (row.otp_expires_at || row.video_otp_expires_at);
  if (expiryColumn && isOtpExpired(expiryColumn)) {
    return {
      httpStatus: 410,
      resultStatus: 'expired',
      memberName,
      html: renderCoachDecisionHtml({ resultStatus: 'expired', memberName }),
    };
  }

  const photoPending = channel !== 'video' && (
    row.status === 'pending'
    || channel === 'photo'
    || (row.status === 'incomplete' && hasCompletePhotoTestimonial(row))
  );
  const videoPending = (channel === 'video' || channel === 'unified')
    && ((row.video_status ?? 'none') === 'pending' || channel === 'video');

  return executeTestimonialDecisionTransition({
    row,
    userId,
    memberName,
    photoPending,
    videoPending,
    matchesPhotoHash,
    matchesVideoHash,
    action,
  });
}

/**
 * HTTP handler adapter for /api/testimonials/coach-decision (backward compatible
 * wrapper supporting both legacy v1 tokens and centralized v2 tokens).
 */
export async function handleCoachDecisionRequest(req) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    return {
      httpStatus: 405,
      html: renderCoachDecisionHtml({ resultStatus: 'invalid' }),
    };
  }
  const token = String(req?.body?.token || req?.query?.token || '').trim();
  if (!token) {
    return {
      httpStatus: 400,
      html: renderCoachDecisionHtml({ resultStatus: 'invalid' }),
    };
  }
  // Centralized v2 tokens carry `approvalType` inside base64url payload.
  try {
    const encoded = token.split('.')[0];
    const parsed = encoded ? JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) : null;
    if (parsed?.v === 2 && parsed?.requestId) {
      return handleApprovalActionHttpRequest(req);
    }
  } catch {
    /* fall through to legacy v1 verifier */
  }
  return applyCoachTestimonialDecision(token);
}
