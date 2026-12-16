/**
 * testimonials.repository.js — Data layer for testimonials_table + MySQL Storage.
 * The ONLY place in this feature that talks to the database or storage.
 */
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { getPrisma } from '../../shared/lib/prisma.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import logger from '../../shared/lib/logger.js';
import {
  memberHasVisibleTransformationPhoto,
  seedTestimonialFromProfilePhotos,
} from './domain/profileTransformationPhotos.seed.js';
import { resolveCoCoachPartnerId } from './domain/otpRecipient.rules.js';
import {
  isRealImagePath,
  orderTeamMembersDirectFirst,
} from './domain/testimonials-list.pagination.js';
import { isRejectedDecisionHash } from './domain/coachDecision.rules.js';
import { isActiveTeamStatus } from '../../utils/teamHierarchyBuilder.js';

const TABLE = 'testimonials_table';
const BUCKET = 'testimonials';

/** Sentinel storage path — video-only uploads have no real before/after photos. */
export function videoOnlyPlaceholderPath(userId) {
  return `${userId}/${userId}_video_only_placeholder.jpg`;
}

export function isVideoOnlyPlaceholder(path) {
  return typeof path === 'string' && path.endsWith('_video_only_placeholder.jpg');
}
const SIGNED_URL_EXPIRY_SECONDS = 12 * 60 * 60; // 12 h — in-app display. A kept-open screen reuses the link.
const EMAIL_SIGNED_URL_EXPIRY_SECONDS = 604800; // 7 days — coach email

/** Stable path for the Transformation share card embedded in coach OTP emails. */
export function shareCardStoragePath(userId) {
  return `${userId}/share_card.jpg`;
}

/** Previous share card kept one generation back for Previous | New email compare. */
export function previousShareCardStoragePath(userId) {
  return `${userId}/share_card_prev.jpg`;
}

// ─── Storage helpers ──────────────────────────────────────────────────────────

/**
 * Upload a base64-encoded image to the testimonials MySQL Storage bucket.
 * @param {string} base64 - raw base64 string (no data URI prefix)
 * @param {string} path   - storage object path, e.g. "42/before_1720000000000.jpg"
 * @returns {string} path stored
 */
export async function uploadImage(base64, path) {
  const db = getMysqlClient();

  // Strip data-URI prefix if present (e.g. "data:image/jpeg;base64,...")
  const cleaned = base64.replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(cleaned, 'base64');

  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, buffer, { contentType: 'image/jpeg', upsert: true });

  if (error) {
    logger.error('[testimonials.repo] Storage upload failed', { path, error });
    throw error;
  }
  return path;
}

/**
 * Upload a base64-encoded video to the testimonials MySQL Storage bucket.
 * Supports mp4 / mov / quicktime — content-type is set based on the data-URI prefix
 * or defaults to video/mp4.
 * @param {string} base64 - raw base64 string (with or without data-URI prefix)
 * @param {string} path   - storage object path, e.g. "42/health_video_1720000000000.mp4"
 * @returns {string} path stored
 */
export async function uploadVideo(base64, path) {
  const db = getMysqlClient();

  // Detect MIME type from data-URI prefix, fallback to video/mp4
  const mimeMatch = base64.match(/^data:([^;]+);base64,/);
  const mimeType  = mimeMatch ? mimeMatch[1] : 'video/mp4';

  const cleaned = base64.replace(/^data:[^;]+;base64,/, '');
  const buffer  = Buffer.from(cleaned, 'base64');

  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, buffer, { contentType: mimeType, upsert: true });

  if (error) {
    logger.error('[testimonials.repo] Video upload failed', { path, error });
    throw error;
  }
  return path;
}

/**
 * Create a short-lived signed URL for direct client-side video upload (bypasses API payload limits).
 * @param {string} path
 * @returns {Promise<{ path: string, token: string, signedUrl: string }>}
 */
export async function createSignedUploadUrl(path) {
  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .createSignedUploadUrl(path, { upsert: true });

  if (error) {
    logger.error('[testimonials.repo] Signed upload URL failed', { path, error });
    throw error;
  }
  return data;
}

/**
 * Save baseline snapshot for a member undergoing edit approval.
 */
export async function saveBaselineSnapshot(userId, snapshot) {
  if (!userId || !snapshot) return;
  try {
    const db = getMysqlClient();
    const buffer = Buffer.from(JSON.stringify(snapshot));
    await db.storage
      .from(BUCKET)
      .upload(`${userId}/baseline_snapshot.json`, buffer, { contentType: 'application/json', upsert: true });
  } catch (err) {
    logger.warn('[testimonials.repo] saveBaselineSnapshot failed', { userId, error: err?.message });
  }
}

/**
 * Retrieve baseline snapshot for reverting pending edits.
 */
export async function getBaselineSnapshot(userId) {
  if (!userId) return null;
  try {
    const db = getMysqlClient();
    const { data, error } = await db.storage
      .from(BUCKET)
      .download(`${userId}/baseline_snapshot.json`);
    if (error || !data) return null;
    const text = await data.text();
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Clear baseline snapshot after verification or cancellation.
 */
export async function clearBaselineSnapshot(userId) {
  if (!userId) return;
  try {
    const db = getMysqlClient();
    await db.storage
      .from(BUCKET)
      .remove([`${userId}/baseline_snapshot.json`]);
  } catch {}
}

/**
 * Check whether a storage object exists at the given path.
 * @param {string} path
 * @returns {Promise<boolean>}
 */
export async function objectExists(path) {
  if (!path) return false;
  const slash = path.lastIndexOf('/');
  const folder = slash >= 0 ? path.slice(0, slash) : '';
  const filename = slash >= 0 ? path.slice(slash + 1) : path;

  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .list(folder, { search: filename, limit: 1 });

  if (error) {
    logger.warn('[testimonials.repo] Storage list failed', { path, error });
    return false;
  }
  return (data || []).some((entry) => entry.name === filename);
}

function throwStorageError(operation, path, error) {
  logger.error(`[testimonials.repo] Storage ${operation} failed`, { path, error });
  const err = new Error(error?.message || `Video storage ${operation} failed`);
  const statusCode = Number(error?.statusCode);
  err.status = Number.isFinite(statusCode) && statusCode >= 400 && statusCode < 600
    ? statusCode
    : 502;
  throw err;
}

/**
 * Upload a raw buffer to storage.
 * @param {string} path
 * @param {Buffer} buffer
 * @param {string} [contentType='video/mp4']
 */
export async function uploadBuffer(path, buffer, contentType = 'video/mp4') {
  const db = getMysqlClient();
  const body = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const isImage = String(contentType || '').startsWith('image/');
  const { error } = await db.storage
    .from(BUCKET)
    .upload(path, body, {
      contentType,
      upsert: true,
      // Share-card JPEGs reuse one path. A cached object kept the previous card in coach mail.
      ...(isImage ? { cacheControl: '0' } : {}),
    });

  if (error) throwStorageError('upload', path, error);
  return path;
}

/**
 * Download a storage object as a Buffer.
 * @param {string} path
 * @param {{ retries?: number }} [opts]
 * @returns {Promise<Buffer>}
 */
export async function downloadBuffer(path, { retries = 3 } = {}) {
  const db = getMysqlClient();
  let lastError;

  for (let attempt = 0; attempt < retries; attempt++) {
    const { data, error } = await db.storage.from(BUCKET).download(path);
    if (!error && data) {
      return Buffer.from(await data.arrayBuffer());
    }
    lastError = error;
    if (attempt < retries - 1) {
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }

  throwStorageError('download', path, lastError);
}

/**
 * Remove one or more objects from storage.
 * @param {string[]} paths
 */
export async function removePaths(paths) {
  if (!paths?.length) return;
  const db = getMysqlClient();
  const { error } = await db.storage.from(BUCKET).remove(paths);
  if (error) {
    logger.warn('[testimonials.repo] Failed to remove storage paths', { paths, error });
  }
}

/**
 * Generate a short-lived signed URL for in-app display.
 * @param {string} path
 * @returns {string|null} signed URL or null on error
 */
export async function getSignedUrl(path) {
  if (!path) return null;
  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .createSignedUrl(path, SIGNED_URL_EXPIRY_SECONDS);
  if (error) {
    logger.warn('[testimonials.repo] Failed to create signed URL', { path, error });
    return null;
  }
  return data?.signedUrl ?? null;
}

/**
 * Generate a long-lived signed URL for embedding in the coach email.
 * @param {string} path
 * @returns {string|null}
 */
export async function getEmailSignedUrl(path) {
  if (!path) return null;
  const db = getMysqlClient();
  const { data, error } = await db.storage
    .from(BUCKET)
    .createSignedUrl(path, EMAIL_SIGNED_URL_EXPIRY_SECONDS);
  if (error) {
    logger.warn('[testimonials.repo] Failed to create email signed URL', { path, error });
    return null;
  }
  return data?.signedUrl ?? null;
}

// ─── DB helpers ───────────────────────────────────────────────────────────────

/**
 * Find a user's active testimonial.
 * @param {number} userId
 * @returns {object|null}
 */
export async function findByUserId(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TABLE)
    .select('*')
    .eq('user_id', userId)
    .eq('is_deleted', false)
    .order('id', { ascending: false })
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * Find a testimonial by its PK.
 * @param {number} id
 * @returns {object|null}
 */
export async function findById(id) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TABLE)
    .select('*')
    .eq('id', id)
    .eq('is_deleted', false)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * Insert a new testimonial row.
 * @param {object} payload
 * @returns {object} inserted row
 */
export async function insertTestimonial(payload) {
  const db = getMysqlClient();
  const now = nowUtc();
  const { data, error } = await db
    .from(TABLE)
    .insert({
      user_id:                  payload.userId,
      coach_id:                 payload.coachId,
      before_image_path:        payload.beforeImagePath,
      after_image_path:         payload.afterImagePath,
      before_weight_kg:         payload.beforeWeightKg,
      after_weight_kg:          payload.afterWeightKg,
      goal_type:                payload.goalType,
      duration_text:            payload.durationText,
      status:                   payload.status ?? 'pending',
      otp_hash:                 payload.otpHash,
      otp_expires_at:           payload.otpExpiresAt,
      recovered_health_issues:  payload.recoveredHealthIssues ?? [],
      created_at:               now,
      updated_at:               now,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Create a minimal testimonial row so result videos can be stored without photo uploads.
 * Photo report treats these as "not uploaded" until real images are submitted.
 */
export async function insertVideoOnlyTestimonial({ userId, coachId }) {
  const placeholder = videoOnlyPlaceholderPath(userId);
  return insertTestimonial({
    userId,
    coachId,
    beforeImagePath: placeholder,
    afterImagePath:  placeholder,
    beforeWeightKg:  0,
    afterWeightKg:   0,
    goalType:        'loss',
    durationText:    '—',
    status:          'incomplete',
    otpHash:         null,
    otpExpiresAt:    null,
  });
}

/**
 * Update an existing testimonial (edit flow — always resets to pending).
 * @param {number} id
 * @param {object} payload - partial fields to update
 * @returns {object} updated row
 */
export async function updateTestimonial(id, payload) {
  const db = getMysqlClient();
  const updates = { updated_at: nowUtc() };
  if (payload.beforeImagePath       !== undefined) updates.before_image_path        = payload.beforeImagePath;
  if (payload.afterImagePath         !== undefined) updates.after_image_path         = payload.afterImagePath;
  if (payload.beforeWeightKg         !== undefined) updates.before_weight_kg         = payload.beforeWeightKg;
  if (payload.afterWeightKg          !== undefined) updates.after_weight_kg          = payload.afterWeightKg;
  if (payload.goalType               !== undefined) updates.goal_type                = payload.goalType;
  if (payload.durationText           !== undefined) updates.duration_text            = payload.durationText;
  if (payload.status                 !== undefined) updates.status                   = payload.status;
  if (payload.otpHash                !== undefined) updates.otp_hash                 = payload.otpHash;
  if (payload.otpExpiresAt           !== undefined) updates.otp_expires_at           = payload.otpExpiresAt;
  if (payload.coachId                !== undefined) updates.coach_id                 = payload.coachId;
  if (payload.verifiedAt             !== undefined) updates.verified_at              = payload.verifiedAt;
  if (payload.recoveredHealthIssues  !== undefined) updates.recovered_health_issues  = payload.recoveredHealthIssues;
  const toMysqlTimestamp = (val) => {
    if (val == null) return null;
    const d = val instanceof Date ? val : new Date(val);
    if (Number.isNaN(d.getTime())) return val;
    return d.toISOString().slice(0, 19).replace('T', ' ');
  };
  if (payload.websiteDisplayAgreed !== undefined) {
    updates.website_display_agreed = payload.websiteDisplayAgreed === true ? 1 : 0;
  }
  if (payload.websiteDisplayConsentAt !== undefined) {
    updates.website_display_consent_at = toMysqlTimestamp(payload.websiteDisplayConsentAt);
  }
  if (payload.websiteDisplayConsentRevokedAt !== undefined) {
    updates.website_display_consent_revoked_at = toMysqlTimestamp(payload.websiteDisplayConsentRevokedAt);
  }

  const { data, error } = await db
    .from(TABLE)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) {
    // Migration not applied yet — strip consent fields and retry core updates.
    if (
      /does not exist|unknown column|42703/i.test(String(error.message || error))
      && (
        updates.website_display_agreed !== undefined
        || updates.website_display_consent_at !== undefined
        || updates.website_display_consent_revoked_at !== undefined
      )
    ) {
      logger.warn('[testimonials.updateTestimonial] consent columns missing — run migration', {
        id,
        message: error.message || String(error),
      });
      delete updates.website_display_agreed;
      delete updates.website_display_consent_at;
      delete updates.website_display_consent_revoked_at;
      const retry = await db.from(TABLE).update(updates).eq('id', id).select().single();
      if (retry.error) throw retry.error;
      return retry.data;
    }
    throw error;
  }
  return data;
}

/**
 * Update the video-related columns of a testimonial row.
 * Only fields present on the payload object are written.
 * @param {number} id
 * @param {object} payload - partial video fields
 * @returns {object} updated row
 */
export async function updateTestimonialVideos(id, payload) {
  const db = getMysqlClient();
  const updates  = { updated_at: nowUtc() };
  if (payload.healthVideoPath    !== undefined) updates.health_video_path      = payload.healthVideoPath;
  if (payload.businessVideoPath  !== undefined) updates.business_video_path    = payload.businessVideoPath;
  if (payload.videoStatus        !== undefined) updates.video_status           = payload.videoStatus;
  if (payload.videoOtpHash       !== undefined) updates.video_otp_hash         = payload.videoOtpHash;
  if (payload.videoOtpExpiresAt  !== undefined) updates.video_otp_expires_at   = payload.videoOtpExpiresAt;
  if (payload.videoVerifiedAt    !== undefined) updates.video_verified_at      = payload.videoVerifiedAt;

  const { data, error } = await db
    .from(TABLE)
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Soft-delete a testimonial row when no photo or video data should remain.
 * @param {number} id
 */
export async function softDeleteTestimonial(id) {
  const db = getMysqlClient();
  const { error } = await db
    .from(TABLE)
    .update({
      is_deleted: true,
      status: 'incomplete',
      otp_hash: null,
      otp_expires_at: null,
      verified_at: null,
      updated_at: nowUtc(),
    })
    .eq('id', id);
  if (error) throw error;
}

/**
 * Reset photo, weight, and duration columns while keeping uploaded result videos intact.
 * @param {number} id
 * @param {number} userId
 */
export async function clearTransformationPhotoFields(id, userId) {
  const placeholder = videoOnlyPlaceholderPath(userId);
  return updateTestimonial(id, {
    beforeImagePath: placeholder,
    afterImagePath: placeholder,
    beforeWeightKg: 0,
    afterWeightKg: 0,
    goalType: 'loss',
    durationText: '—',
    status: 'incomplete',
    otpHash: null,
    otpExpiresAt: null,
    verifiedAt: null,
  });
}

/**
 * Fetch team members for a coach alongside their testimonial status.
 * scope:
 *   - direct (default): reporting downline with inactive-coach rollup
 *   - full: every member in the reporting hierarchy recursively
 *
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @returns {Array<{ user: object, testimonial: object|null }>}
 */
/**
 * List reporting members + latest testimonial rows (narrow columns — no SELECT *).
 * Does NOT sign URLs — caller paginates then signs only the page.
 *
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @returns {Promise<Array<{ user: object, testimonial: object|null }>>}
 */
const LIST_COLUMNS_BASE = [
  'id',
  'user_id',
  'before_image_path',
  'after_image_path',
  'before_weight_kg',
  'after_weight_kg',
  'goal_type',
  'duration_text',
  'status',
  'otp_hash',
  'verified_at',
  'created_at',
  'updated_at',
  'health_video_path',
  'business_video_path',
  'video_status',
  'video_otp_hash',
  'video_verified_at',
  'recovered_health_issues',
];
const LIST_COLUMNS_CONSENT = [
  'website_display_agreed',
  'website_display_consent_at',
  'website_display_consent_revoked_at',
];

/**
 * Latest testimonial row per member. Does not sign URLs.
 * @param {Array<{ UserId: number }>} members
 * @returns {Promise<Array<{ user: object, testimonial: object|null, canEditHealthIssues: boolean }>>}
 */
async function attachLatestTestimonialRows(members) {
  if (!members || members.length === 0) return [];

  const memberIds = members.map((m) => m.UserId);
  const db = getMysqlClient();

  // Narrow select — otp_hash / video_otp_hash are stripped immediately after computing rejection flags.
  // Consent columns are optional until migration add_website_display_consent_to_testimonials runs.
  let testimonials = null;
  let testErr = null;
  ({ data: testimonials, error: testErr } = await db
    .from(TABLE)
    .select([...LIST_COLUMNS_BASE, ...LIST_COLUMNS_CONSENT].join(', '))
    .in('user_id', memberIds)
    .eq('is_deleted', false)
    .order('id', { ascending: false }));
  if (testErr && /website_display|does not exist|unknown column|42703/i.test(String(testErr.message || testErr))) {
    logger.warn('[testimonials.listForCoach] consent columns missing — run migration; falling back', {
      message: testErr.message || String(testErr),
    });
    ({ data: testimonials, error: testErr } = await db
      .from(TABLE)
      .select(LIST_COLUMNS_BASE.join(', '))
      .in('user_id', memberIds)
      .eq('is_deleted', false)
      .order('id', { ascending: false }));
  }
  if (testErr) throw testErr;

  const testimonialMap = {};
  for (const t of (testimonials || [])) {
    if (!testimonialMap[t.user_id]) {
      const sanitized = {
        ...t,
        _photoRejected: isRejectedDecisionHash(t.otp_hash),
        _videoRejected: isRejectedDecisionHash(t.video_otp_hash),
      };
      delete sanitized.otp_hash;
      delete sanitized.video_otp_hash;
      testimonialMap[t.user_id] = sanitized;
    }
  }

  // Coaches may view downline health issues but never edit them on Transformation.
  return members.map((m) => ({
    user: m,
    testimonial: testimonialMap[m.UserId] ?? null,
    canEditHealthIssues: false,
  }));
}

export async function listForCoach(coachId, scope = 'direct') {
  const resolvedContext = await loadTeamReportingContext(coachId);
  const members = await fetchReportingTeamMembers(coachId, scope, resolvedContext);
  const rows = await attachLatestTestimonialRows(members);

  if (scope === 'full' || scope === 'team') {
    await mergeProfileTransformationPhotosIntoRows(rows);
  }

  if (scope === 'team') {
    const directMembers = await fetchReportingTeamMembers(coachId, 'direct', resolvedContext);
    const directIds = new Set(directMembers.map((member) => Number(member.UserId)));
    for (const row of rows) {
      row.teamBand = directIds.has(Number(row.user.UserId)) ? 'direct' : 'full';
    }
  }

  return rows;
}

const PORTFOLIO_LIKES_TABLE = 'coach_portfolio_testimonial_likes_table';

const CREATE_PORTFOLIO_LIKES_SQL = `CREATE TABLE IF NOT EXISTS ${PORTFOLIO_LIKES_TABLE} (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  coach_id INT NOT NULL,
  member_user_id INT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_coach_member_like (coach_id, member_user_id),
  INDEX idx_coach_likes (coach_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let portfolioLikesEnsurePromise = null;

async function ensurePortfolioLikesTable() {
  if (!portfolioLikesEnsurePromise) {
    portfolioLikesEnsurePromise = getPrisma()
      .$executeRawUnsafe(CREATE_PORTFOLIO_LIKES_SQL)
      .catch((error) => {
        portfolioLikesEnsurePromise = null;
        throw error;
      });
  }
  await portfolioLikesEnsurePromise;
}

/**
 * Coerce Prisma/MySQL row values (number | string | bigint) to a finite user id.
 * @param {unknown} value
 * @returns {number|null}
 */
function toLikedUserId(value) {
  if (typeof value === 'bigint') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Fetch the set of member_user_id values liked by a coach for their Digital Portfolio.
 * Uses Prisma raw SQL — this table is not in schema.prisma / mysql catalog.
 * @param {number} coachId
 * @returns {Promise<Set<number>>}
 */
export async function getPortfolioLikedMemberIds(coachId) {
  const id = Number(coachId);
  if (!Number.isFinite(id) || id <= 0) return new Set();
  try {
    await ensurePortfolioLikesTable();
    const rows = await getPrisma().$queryRawUnsafe(
      `SELECT member_user_id AS memberUserId
       FROM ${PORTFOLIO_LIKES_TABLE}
       WHERE coach_id = ?`,
      id,
    );
    const liked = new Set();
    for (const row of rows || []) {
      const raw = row?.memberUserId
        ?? row?.member_user_id
        ?? row?.MEMBERUSERID
        ?? row?.MemberUserId;
      // Some MySQL drivers drop aliases — fall back to the only column value.
      const idVal = raw != null
        ? raw
        : (row && typeof row === 'object' ? Object.values(row)[0] : null);
      const memberId = toLikedUserId(idVal);
      if (memberId != null) liked.add(memberId);
    }
    return liked;
  } catch (err) {
    logger.warn('[testimonials.getPortfolioLikedMemberIds] failed', {
      coachId: id,
      message: err?.message || String(err),
    });
    return new Set();
  }
}

/**
 * Insert or remove a coach's portfolio like for a member.
 * Raw SQL — bypasses mysqlTableClient catalog (table not in Prisma DMMF).
 * @param {number} coachId
 * @param {number} memberUserId
 * @param {boolean} liked
 */
export async function setPortfolioTestimonialLike(coachId, memberUserId, liked) {
  const cId = Number(coachId);
  const mId = Number(memberUserId);
  if (!Number.isFinite(cId) || cId <= 0 || !Number.isFinite(mId) || mId <= 0) {
    throw new Error('Invalid coachId or memberUserId for portfolio like');
  }
  await ensurePortfolioLikesTable();
  if (liked) {
    await getPrisma().$executeRawUnsafe(
      `INSERT INTO ${PORTFOLIO_LIKES_TABLE} (coach_id, member_user_id)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE coach_id = VALUES(coach_id)`,
      cId,
      mId,
    );
    return { liked: true };
  }
  await getPrisma().$executeRawUnsafe(
    `DELETE FROM ${PORTFOLIO_LIKES_TABLE}
     WHERE coach_id = ? AND member_user_id = ?`,
    cId,
    mId,
  );
  return { liked: false };
}

/**
 * Rows for the public coach website (What We Say / What We Do).
 * Order: portfolio owner → uplines (nearest first) → downline (direct first).
 * No display-consent gate — callers still filter on coach-verified content.
 * Each row gets `publicBand`: 'owner' | 'upline' | 'downline'.
 *
 * @param {number} coachId portfolio owner
 * @returns {Promise<Array<{ user: object, testimonial: object|null, publicBand: string }>>}
 */
export async function listForPublicPortfolio(coachId) {
  const ownerId = Number(coachId);
  if (!Number.isFinite(ownerId) || ownerId <= 0) return [];

  const context = await loadTeamReportingContext(ownerId);
  const { getUplineMembers } = await import('../../utils/reportingHierarchyService.js');

  const fullRows = await listForCoach(ownerId, 'full');
  const uplineOrder = new Map();
  getUplineMembers(ownerId, context).forEach((upline, index) => {
    uplineOrder.set(Number(upline.UserId), index);
  });

  const uplineRows = [];
  const downlineRows = [];
  for (const row of fullRows) {
    const rank = uplineOrder.get(Number(row.user?.UserId));
    if (rank !== undefined) uplineRows.push({ row: { ...row, publicBand: 'upline' }, rank });
    else downlineRows.push({ ...row, publicBand: 'downline' });
  }
  uplineRows.sort((a, b) => a.rank - b.rank);

  let ownerRow = null;
  try {
    ownerRow = await loadCoCoachTestimonialRow(ownerId);
  } catch (err) {
    logger.warn('[testimonials.listForPublicPortfolio] owner row failed', {
      coachUserId: ownerId,
      message: err?.message || String(err),
    });
  }

  const merged = [
    ...(ownerRow ? [{ ...ownerRow, publicBand: 'owner' }] : []),
    ...uplineRows.map((entry) => entry.row),
    ...downlineRows,
  ];
  const likedIds = await getPortfolioLikedMemberIds(ownerId);
  for (const row of merged) {
    const rawUid = row?.user?.UserId ?? row?.user?.userId;
    const uid = typeof rawUid === 'bigint' ? Number(rawUid) : Number(rawUid);
    row.portfolioLiked = Number.isFinite(uid) && uid > 0 && likedIds.has(uid);
  }
  await attachEventYourCityToPortfolioRows(merged);
  return merged;
}

/**
 * Batch Living city (EventYourCity) onto public portfolio rows without widening
 * reporting hierarchy TEAM_USER_SELECT globally.
 * @param {Array<{ user?: object }>} rows
 */
export async function attachEventYourCityToPortfolioRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return;
  const ids = [];
  for (const row of rows) {
    const id = Number(row?.user?.UserId || row?.user?.userId);
    if (Number.isFinite(id) && id > 0) ids.push(id);
  }
  const cityByUserId = await fetchEventYourCityByUserIds(ids);
  for (const row of rows) {
    if (!row?.user) continue;
    const id = Number(row.user.UserId || row.user.userId);
    if (!Number.isFinite(id) || !cityByUserId.has(id)) continue;
    const city = cityByUserId.get(id);
    row.user.EventYourCity = city;
    row.user.eventYourCity = city;
  }
}

/**
 * @param {number[]} userIds
 * @returns {Promise<Map<number, string|null>>}
 */
export async function fetchEventYourCityByUserIds(userIds) {
  const ids = [...new Set((userIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  const map = new Map();
  if (!ids.length) return map;

  const db = getMysqlClient();
  try {
    const { data, error } = await db
      .from('team_table')
      .select('"UserId", "EventYourCity"')
      .in('UserId', ids);
    if (error) {
      if (/EventYourCity|Unknown column|1054|column/i.test(String(error?.message || error || ''))) {
        return map;
      }
      throw error;
    }
    for (const row of (data || [])) {
      const id = Number(row.UserId);
      if (!Number.isFinite(id)) continue;
      const raw = row.EventYourCity;
      map.set(id, raw == null || String(raw).trim() === '' ? null : String(raw).trim());
    }
  } catch (err) {
    if (/EventYourCity|Unknown column|1054|column/i.test(String(err?.message || err || ''))) {
      return map;
    }
    throw err;
  }
  return map;
}

/**
 * Active co-coach partner as a list row. Not part of the downline query.
 * @param {number} userId
 * @returns {Promise<{ user: object, testimonial: object|null, canEditHealthIssues: boolean }|null>}
 */
export async function loadCoCoachTestimonialRow(userId) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return null;

  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"UserId", "UserName", "PhoneNumber", "Status", "EventYourCity"')
    .eq('"UserId"', id)
    .limit(1);
  if (error) {
    // Older DBs without EventYourCity — fall back so portfolio still loads.
    if (!/EventYourCity|Unknown column|1054|column/i.test(String(error?.message || error || ''))) {
      throw error;
    }
    const fallback = await db
      .from('team_table')
      .select('"UserId", "UserName", "PhoneNumber", "Status"')
      .eq('"UserId"', id)
      .limit(1);
    if (fallback.error) throw fallback.error;
    const userFb = Array.isArray(fallback.data) ? fallback.data[0] : null;
    if (!userFb || !isActiveTeamStatus(userFb.Status)) return null;
    const [rowFb] = await attachLatestTestimonialRows([{ ...userFb, EventYourCity: null }]);
    if (!rowFb) return null;
    await mergeProfileTransformationPhotosIntoRows([rowFb]);
    return rowFb;
  }
  const user = Array.isArray(data) ? data[0] : null;
  if (!user || !isActiveTeamStatus(user.Status)) return null;

  const [row] = await attachLatestTestimonialRows([user]);
  if (!row) return null;
  await mergeProfileTransformationPhotosIntoRows([row]);
  return row;
}

/**
 * Fetch transformation_photos JSONB for user ids (profile left-slot seeding).
 * @param {number[]} userIds
 * @returns {Promise<Map<number, unknown>>}
 */
export async function fetchTransformationPhotosByUserIds(userIds) {
  const ids = [...new Set((userIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  if (!ids.length) return new Map();

  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"UserId", transformation_photos')
    .in('UserId', ids);
  if (error) throw error;

  const map = new Map();
  for (const row of (data || [])) {
    map.set(Number(row.UserId), row.transformation_photos ?? null);
  }
  return map;
}

/**
 * Build a synthetic testimonial row from profile transformation_photos when no DB row exists.
 * @param {number} userId
 * @returns {Promise<object|null>}
 */
export async function buildTestimonialFromProfilePhotos(userId) {
  const photoMap = await fetchTransformationPhotosByUserIds([userId]);
  const raw = photoMap.get(Number(userId));
  return seedTestimonialFromProfilePhotos(null, raw);
}

function rowNeedsProfilePhotoSeed(row) {
  const t = row?.testimonial;
  if (!t) return true;
  if (isVideoOnlyPlaceholder(t.before_image_path)) {
    return !t.health_video_path && !t.business_video_path;
  }
  return !isRealImagePath(t.before_image_path);
}

/**
 * Full Team: seed missing before/after from profile transformation_photos (left slot).
 * @param {Array<{ user: object, testimonial: object|null }>} rows
 */
async function mergeProfileTransformationPhotosIntoRows(rows) {
  const needsSeed = (rows || []).filter(rowNeedsProfilePhotoSeed);
  if (!needsSeed.length) return;

  const ids = needsSeed.map((row) => row.user.UserId);
  const photoMap = await fetchTransformationPhotosByUserIds(ids);

  for (const row of needsSeed) {
    const userId = Number(row.user.UserId);
    const raw = photoMap.get(userId);
    if (raw == null) continue;
    const seeded = seedTestimonialFromProfilePhotos(row.testimonial, raw);
    if (seeded) row.testimonial = seeded;
  }
}

/**
 * Look up a user's coach email.
 * @param {number} coachId
 * @returns {string|null}
 */
export async function findCoachEmail(coachId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"Email", "UserName"')
    .eq('"UserId"', coachId)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0
    ? { email: data[0].Email, name: data[0].UserName }
    : null;
}

/**
 * Look up a user's CoachId.
 * @param {number} userId
 * @returns {Promise<{ coachId: number|null, userName: string|null }|null>}
 */
export async function findCoachIdForUser(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"CoachId", "UserName", "PhoneNumber"')
    .eq('"UserId"', userId)
    .limit(1);
  if (error) throw error;
  if (!Array.isArray(data) || data.length === 0) return null;
  return {
    coachId: data[0].CoachId,
    userName: data[0].UserName,
    phoneNumber: data[0].PhoneNumber || null,
  };
}

/**
 * Active co-coach partner for a lead (Sponsor ↔ Co-Sponsor on coach_teams_table).
 * Used when the member has no CoachId (top-level admin / no upline).
 * @param {number} userId
 * @returns {Promise<number|null>}
 */
export async function findCoCoachPartnerId(userId) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return null;

  const db = getMysqlClient();
  const { data, error } = await db
    .from('coach_teams_table')
    .select('CoachId, CoCoachId')
    .or(`CoachId.eq.${id},CoCoachId.eq.${id}`)
    .eq('Status', 'active')
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  return resolveCoCoachPartnerId({
    userId: id,
    coachId: data.CoachId,
    coCoachId: data.CoCoachId,
  });
}

/**
 * Fetch team members for a coach with their video upload/verification status.
 * Used by the video report endpoint.
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @returns {Array<{ user: object, videoStatus: string, hasHealthVideo: boolean, hasBusinessVideo: boolean, videoVerifiedAt: string|null }>}
 */
export async function listVideoReportForCoach(coachId, scope = 'direct') {
  const members = await fetchReportingTeamMembers(coachId, scope);

  if (!members || members.length === 0) return [];

  const memberIds = members.map((m) => m.UserId);
  const db = getMysqlClient();

  const { data: testimonials, error: testErr } = await db
    .from(TABLE)
    .select('user_id, video_status, health_video_path, business_video_path, video_verified_at')
    .in('user_id', memberIds)
    .eq('is_deleted', false)
    .order('id', { ascending: false });
  if (testErr) throw testErr;

  // Most recent testimonial per user
  const testimonialMap = {};
  for (const t of (testimonials || [])) {
    if (!testimonialMap[t.user_id]) testimonialMap[t.user_id] = t;
  }

  return members.map((m) => {
    const t = testimonialMap[m.UserId];
    return {
      user: { userId: m.UserId, userName: m.UserName, email: m.Email, profileImage: null },
      videoStatus:      t?.video_status      ?? 'none',
      hasHealthVideo:   !!(t?.health_video_path),
      hasBusinessVideo: !!(t?.business_video_path),
      videoVerifiedAt:  t?.video_verified_at ?? null,
    };
  });
}

/**
 * Load reporting context for one coach subtree (indexed CoachId walk + 60s cache).
 * Avoids full team_table scan used by legacy loadReportingContext().
 * @param {number} coachId
 * @returns {Promise<import('../../utils/reportingHierarchyService.js').ReportingContext>}
 */
export async function loadTeamReportingContext(coachId) {
  const db = getMysqlClient();
  const { loadReportingContextForCoach } = await import('../../utils/reportingHierarchyService.js');
  return loadReportingContextForCoach(db, coachId);
}

/**
 * Reporting team members for a coach (direct or full hierarchy).
 * Applies inactive-coach rollup via reportingHierarchyService, then keeps
 * only active members for Transformation lists (inactive never shown).
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @param {import('../../utils/reportingHierarchyService.js').ReportingContext} [context]
 * @returns {Promise<Array<{ UserId: number, UserName: string, Email?: string, ProfileImage?: string|null, PhoneNumber?: string|null, Status?: string }>>}
 */
async function fetchReportingTeamMembers(coachId, scope = 'direct', context = null) {
  const resolvedContext = context ?? await loadTeamReportingContext(coachId);
  const {
    getSharedTeamDirectMembers,
    getSharedTeamFullMembers,
    getSharedTeamFullMembersWithUplines,
  } = await import('../../utils/sharedTeamReporting.js');
  const directMembers = getSharedTeamDirectMembers(coachId, resolvedContext);
  if (scope === 'team') {
    const fullDownline = getSharedTeamFullMembers(coachId, resolvedContext);
    return orderTeamMembersDirectFirst(
      directMembers,
      fullDownline,
      coachId,
      (status) => isActiveTeamStatus(status),
    );
  }
  if (scope === 'full') {
    const fullWithUplines = getSharedTeamFullMembersWithUplines(coachId, resolvedContext);
    return orderTeamMembersDirectFirst(
      directMembers,
      fullWithUplines,
      coachId,
      (status) => isActiveTeamStatus(status),
    );
  }
  return directMembers
    .filter((member) => member.UserId !== Number(coachId))
    .filter((member) => isActiveTeamStatus(member.Status))
    .sort((a, b) => String(a.UserName || '').localeCompare(String(b.UserName || '')));
}

/**
 * True when userId is in coach's reporting hierarchy (no testimonial query).
 * Full scope includes uplines for *view* (transformation photos).
 * @param {number} coachId
 * @param {number} userId
 * @param {'direct'|'full'} [scope='full']
 */
export async function isReportingMember(coachId, userId, scope = 'full') {
  if (Number(coachId) === Number(userId)) return true;
  const members = await fetchReportingTeamMembers(coachId, scope);
  return members.some((m) => Number(m.UserId) === Number(userId));
}

/**
 * Coaches cannot edit another member's Transformation health issues.
 * Only true when viewing own record (Mine).
 * @param {number} coachId
 * @param {number} userId
 */
export async function isEditableReportingMember(coachId, userId) {
  return Number(coachId) === Number(userId);
}

/**
 * Active team members for upload stats (same hierarchy as listForCoach).
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @param {import('../../utils/reportingHierarchyService.js').ReportingContext} [context]
 * @returns {Promise<Array<{ UserId: number }>>}
 */
async function fetchActiveTeamMembers(coachId, scope = 'direct', context = null) {
  const members = await fetchReportingTeamMembers(coachId, scope, context);
  return members.map((member) => ({ UserId: member.UserId }));
}

/**
 * Count photo testimonial uploads for a coach team scope.
 * Uploaded = member has a non-deleted photo testimonial (excludes video-only placeholders).
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @param {import('../../utils/reportingHierarchyService.js').ReportingContext} [context]
 * @returns {Promise<{ uploaded: number, notUploaded: number }>}
 */
export async function countPhotoUploadStatsForCoach(coachId, scope = 'direct', context = null) {
  const members = await fetchActiveTeamMembers(coachId, scope, context);
  const total = members.length;
  if (!total) return { uploaded: 0, notUploaded: 0 };

  const memberIds = members.map((m) => m.UserId);
  const db = getMysqlClient();
  const { data: testimonials, error } = await db
    .from(TABLE)
    .select('user_id, before_image_path')
    .in('user_id', memberIds)
    .eq('is_deleted', false)
    .order('id', { ascending: false });
  if (error) throw error;

  const testimonialMap = {};
  for (const t of (testimonials || [])) {
    if (!testimonialMap[t.user_id]) testimonialMap[t.user_id] = t;
  }

  let profilePhotoMap = new Map();
  if (scope === 'full' || scope === 'team') {
    const needsProfileCheck = members.filter(
      (m) => !memberHasVisibleTransformationPhoto(testimonialMap[m.UserId], null),
    );
    if (needsProfileCheck.length) {
      profilePhotoMap = await fetchTransformationPhotosByUserIds(
        needsProfileCheck.map((m) => m.UserId),
      );
    }
  }

  let uploaded = 0;
  for (const m of members) {
    const t = testimonialMap[m.UserId];
    const raw = profilePhotoMap.get(m.UserId);
    if (memberHasVisibleTransformationPhoto(t, raw)) uploaded += 1;
  }

  return { uploaded, notUploaded: total - uploaded };
}

/**
 * Count video testimonial uploads for a coach team scope.
 * Uploaded = member has video_status other than 'none'.
 * @param {number} coachId
 * @param {'direct'|'full'} [scope='direct']
 * @param {import('../../utils/reportingHierarchyService.js').ReportingContext} [context]
 * @returns {Promise<{ uploaded: number, notUploaded: number }>}
 */
export async function countVideoUploadStatsForCoach(coachId, scope = 'direct', context = null) {
  const members = await fetchActiveTeamMembers(coachId, scope, context);
  const total = members.length;
  if (!total) return { uploaded: 0, notUploaded: 0 };

  const memberIds = members.map((m) => m.UserId);
  const db = getMysqlClient();
  const { data: testimonials, error } = await db
    .from(TABLE)
    .select('user_id, video_status')
    .in('user_id', memberIds)
    .eq('is_deleted', false)
    .order('id', { ascending: false });
  if (error) throw error;

  const testimonialMap = {};
  for (const t of (testimonials || [])) {
    if (!testimonialMap[t.user_id]) testimonialMap[t.user_id] = t;
  }

  let uploaded = 0;
  for (const m of members) {
    const status = testimonialMap[m.UserId]?.video_status ?? 'none';
    if (status !== 'none') uploaded += 1;
  }

  return { uploaded, notUploaded: total - uploaded };
}

function buildUploadStats(uploaded, notUploaded, uploadedMembers = [], notUploadedMembers = []) {
  const total = uploaded + notUploaded;
  if (!total) {
    return {
      uploaded,
      notUploaded,
      totalMembers: 0,
      uploadPercentage: 0,
      notUploadPercentage: 0,
      uploadedMembers,
      notUploadedMembers,
    };
  }
  return {
    uploaded,
    notUploaded,
    totalMembers: total,
    uploadPercentage: Math.round((uploaded / total) * 10000) / 100,
    notUploadPercentage: Math.round((notUploaded / total) * 10000) / 100,
    uploadedMembers,
    notUploadedMembers,
  };
}

function classifyPhotoMembers(descendantIds, photoMap, userNameById) {
  const uploadedMembers = [];
  const notUploadedMembers = [];
  for (const id of descendantIds) {
    const member = { userId: id, userName: userNameById.get(id) || `Member ${id}` };
    const row = photoMap.get(id);
    if (row && !isVideoOnlyPlaceholder(row.before_image_path)) {
      uploadedMembers.push(member);
    } else {
      notUploadedMembers.push(member);
    }
  }
  return { uploadedMembers, notUploadedMembers };
}

function classifyVideoMembers(descendantIds, videoMap, userNameById) {
  const uploadedMembers = [];
  const notUploadedMembers = [];
  for (const id of descendantIds) {
    const member = { userId: id, userName: userNameById.get(id) || `Member ${id}` };
    const status = videoMap.get(id)?.video_status ?? 'none';
    if (status !== 'none') {
      uploadedMembers.push(member);
    } else {
      notUploadedMembers.push(member);
    }
  }
  return { uploadedMembers, notUploadedMembers };
}

/** All active descendant userIds under a coach (overall team, coach excluded). */
function collectDescendantUserIds(coachUserId, childrenIndex, activeMemberIds) {
  const root = Number(coachUserId);
  const visited = new Set();
  const result = [];
  const queue = [...(childrenIndex.get(root) || [])];

  while (queue.length > 0) {
    const id = Number(queue.shift());
    if (!Number.isFinite(id) || visited.has(id)) continue;
    visited.add(id);
    if (activeMemberIds.has(id)) result.push(id);
    const kids = childrenIndex.get(id);
    if (kids?.length) queue.push(...kids);
  }

  return result;
}

/**
 * Per-coach overall team upload stats (full downline under each coach).
 * @param {number} rootCoachId
 * @param {import('../../utils/reportingHierarchyService.js').ReportingContext} [context]
 * @returns {Promise<Record<string, { photo: object, video: object }>>}
 */
export async function buildTeamUploadPerformanceByUserId(rootCoachId, context = null) {
  const db = getMysqlClient();
  const {
    buildReportingChildrenIndex,
    isCoachRole,
  } = await import('../../utils/reportingHierarchyService.js');
  const { getSharedTeamFullMembers } = await import('../../utils/sharedTeamReporting.js');
  const { isActiveTeamStatus } = await import('../../utils/teamHierarchyBuilder.js');

  const resolvedContext = context ?? await loadTeamReportingContext(rootCoachId);
  const reportingMembers = getSharedTeamFullMembers(rootCoachId, resolvedContext);

  const activeMemberIds = new Set(
    reportingMembers
      .filter((m) => isActiveTeamStatus(m.Status))
      .map((m) => m.UserId)
      .filter((id) => id !== rootCoachId),
  );
  if (activeMemberIds.size === 0) return {};

  const memberIds = [...activeMemberIds];

  const childrenIndex = buildReportingChildrenIndex(resolvedContext, rootCoachId);

  const userNameById = new Map(
    reportingMembers.map((member) => [member.UserId, member.UserName]),
  );

  const { data: testimonials, error } = await db
    .from(TABLE)
    .select('user_id, before_image_path, video_status')
    .in('user_id', memberIds)
    .eq('is_deleted', false)
    .order('id', { ascending: false });
  if (error) throw error;

  const photoMap = new Map();
  const videoMap = new Map();
  for (const t of (testimonials || [])) {
    if (!photoMap.has(t.user_id)) photoMap.set(t.user_id, t);
    if (!videoMap.has(t.user_id)) videoMap.set(t.user_id, t);
  }

  const countPhotoForIds = (ids) => {
    const { uploadedMembers, notUploadedMembers } = classifyPhotoMembers(ids, photoMap, userNameById);
    return buildUploadStats(uploadedMembers.length, notUploadedMembers.length, uploadedMembers, notUploadedMembers);
  };

  const countVideoForIds = (ids) => {
    const { uploadedMembers, notUploadedMembers } = classifyVideoMembers(ids, videoMap, userNameById);
    return buildUploadStats(uploadedMembers.length, notUploadedMembers.length, uploadedMembers, notUploadedMembers);
  };

  const performanceByUserId = {};
  const coachCandidates = new Set([
    rootCoachId,
    ...childrenIndex.keys(),
    ...reportingMembers
      .filter((m) => isCoachRole(m.Role) && isActiveTeamStatus(m.Status))
      .map((m) => m.UserId),
  ]);

  for (const coachUserId of coachCandidates) {
    const coachId = Number(coachUserId);
    if (!Number.isFinite(coachId)) continue;

    // Overall team = every active member in this coach's full downline (not root's whole tree).
    const overallTeamIds = collectDescendantUserIds(coachId, childrenIndex, activeMemberIds);
    if (!overallTeamIds.length) continue;

    performanceByUserId[coachId] = {
      photo: countPhotoForIds(overallTeamIds),
      video: countVideoForIds(overallTeamIds),
    };
  }

  return performanceByUserId;
}
