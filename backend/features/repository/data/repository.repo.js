/**
 * Repository files metadata — MySQL via Prisma raw SQL.
 * Bytes live on MilesWeb FTP (StorageKey).
 */
import { getPrisma } from '../../../shared/lib/prisma.js';
import logger from '../../../shared/lib/logger.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS repository_files_table (
  Id                   BIGINT        NOT NULL AUTO_INCREMENT,
  OwnerUserId          BIGINT        NOT NULL,
  OriginalFileName     VARCHAR(255)  NOT NULL,
  Extension            VARCHAR(16)   NOT NULL DEFAULT '',
  MimeType             VARCHAR(120)  NOT NULL DEFAULT 'application/octet-stream',
  FileSizeBytes        BIGINT        NOT NULL DEFAULT 0,
  Description          VARCHAR(500)  NOT NULL DEFAULT '',
  StorageKey           VARCHAR(240)  NOT NULL,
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
  return {
    ...row,
    id: Number(row.id),
    ownerUserId: Number(row.ownerUserId),
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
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

/**
 * @param {number[]} ownerIds
 * @param {{ search?: string, extension?: string, limit?: number, offset?: number }} [opts]
 */
export async function listByOwnerIds(ownerIds, opts = {}) {
  await ensureSchema();
  const ids = (ownerIds || [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (ids.length === 0) return [];

  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 200);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const placeholders = ids.map(() => '?').join(',');
  const params = [...ids];

  let where = `f.OwnerUserId IN (${placeholders})`;
  const search = String(opts.search || '').trim();
  if (search) {
    where += ` AND (f.OriginalFileName LIKE ? OR f.Description LIKE ? OR t.UserName LIKE ?)`;
    const like = `%${search.replace(/[%_]/g, '')}%`;
    params.push(like, like, like);
  }
  const extension = String(opts.extension || '').trim().toLowerCase();
  if (extension) {
    where += ` AND f.Extension = ?`;
    params.push(extension);
  }

  const sort = String(opts.sort || 'newest').toLowerCase();
  let orderSql = 'f.CreatedAt DESC, f.Id DESC';
  if (sort === 'oldest') orderSql = 'f.CreatedAt ASC, f.Id ASC';
  else if (sort === 'name') orderSql = 'f.OriginalFileName ASC, f.Id DESC';
  else if (sort === 'size') orderSql = 'f.FileSizeBytes DESC, f.Id DESC';

  params.push(limit, offset);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${where}
     ORDER BY ${orderSql}
     LIMIT ? OFFSET ?`,
    ...params,
  );
  return (rows || []).map(mapRow);
}

/**
 * Admin/developer: list all files (optional filters).
 */
export async function listAll(opts = {}) {
  await ensureSchema();
  const limit = Math.min(Math.max(Number(opts.limit) || 100, 1), 200);
  const offset = Math.max(Number(opts.offset) || 0, 0);
  const params = [];
  let where = '1=1';
  const search = String(opts.search || '').trim();
  if (search) {
    where += ` AND (f.OriginalFileName LIKE ? OR f.Description LIKE ? OR t.UserName LIKE ?)`;
    const like = `%${search.replace(/[%_]/g, '')}%`;
    params.push(like, like, like);
  }
  const extension = String(opts.extension || '').trim().toLowerCase();
  if (extension) {
    where += ` AND f.Extension = ?`;
    params.push(extension);
  }
  const sort = String(opts.sort || 'newest').toLowerCase();
  let orderSql = 'f.CreatedAt DESC, f.Id DESC';
  if (sort === 'oldest') orderSql = 'f.CreatedAt ASC, f.Id ASC';
  else if (sort === 'name') orderSql = 'f.OriginalFileName ASC, f.Id DESC';
  else if (sort === 'size') orderSql = 'f.FileSizeBytes DESC, f.Id DESC';

  params.push(limit, offset);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT ${SELECT_COLS}
     FROM repository_files_table f
     LEFT JOIN team_table t ON t.UserId = f.OwnerUserId
     WHERE ${where}
     ORDER BY ${orderSql}
     LIMIT ? OFFSET ?`,
    ...params,
  );
  return (rows || []).map(mapRow);
}

export async function insertFile(row) {
  await ensureSchema();
  const result = await getPrisma().$executeRawUnsafe(
    `INSERT INTO repository_files_table
      (OwnerUserId, OriginalFileName, Extension, MimeType, FileSizeBytes,
       Description, StorageKey, AccessMode, AccessPositionCode)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    Number(row.ownerUserId),
    String(row.originalFileName || '').slice(0, 255),
    String(row.extension || '').slice(0, 16),
    String(row.mimeType || 'application/octet-stream').slice(0, 120),
    Number(row.fileSizeBytes) || 0,
    String(row.description || '').slice(0, 500),
    String(row.storageKey || '').slice(0, 240),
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
