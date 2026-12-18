/**
 * Repository files metadata — MySQL via Prisma raw SQL.
 * Bytes live on MilesWeb FTP (StorageKey).
 */
import { getPrisma } from '../../../shared/lib/prisma.js';
import logger from '../../../shared/lib/logger.js';
import {
  REPOSITORY_HARD_MAX_LIST_LIMIT,
  buildRepositoryViewerAccessSql,
} from '../domain/repository.rules.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS repository_files_table (
  Id                   BIGINT        NOT NULL AUTO_INCREMENT,
  OwnerUserId          BIGINT        NOT NULL,
  OriginalFileName     VARCHAR(255)  NOT NULL,
  Extension            VARCHAR(16)   NOT NULL DEFAULT '',
  MimeType             VARCHAR(120)  NOT NULL DEFAULT 'application/octet-stream',
  FileSizeBytes        BIGINT        NOT NULL DEFAULT 0,
  Description          VARCHAR(500)  NOT NULL DEFAULT '',
  StorageKey           VARCHAR(240)  NOT NULL,
  ResourceType         VARCHAR(16)   NOT NULL DEFAULT 'file',
  ExternalUrl          VARCHAR(2048) NULL,
  AccessMode           VARCHAR(16)   NOT NULL DEFAULT 'min',
  AccessPositionCode   VARCHAR(255)  NOT NULL DEFAULT 'ASSOCIATE',
  CreatedAt            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UpdatedAt            DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  UNIQUE KEY uq_repository_storage_key (StorageKey),
  KEY idx_repository_owner_created (OwnerUserId, CreatedAt),
  KEY idx_repository_created (CreatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const SELECT_COLS = `f.Id AS id, f.OwnerUserId AS ownerUserId,
  f.OriginalFileName AS originalFileName, f.Extension AS extension,
  f.MimeType AS mimeType, f.FileSizeBytes AS fileSizeBytes,
  f.Description AS description, f.StorageKey AS storageKey,
  f.ResourceType AS resourceType, f.ExternalUrl AS externalUrl,
  f.AccessMode AS accessMode, f.AccessPositionCode AS accessPositionCode,
  f.CreatedAt AS createdAt, f.UpdatedAt AS updatedAt,
  t.UserName AS ownerName, t.Role AS ownerRole, t.EventLevel AS ownerEventLevel`;

let ensurePromise = null;

async function ensureSchema() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await getPrisma().$executeRawUnsafe(CREATE_TABLE_SQL);
      // Widen for multi exact-level CSV (e.g. WT,AWT,GET). Ignore if already wide.
      try {
        await getPrisma().$executeRawUnsafe(
          `ALTER TABLE repository_files_table
           MODIFY COLUMN AccessPositionCode VARCHAR(255) NOT NULL DEFAULT 'ASSOCIATE'`,
        );
      } catch (error) {
        logger.warn('repository AccessPositionCode widen skipped', {
          message: error?.message || String(error),
        });
      }
      // Additive link-resource columns (safe if already present).
      try {
        await getPrisma().$executeRawUnsafe(
          `ALTER TABLE repository_files_table
           ADD COLUMN ResourceType VARCHAR(16) NOT NULL DEFAULT 'file'`,
        );
      } catch (error) {
        if (!/Duplicate column|1060/i.test(String(error?.message || ''))) {
          logger.warn('repository ResourceType column skipped', {
            message: error?.message || String(error),
          });
        }
      }
      try {
        await getPrisma().$executeRawUnsafe(
          `ALTER TABLE repository_files_table
           ADD COLUMN ExternalUrl VARCHAR(2048) NULL`,
        );
      } catch (error) {
        if (!/Duplicate column|1060/i.test(String(error?.message || ''))) {
          logger.warn('repository ExternalUrl column skipped', {
            message: error?.message || String(error),
          });
        }
      }
    })().catch((error) => {
      ensurePromise = null;
      logger.warn('repository_files_table could not be prepared', {
        message: error?.message || String(error),
      });
      throw error;
    });
  }
  return ensurePromise;
}

function mapRow(row) {
  if (!row) return null;
  const resourceType = String(row.resourceType || 'file').trim().toLowerCase() === 'link'
    ? 'link'
    : 'file';
  return {
    ...row,
    id: Number(row.id),
    ownerUserId: Number(row.ownerUserId),
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
    resourceType,
    externalUrl: resourceType === 'link' ? (String(row.externalUrl || '').trim() || null) : null,
  };
}

/**
 * @param {number} ownerUserId
 * @returns {Promise<number>}
 */
export async function sumBytesForOwner(ownerUserId) {
  await ensureSchema();
  const id = Number(ownerUserId);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT COALESCE(SUM(FileSizeBytes), 0) AS total
     FROM repository_files_table
     WHERE OwnerUserId = ?`,
    id,
  );
  return Number(rows?.[0]?.total) || 0;
}

/**
 * @param {number} id
 */
export async function findById(id) {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE f.Id = ?
     LIMIT 1`,
    Number(id),
  );
  return mapRow(rows?.[0] || null);
}

function buildListWhere({ ownerIds = null, search, extension, access, nameOnly = false } = {}) {
  const params = [];
  let where = '1=1';

  if (Array.isArray(ownerIds)) {
    const ids = ownerIds
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (ids.length === 0) {
      return { where: '1=0', params: [], empty: true };
    }
    where = `f.OwnerUserId IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  }

  const searchText = String(search || '').trim();
  if (searchText) {
    if (nameOnly) {
      // Autocomplete: name or description, no team join.
      where += ` AND (f.OriginalFileName LIKE ? OR f.Description LIKE ?)`;
      const like = `%${searchText.replace(/[%_\\]/g, '')}%`;
      params.push(like, like);
    } else {
      where += ` AND (f.OriginalFileName LIKE ? OR f.Description LIKE ? OR t.UserName LIKE ? OR f.ExternalUrl LIKE ?)`;
      const like = `%${searchText.replace(/[%_\\]/g, '')}%`;
      params.push(like, like, like, like);
    }
  }

  const ext = String(extension || '').trim().toLowerCase();
  if (ext) {
    where += ` AND f.Extension = ?`;
    params.push(ext);
  }

  const accessSql = buildRepositoryViewerAccessSql(access || { skipPositionFilter: true });
  where += accessSql.sql;
  params.push(...accessSql.params);

  return { where, params, empty: false };
}

function orderSqlForSort(sort) {
  const key = String(sort || 'newest').toLowerCase();
  if (key === 'oldest') return 'f.CreatedAt ASC, f.Id ASC';
  if (key === 'name') return 'f.OriginalFileName ASC, f.Id DESC';
  if (key === 'size') return 'f.FileSizeBytes DESC, f.Id DESC';
  return 'f.CreatedAt DESC, f.Id DESC';
}

function clampListLimit(limit) {
  return Math.min(
    Math.max(Number(limit) || 100, 1),
    REPOSITORY_HARD_MAX_LIST_LIMIT,
  );
}

/**
 * @param {number[]} ownerIds
 * @param {{ search?: string, extension?: string, limit?: number, offset?: number, sort?: string, access?: object }} [opts]
 */
export async function listByOwnerIds(ownerIds, opts = {}) {
  await ensureSchema();
  const built = buildListWhere({
    ownerIds,
    search: opts.search,
    extension: opts.extension,
    access: opts.access,
  });
  if (built.empty) return [];

  const limit = clampListLimit(opts.limit);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${built.where}
     ORDER BY ${orderSqlForSort(opts.sort)}
     LIMIT ? OFFSET ?`,
    ...built.params,
    limit,
    offset,
  );
  return (rows || []).map(mapRow);
}

/**
 * Autocomplete: matching document names + ids. Description is used for matching
 * and may be returned for UI; owner is not joined into the payload.
 * @param {number[]|null} ownerIds null = org-wide
 * @param {{ q: string, limit?: number, access?: object }} opts
 * @returns {Promise<Array<{ id: number, originalFileName: string, description: string }>>}
 */
export async function suggestNames(ownerIds, opts = {}) {
  await ensureSchema();
  const q = String(opts.q || '').trim();
  if (!q) return [];
  const built = buildListWhere({
    ownerIds: ownerIds == null ? null : ownerIds,
    search: q,
    access: opts.access,
    nameOnly: true,
  });
  if (built.empty) return [];

  const limit = Math.min(Math.max(Number(opts.limit) || 10, 1), 10);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT f.Id AS id, f.OriginalFileName AS originalFileName, f.Description AS description, f.OwnerUserId AS ownerUserId
     FROM repository_files_table f
     WHERE ${built.where}
     ORDER BY f.OriginalFileName ASC, f.Id DESC
     LIMIT ?`,
    ...built.params,
    limit,
  );
  return (rows || []).map((row) => {
    const id = Number(row.id ?? row.Id);
    const name = String(row.originalFileName ?? row.OriginalFileName ?? '').trim();
    return {
      id,
      originalFileName: name || `Document ${id}`,
      description: String(row.description ?? row.Description ?? '').trim(),
      ownerUserId: Number(row.ownerUserId ?? row.OwnerUserId) || null,
    };
  });
}

/**
 * Distinct uploaders (for admin see-all entitlement filtering).
 * @returns {Promise<number[]>}
 */
export async function listDistinctOwnerIds() {
  await ensureSchema();
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT DISTINCT OwnerUserId AS ownerUserId FROM repository_files_table`,
  );
  return (rows || [])
    .map((row) => Number(row.ownerUserId ?? row.OwnerUserId))
    .filter((id) => Number.isFinite(id) && id > 0);
}

/**
 * @param {number[]} ownerIds
 * @param {{ search?: string, extension?: string, access?: object }} [opts]
 */
export async function countByOwnerIds(ownerIds, opts = {}) {
  await ensureSchema();
  const built = buildListWhere({
    ownerIds,
    search: opts.search,
    extension: opts.extension,
    access: opts.access,
  });
  if (built.empty) return 0;
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT COUNT(*) AS total
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${built.where}`,
    ...built.params,
  );
  return Number(rows?.[0]?.total) || 0;
}

/**
 * Admin/developer: list all files (optional filters).
 */
export async function listAll(opts = {}) {
  await ensureSchema();
  const built = buildListWhere({
    search: opts.search,
    extension: opts.extension,
    access: opts.access,
  });
  const limit = clampListLimit(opts.limit);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${built.where}
     ORDER BY ${orderSqlForSort(opts.sort)}
     LIMIT ? OFFSET ?`,
    ...built.params,
    limit,
    offset,
  );
  return (rows || []).map(mapRow);
}

/**
 * @param {{ search?: string, extension?: string, access?: object }} [opts]
 */
export async function countAll(opts = {}) {
  await ensureSchema();
  const built = buildListWhere({
    search: opts.search,
    extension: opts.extension,
    access: opts.access,
  });
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT COUNT(*) AS total
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${built.where}`,
    ...built.params,
  );
  return Number(rows?.[0]?.total) || 0;
}

export async function insertFile(row) {
  await ensureSchema();
  const resourceType = String(row.resourceType || 'file').trim().toLowerCase() === 'link'
    ? 'link'
    : 'file';
  const externalUrl = resourceType === 'link'
    ? String(row.externalUrl || '').trim().slice(0, 2048) || null
    : null;
  const result = await getPrisma().$executeRawUnsafe(
    `INSERT INTO repository_files_table
      (OwnerUserId, OriginalFileName, Extension, MimeType, FileSizeBytes,
       Description, StorageKey, ResourceType, ExternalUrl, AccessMode, AccessPositionCode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    Number(row.ownerUserId),
    String(row.originalFileName || '').slice(0, 255),
    String(row.extension || '').slice(0, 16),
    String(row.mimeType || 'application/octet-stream').slice(0, 120),
    Number(row.fileSizeBytes) || 0,
    String(row.description || '').slice(0, 500),
    String(row.storageKey || '').slice(0, 240),
    resourceType,
    externalUrl,
    String(row.accessMode || 'min').slice(0, 16),
    String(row.accessPositionCode || 'ASSOCIATE').slice(0, 255),
  );
  // Prisma executeRawUnsafe returns affected rows count on MySQL; fetch last id.
  const idRows = await getPrisma().$queryRawUnsafe(`SELECT LAST_INSERT_ID() AS id`);
  const id = Number(idRows?.[0]?.id);
  if (!Number.isFinite(id) || id <= 0) {
    logger.warn('repository insert missing LAST_INSERT_ID', { result });
    throw new Error('Could not create repository file row');
  }
  return findById(id);
}

/**
 * Hard delete metadata row.
 * @param {number} id
 * @param {number} ownerUserId
 */
export async function deleteByIdForOwner(id, ownerUserId) {
  await ensureSchema();
  const existing = await findById(id);
  if (!existing || Number(existing.ownerUserId) !== Number(ownerUserId)) {
    return null;
  }
  await getPrisma().$executeRawUnsafe(
    `DELETE FROM repository_files_table WHERE Id = ? AND OwnerUserId = ?`,
    Number(id),
    Number(ownerUserId),
  );
  return existing;
}

/** Hard delete by id (admin). */
export async function deleteById(id) {
  await ensureSchema();
  const existing = await findById(id);
  if (!existing) return null;
  await getPrisma().$executeRawUnsafe(
    `DELETE FROM repository_files_table WHERE Id = ?`,
    Number(id),
  );
  return existing;
}
