/**
 * Coach portfolio form submissions — one row per (UserId, CenterId).
 * CenterId = nutrition_centers_table.id.
 */
import { getPrisma } from '../../../shared/lib/prisma.js';
import logger from '../../../shared/lib/logger.js';
import { SUBMISSION_STATUS, normalizeFormJson } from '../domain/submission.rules.js';
import {
  buildCoachPortfolioPath,
  isDuplicatePublicSlugError,
  isValidCoachPublicSlug,
  isValidCoachSlug,
  suffixPublicSlugForUser,
} from '../domain/slug.rules.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS coach_portfolio_submissions_table (
  Id            BIGINT       NOT NULL AUTO_INCREMENT,
  UserId        BIGINT       NOT NULL,
  CenterId      BIGINT       NULL,
  Status        VARCHAR(32)  NOT NULL DEFAULT 'draft',
  FormJson      LONGTEXT     NOT NULL,
  PublishedFormJson LONGTEXT NULL,
  AdminNote     TEXT         NULL,
  PublicSlug    VARCHAR(160) NULL,
  IsPublished   TINYINT(1)   NOT NULL DEFAULT 0,
  SubmittedAt   DATETIME     NULL,
  ReviewedAt    DATETIME     NULL,
  ReviewedBy    BIGINT       NULL,
  CreatedAt     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UpdatedAt     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  UNIQUE KEY uq_coach_portfolio_user_center (UserId, CenterId),
  UNIQUE KEY uq_coach_portfolio_slug (PublicSlug),
  KEY idx_coach_portfolio_submission_status (Status),
  KEY idx_coach_portfolio_submission_updated (UpdatedAt),
  KEY idx_coach_portfolio_center (CenterId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const SELECT_COLS = `s.Id AS id, s.UserId AS userId, s.CenterId AS centerId, s.Status AS status, s.FormJson AS formJson,
            s.PublishedFormJson AS publishedFormJson,
            s.AdminNote AS adminNote, s.PublicSlug AS publicSlug, s.IsPublished AS isPublished,
            s.SubmittedAt AS submittedAt, s.ReviewedAt AS reviewedAt,
            s.ReviewedBy AS reviewedBy, s.UpdatedAt AS updatedAt,
            t.UserName AS userName`;

let ensurePromise = null;

async function runIgnoreDuplicate(sql) {
  try {
    await getPrisma().$executeRawUnsafe(sql);
  } catch (error) {
    const msg = error?.message || String(error);
    // Only ignore "already exists" DDL — never swallow row unique violations (1062).
    if (!/1060|1061|Duplicate column|Duplicate key name|already exists|1091|check that.+exists/i.test(msg)) {
      throw error;
    }
  }
}

async function ensureSchema() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await getPrisma().$executeRawUnsafe(CREATE_TABLE_SQL);
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD COLUMN PublicSlug VARCHAR(160) NULL',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD COLUMN IsPublished TINYINT(1) NOT NULL DEFAULT 0',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD COLUMN CenterId BIGINT NULL AFTER UserId',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table DROP INDEX uq_coach_portfolio_submission_user',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD UNIQUE KEY uq_coach_portfolio_user_center (UserId, CenterId)',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD UNIQUE KEY uq_coach_portfolio_slug (PublicSlug)',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD KEY idx_coach_portfolio_center (CenterId)',
      );
      await runIgnoreDuplicate(
        'ALTER TABLE coach_portfolio_submissions_table ADD COLUMN PublishedFormJson LONGTEXT NULL AFTER FormJson',
      );
      // Backfill live snapshots once (safe to re-run: only fills NULL/empty).
      try {
        await getPrisma().$executeRawUnsafe(
          `UPDATE coach_portfolio_submissions_table
           SET PublishedFormJson = FormJson
           WHERE IsPublished = 1
             AND (PublishedFormJson IS NULL OR PublishedFormJson = '')`,
        );
      } catch (error) {
        logger.warn('coach_portfolio PublishedFormJson backfill skipped', {
          message: error?.message || String(error),
        });
      }
    })().catch((error) => {
      ensurePromise = null;
      logger.warn('coach_portfolio_submissions_table could not be prepared', {
        message: error?.message || String(error),
      });
      throw error;
    });
  }
  return ensurePromise;
}

function parseFormJsonColumn(raw) {
  if (raw == null || raw === '') return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeFormJson(parsed);
  } catch {
    return null;
  }
}

function mapRow(row) {
  if (!row) return null;
  const formJson = parseFormJsonColumn(row.formJson) || normalizeFormJson({});
  const publishedFormJson = parseFormJsonColumn(row.publishedFormJson);
  return {
    id: Number(row.id),
    userId: Number(row.userId),
    centerId: row.centerId != null ? Number(row.centerId) : null,
    userName: row.userName != null ? String(row.userName) : null,
    status: String(row.status || SUBMISSION_STATUS.DRAFT),
    formJson,
    publishedFormJson,
    adminNote: row.adminNote ?? null,
    publicSlug: row.publicSlug ? String(row.publicSlug) : null,
    isPublished: Number(row.isPublished) === 1,
    submittedAt: row.submittedAt ?? null,
    reviewedAt: row.reviewedAt ?? null,
    reviewedBy: row.reviewedBy != null ? Number(row.reviewedBy) : null,
    updatedAt: row.updatedAt ?? null,
  };
}

/**
 * One website for this user + nutrition center.
 */
export async function findSubmissionByUserAndCenter(userId, centerId) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.UserId = ? AND s.CenterId = ?
     LIMIT 1`,
    Number(userId),
    Number(centerId),
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

/**
 * Legacy / admin helper: newest row for this user (any center).
 * Prefer findSubmissionByUserAndCenter.
 */
export async function findSubmissionByUserId(userId) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.UserId = ?
     ORDER BY s.UpdatedAt DESC, s.Id DESC
     LIMIT 1`,
    Number(userId),
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

export async function listSubmissionsByUserId(userId) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.UserId = ?
     ORDER BY s.UpdatedAt DESC, s.Id DESC`,
    Number(userId),
  );
  return (Array.isArray(rows) ? rows : []).map(mapRow);
}

/** Attach a nutrition center to a legacy row that has CenterId NULL. */
export async function attachCenterIdToSubmission(submissionId, centerId) {
  await ensureSchema();
  const id = Number(submissionId);
  const cid = Number(centerId);
  if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(cid) || cid <= 0) {
    throw new Error('submissionId and centerId are required');
  }
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET CenterId = ?
     WHERE Id = ? AND CenterId IS NULL`,
    cid,
    id,
  );
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.Id = ?
     LIMIT 1`,
    id,
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

/**
 * @param {string[]} segments  city/area/name (v2) or city/name-area (v1)
 */
export async function findPublishedBySlugParts(segments) {
  await ensureSchema();
  const parts = (Array.isArray(segments) ? segments : [])
    .map((p) => String(p || '').trim().toLowerCase())
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return null;
  if (!parts.every((p) => isValidCoachSlug(p))) return null;
  return findPublishedByPublicSlug(parts.join('/'));
}

/**
 * @deprecated Prefer findPublishedBySlugParts
 */
export async function findPublishedByCityAndSlug(citySlug, pageSlug) {
  return findPublishedBySlugParts([citySlug, pageSlug]);
}

export async function findPublishedByPublicSlug(publicSlug) {
  await ensureSchema();
  if (!isValidCoachPublicSlug(publicSlug)) return null;
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.PublicSlug = ? AND s.IsPublished = 1
     LIMIT 1`,
    String(publicSlug).toLowerCase(),
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

/**
 * Published coach public paths for sitemap.xml (newest first).
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<Array<{ publicSlug: string, updatedAt: string|null }>>}
 */
export async function listPublishedPublicSlugs({ limit = 5000 } = {}) {
  await ensureSchema();
  const cap = Math.min(Math.max(Number(limit) || 5000, 1), 10000);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT PublicSlug AS publicSlug, UpdatedAt AS updatedAt
     FROM coach_portfolio_submissions_table
     WHERE IsPublished = 1
       AND PublicSlug IS NOT NULL
       AND TRIM(PublicSlug) <> ''
     ORDER BY UpdatedAt DESC
     LIMIT ${cap}`,
  );
  return (Array.isArray(rows) ? rows : [])
    .map((r) => ({
      publicSlug: String(r.publicSlug || '').trim().toLowerCase(),
      updatedAt: r.updatedAt ?? null,
    }))
    .filter((r) => r.publicSlug && isValidCoachPublicSlug(r.publicSlug));
}

/** @deprecated use findPublishedByCityAndSlug */
export async function findPublishedBySlug(slug) {
  if (String(slug || '').includes('/')) {
    return findPublishedByPublicSlug(slug);
  }
  return null;
}

/** True when another submission row already owns this public slug. */
export async function slugTakenByOther(publicSlug, optsOrUserId = {}) {
  await ensureSchema();
  const needle = String(publicSlug || '').trim().toLowerCase();
  if (!needle) return false;
  const opts = typeof optsOrUserId === 'object' && optsOrUserId !== null
    ? optsOrUserId
    : { userId: optsOrUserId };
  const { userId, centerId, submissionId } = opts;

  if (submissionId != null) {
    const rows = await getPrisma().$queryRawUnsafe(
      `SELECT Id AS id FROM coach_portfolio_submissions_table
       WHERE PublicSlug = ? AND Id <> ?
       LIMIT 1`,
      String(publicSlug),
      Number(submissionId),
    );
    return Array.isArray(rows) && rows.length > 0;
  }
  if (centerId != null) {
    const rows = await getPrisma().$queryRawUnsafe(
      `SELECT Id AS id FROM coach_portfolio_submissions_table
       WHERE PublicSlug = ? AND NOT (UserId = ? AND CenterId = ?)
       LIMIT 1`,
      String(publicSlug),
      Number(userId),
      Number(centerId),
    );
    return Array.isArray(rows) && rows.length > 0;
  }
  // Freestyle / unknown row: any other row (same coach included) owning the slug blocks it.
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT Id AS id FROM coach_portfolio_submissions_table
     WHERE PublicSlug IS NOT NULL
       AND LOWER(TRIM(PublicSlug)) = ?
     LIMIT 1`,
    needle,
  );
  return Array.isArray(rows) && rows.length > 0;
}

/** Guaranteed-unique leaf when the normal -userId/-2… ladder is exhausted or races. */
function timestampPublicSlug(desired, userId) {
  const parsed = String(desired || '').split('/').filter(Boolean);
  const city = parsed[0] || 'india';
  const area = parsed[1] || 'center';
  const leaf = `u${Number(userId)}-${Date.now()}`.slice(0, 48);
  return `${city}/${area}/${leaf}`.slice(0, 160);
}

function duplicateEntryFromError(error) {
  const m = String(error?.message || '').match(/Duplicate entry '([^']+)'/i);
  return m ? m[1] : null;
}

/**
 * True when another website already uses this display name in the same City + Area.
 * Same coach cannot publish two sites at the same city/area/name path.
 *
 * @param {string} displayName
 * @param {number|string} userId
 * @param {{
 *   centerId?: number|null,
 *   submissionId?: number|null,
 *   city?: string|null,
 *   locality?: string|null,
 * }} [opts]
 */
export async function displayNameTakenByOther(displayName, userId, {
  centerId = null,
  submissionId = null,
  city = null,
  locality = null,
} = {}) {
  await ensureSchema();
  const name = String(displayName || '').trim().toLowerCase();
  if (!name) return false;
  const cityKey = String(city || '').trim().toLowerCase();
  const areaKey = String(locality || '').trim().toLowerCase();
  // Without City/Area we cannot scope uniqueness to a public path — treat as not taken here;
  // save/publish still require City/Area separately.
  if (!cityKey || !areaKey) return false;

  const sid = submissionId != null && Number.isFinite(Number(submissionId))
    ? Number(submissionId)
    : null;
  const cid = centerId != null && Number.isFinite(Number(centerId))
    ? Number(centerId)
    : null;

  // Exclude the row being edited (by Id, or by UserId+CenterId for club sites).
  let excludeSql = '';
  const params = [name, cityKey, areaKey];
  if (sid != null && sid > 0) {
    excludeSql = 'AND Id <> ?';
    params.push(sid);
  } else if (cid != null && cid > 0) {
    excludeSql = 'AND NOT (UserId = ? AND CenterId = ?)';
    params.push(Number(userId), cid);
  }

  // Only live sites block a name+place. Drafts must not flag an already-published
  // page as "taken" when the coach opens Edit website.
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT Id AS id FROM coach_portfolio_submissions_table
     WHERE IsPublished = 1
       AND LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(
         COALESCE(PublishedFormJson, FormJson), '$.mediaBrand.websiteDisplayName')))) = ?
       AND LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(
         COALESCE(PublishedFormJson, FormJson), '$.center.city')))) = ?
       AND LOWER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(
         COALESCE(PublishedFormJson, FormJson), '$.center.locality')))) = ?
       ${excludeSql}
     LIMIT 1`,
    ...params,
  );
  return Array.isArray(rows) && rows.length > 0;
}

/**
 * Pick a PublicSlug not owned by another coach (base path, then -userId, -userId-2…).
 * @param {string} desired
 * @param {number} userId
 * @param {{ skip?: string[] }} [opts]  Slugs that just hit MySQL 1062 — never reuse them.
 * @returns {Promise<string>}
 */
async function resolveUniquePublicSlug(desired, userId, { skip = [], centerId, submissionId } = {}) {
  const skipped = new Set(
    (Array.isArray(skip) ? skip : [])
      .map((s) => String(s || '').trim().toLowerCase())
      .filter(Boolean),
  );
  let candidate = String(desired || '').slice(0, 160);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const key = candidate.trim().toLowerCase();
    const blocked = skipped.has(key) || (await slugTakenByOther(candidate, { userId, centerId, submissionId }));
    if (!blocked) return candidate;
    // Always suffix from the original desired base so -userId does not collapse into itself.
    candidate = suffixPublicSlugForUser(desired, userId, attempt);
  }
  return timestampPublicSlug(desired, userId);
}

async function writePublicSlug(rowId, userId, publicSlug, { markPublished = false } = {}) {
  // Update by primary key so a corrupted double-row UserId cannot 1062 itself.
  if (markPublished) {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET PublicSlug = ?, IsPublished = 1
       WHERE Id = ? AND UserId = ?`,
      publicSlug,
      Number(rowId),
      Number(userId),
    );
    return;
  }
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET PublicSlug = ?
     WHERE Id = ? AND UserId = ?`,
    publicSlug,
    Number(rowId),
    Number(userId),
  );
}

/**
 * Rebuild PublicSlug from FormJson for one submission row.
 * Prefer submissionId for freestyle (CenterId NULL) so we never rewrite another site.
 */
export async function assignPublicSlug(userId, {
  centerId,
  submissionId = null,
  markPublished = false,
} = {}) {
  await ensureSchema();
  let row = null;
  if (submissionId != null) {
    row = await findSubmissionById(submissionId);
    if (row && Number(row.userId) !== Number(userId)) row = null;
  }
  if (!row && centerId != null) {
    row = await findSubmissionByUserAndCenter(userId, centerId);
  }
  if (!row) {
    row = await findLatestNullCenterSubmission(userId)
      || await findSubmissionByUserId(userId);
  }
  if (!row) return null;

  const form = row.formJson || {};
  const desired = buildCoachPortfolioPath({
    websiteDisplayName: form.mediaBrand?.websiteDisplayName,
    fullName: form.personal?.fullName || row.userName,
    city: form.center?.city,
    locality: form.center?.locality,
    userId,
  }).publicSlug;

  const publish = markPublished || row.isPublished === true;
  const skip = [];
  let lastDuplicate = null;

  for (let retry = 0; retry < 12; retry += 1) {
    const publicSlug = retry >= 3
      ? timestampPublicSlug(desired, userId)
      : await resolveUniquePublicSlug(desired, userId, {
        skip,
        centerId: row.centerId,
        submissionId: row.id,
      });

    if (
      row.publicSlug
      && String(row.publicSlug).toLowerCase() === String(publicSlug).toLowerCase()
      && (!publish || row.isPublished)
    ) {
      return row;
    }

    try {
      await writePublicSlug(row.id, userId, publicSlug, { markPublished: publish });
      return findSubmissionById(row.id);
    } catch (error) {
      if (!isDuplicatePublicSlugError(error)) throw error;
      // Race / missed pre-check: remember the colliding slug and try the next suffix.
      lastDuplicate = error;
      skip.push(publicSlug);
      const fromMysql = duplicateEntryFromError(error);
      if (fromMysql) skip.push(fromMysql);
      logger.warn('coach-portfolio PublicSlug collision; retrying', {
        userId: Number(userId),
        publicSlug,
        fromMysql,
        attempt: retry + 1,
      });
    }
  }

  throw lastDuplicate;
}

/**
 * Copy draft FormJson → PublishedFormJson and mark live.
 * Call before/with assignPublicSlug so /coach pages read the promoted snapshot.
 */
export async function promoteDraftToPublished(submissionId) {
  await ensureSchema();
  const id = Number(submissionId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new Error('submissionId is required');
  }
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET PublishedFormJson = FormJson, IsPublished = 1
     WHERE Id = ?`,
    id,
  );
  return findSubmissionById(id);
}

export async function publishSubmission(userId, { centerId, submissionId = null } = {}) {
  let row = null;
  if (submissionId != null) {
    row = await findSubmissionById(submissionId);
    if (row && Number(row.userId) !== Number(userId)) row = null;
  }
  if (!row && centerId != null) {
    row = await findSubmissionByUserAndCenter(userId, centerId);
  }
  if (!row) {
    row = await findLatestNullCenterSubmission(userId)
      || await findSubmissionByUserId(userId);
  }
  if (!row) return null;
  await promoteDraftToPublished(row.id);
  return assignPublicSlug(userId, {
    centerId: row.centerId ?? centerId,
    submissionId: row.id,
    markPublished: true,
  });
}

export async function unpublishSubmission(userId, { centerId } = {}) {
  await ensureSchema();
  if (centerId != null) {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET IsPublished = 0
       WHERE UserId = ? AND CenterId = ?`,
      Number(userId),
      Number(centerId),
    );
    return findSubmissionByUserAndCenter(userId, centerId);
  }
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET IsPublished = 0
     WHERE UserId = ?`,
    Number(userId),
  );
  return findSubmissionByUserId(userId);
}

/**
 * Owner deletes a website: take it offline (clear slug) then remove the row.
 * @param {number|string} userId
 * @param {number|string} submissionId
 * @returns {Promise<{ deleted: true, publicSlug: string|null }|null>}
 */
export async function deleteOwnedSubmission(userId, submissionId) {
  await ensureSchema();
  const uid = Number(userId);
  const sid = Number(submissionId);
  if (!Number.isFinite(uid) || uid <= 0 || !Number.isFinite(sid) || sid <= 0) {
    return null;
  }
  const row = await findSubmissionById(sid);
  if (!row || Number(row.userId) !== uid) return null;
  const publicSlug = row.publicSlug ? String(row.publicSlug) : null;
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET IsPublished = 0, PublicSlug = NULL
     WHERE Id = ? AND UserId = ?`,
    sid,
    uid,
  );
  await getPrisma().$executeRawUnsafe(
    `DELETE FROM coach_portfolio_submissions_table
     WHERE Id = ? AND UserId = ?`,
    sid,
    uid,
  );
  return { deleted: true, publicSlug };
}

export async function findLatestNullCenterSubmission(userId) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.UserId = ? AND s.CenterId IS NULL
     ORDER BY s.UpdatedAt DESC, s.Id DESC
     LIMIT 1`,
    Number(userId),
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

export async function findSubmissionById(submissionId) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM coach_portfolio_submissions_table s
     LEFT JOIN team_table t ON t.UserId = s.UserId
     WHERE s.Id = ?
     LIMIT 1`,
    Number(submissionId),
  );
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRow(rows[0]);
}

/**
 * Upsert one website row.
 * - With centerId: one row per (UserId, CenterId)
 * - Without centerId: freestyle site (City/Area typed manually). createNew inserts a new NULL-center row.
 */
export async function upsertSubmission({
  userId,
  centerId = null,
  status,
  form,
  markSubmitted = false,
  clearReview = false,
  createNew = false,
  submissionId = null,
}) {
  await ensureSchema();
  const formJson = JSON.stringify(normalizeFormJson(form));
  const cid = centerId != null && String(centerId).trim() !== ''
    ? Number(centerId)
    : null;
  const hasCenter = Number.isFinite(cid) && cid > 0;

  if (hasCenter) {
    const existing = await findSubmissionByUserAndCenter(userId, cid);
    if (!existing) {
      await getPrisma().$executeRawUnsafe(
        `INSERT INTO coach_portfolio_submissions_table
           (UserId, CenterId, Status, FormJson, SubmittedAt)
         VALUES (?, ?, ?, ?, ${markSubmitted ? 'UTC_TIMESTAMP()' : 'NULL'})`,
        Number(userId),
        cid,
        String(status),
        formJson,
      );
    } else if (markSubmitted) {
      await getPrisma().$executeRawUnsafe(
        `UPDATE coach_portfolio_submissions_table
         SET Status = ?, FormJson = ?, SubmittedAt = UTC_TIMESTAMP(),
             ReviewedAt = NULL, ReviewedBy = NULL
         WHERE UserId = ? AND CenterId = ?`,
        String(status),
        formJson,
        Number(userId),
        cid,
      );
    } else if (clearReview) {
      await getPrisma().$executeRawUnsafe(
        `UPDATE coach_portfolio_submissions_table
         SET Status = ?, FormJson = ?, ReviewedAt = NULL, ReviewedBy = NULL
         WHERE UserId = ? AND CenterId = ?`,
        String(status),
        formJson,
        Number(userId),
        cid,
      );
    } else {
      await getPrisma().$executeRawUnsafe(
        `UPDATE coach_portfolio_submissions_table
         SET Status = ?, FormJson = ?
         WHERE UserId = ? AND CenterId = ?`,
        String(status),
        formJson,
        Number(userId),
        cid,
      );
    }
    return findSubmissionByUserAndCenter(userId, cid);
  }

  // Freestyle (no nutrition center): City/Area come from the form.
  let existing = null;
  if (submissionId != null) {
    existing = await findSubmissionById(submissionId);
    if (existing && Number(existing.userId) !== Number(userId)) existing = null;
  }
  if (!existing && !createNew) {
    existing = await findLatestNullCenterSubmission(userId);
  }

  if (!existing || createNew) {
    await getPrisma().$executeRawUnsafe(
      `INSERT INTO coach_portfolio_submissions_table
         (UserId, CenterId, Status, FormJson, SubmittedAt)
       VALUES (?, NULL, ?, ?, ${markSubmitted ? 'UTC_TIMESTAMP()' : 'NULL'})`,
      Number(userId),
      String(status),
      formJson,
    );
    return findLatestNullCenterSubmission(userId);
  }

  if (markSubmitted) {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET Status = ?, FormJson = ?, SubmittedAt = UTC_TIMESTAMP(),
           ReviewedAt = NULL, ReviewedBy = NULL
       WHERE Id = ?`,
      String(status),
      formJson,
      Number(existing.id),
    );
  } else if (clearReview) {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET Status = ?, FormJson = ?, ReviewedAt = NULL, ReviewedBy = NULL
       WHERE Id = ?`,
      String(status),
      formJson,
      Number(existing.id),
    );
  } else {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET Status = ?, FormJson = ?
       WHERE Id = ?`,
      String(status),
      formJson,
      Number(existing.id),
    );
  }
  return findSubmissionById(existing.id);
}

export async function listSubmissions({ status = null, limit = 100 } = {}) {
  await ensureSchema();
  const lim = Math.min(Math.max(Number(limit) || 100, 1), 200);
  let rows;
  if (status) {
    rows = await getPrisma().$queryRawUnsafe(
      `SELECT ${SELECT_COLS}
       FROM coach_portfolio_submissions_table s
       LEFT JOIN team_table t ON t.UserId = s.UserId
       WHERE s.Status = ?
       ORDER BY s.UpdatedAt DESC
       LIMIT ${lim}`,
      String(status),
    );
  } else {
    rows = await getPrisma().$queryRawUnsafe(
      `SELECT ${SELECT_COLS}
       FROM coach_portfolio_submissions_table s
       LEFT JOIN team_table t ON t.UserId = s.UserId
       ORDER BY s.UpdatedAt DESC
       LIMIT ${lim}`,
    );
  }
  return (Array.isArray(rows) ? rows : []).map(mapRow);
}

export async function updateSubmissionStatus({
  userId,
  centerId,
  status,
  adminNote = null,
  reviewedBy,
}) {
  await ensureSchema();
  if (centerId != null) {
    await getPrisma().$executeRawUnsafe(
      `UPDATE coach_portfolio_submissions_table
       SET Status = ?,
           AdminNote = ?,
           ReviewedAt = UTC_TIMESTAMP(),
           ReviewedBy = ?
       WHERE UserId = ? AND CenterId = ?`,
      String(status),
      adminNote != null ? String(adminNote) : null,
      Number(reviewedBy),
      Number(userId),
      Number(centerId),
    );
    return findSubmissionByUserAndCenter(userId, centerId);
  }
  await getPrisma().$executeRawUnsafe(
    `UPDATE coach_portfolio_submissions_table
     SET Status = ?,
         AdminNote = ?,
         ReviewedAt = UTC_TIMESTAMP(),
         ReviewedBy = ?
     WHERE UserId = ?`,
    String(status),
    adminNote != null ? String(adminNote) : null,
    Number(reviewedBy),
    Number(userId),
  );
  return findSubmissionByUserId(userId);
}
