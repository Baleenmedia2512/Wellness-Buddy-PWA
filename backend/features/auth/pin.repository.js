/**
 * Persistence for 4-digit PIN credentials and email-verified PIN reset tokens.
 * Tables auto-initialize on first use via CREATE TABLE IF NOT EXISTS.
 */
import { getPrisma } from '../../shared/lib/prisma.js';
import logger from '../../shared/lib/logger.js';

const CREATE_PIN_CREDENTIALS_SQL = `CREATE TABLE IF NOT EXISTS user_pin_credentials_table (
  user_id         INT          NOT NULL,
  pin_hash        VARCHAR(255) NOT NULL,
  failed_attempts INT          NOT NULL DEFAULT 0,
  locked_until    DATETIME(3)  NULL,
  created_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at      DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const CREATE_PIN_RESET_TOKENS_SQL = `CREATE TABLE IF NOT EXISTS pin_reset_tokens_table (
  id                VARCHAR(64)  NOT NULL,
  user_id           INT          NOT NULL,
  email             VARCHAR(255) NOT NULL,
  token_hash        CHAR(64)     NOT NULL,
  platform          VARCHAR(16)  NOT NULL DEFAULT 'web',
  return_url        VARCHAR(512) NULL,
  expires_at        DATETIME(3)  NOT NULL,
  email_verified_at DATETIME(3)  NULL,
  used_at           DATETIME(3)  NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_pin_reset_token_hash (token_hash),
  KEY idx_pin_reset_user_used (user_id, used_at),
  KEY idx_pin_reset_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let ensureTablesPromise = null;

async function ensurePinTables() {
  if (!ensureTablesPromise) {
    ensureTablesPromise = (async () => {
      const prisma = getPrisma();
      await prisma.$executeRawUnsafe(CREATE_PIN_CREDENTIALS_SQL);
      await prisma.$executeRawUnsafe(CREATE_PIN_RESET_TOKENS_SQL);
    })().catch((err) => {
      ensureTablesPromise = null;
      logger.warn('[pin.repository] failed to ensure PIN tables', { message: err?.message });
      throw err;
    });
  }
  return ensureTablesPromise;
}

export async function getPinCredential(userId) {
  await ensurePinTables();
  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT user_id, pin_hash, failed_attempts, locked_until, created_at, updated_at
       FROM user_pin_credentials_table
      WHERE user_id = ?
      LIMIT 1`,
    Number(userId),
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function hasUserPin(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return false;
  const row = await getPinCredential(uid);
  return Boolean(row && row.pin_hash);
}

export async function upsertUserPin(userId, pinHash) {
  await ensurePinTables();
  const prisma = getPrisma();
  const now = new Date();
  await prisma.$executeRawUnsafe(
    `INSERT INTO user_pin_credentials_table (user_id, pin_hash, failed_attempts, locked_until, created_at, updated_at)
     VALUES (?, ?, 0, NULL, ?, ?)
     ON DUPLICATE KEY UPDATE
       pin_hash = VALUES(pin_hash),
       failed_attempts = 0,
       locked_until = NULL,
       updated_at = VALUES(updated_at)`,
    Number(userId),
    String(pinHash),
    now,
    now,
  );
}

export async function recordFailedPinAttempt(userId, failedAttempts, lockedUntil) {
  await ensurePinTables();
  const prisma = getPrisma();
  await prisma.$executeRawUnsafe(
    `UPDATE user_pin_credentials_table
        SET failed_attempts = ?,
            locked_until = ?,
            updated_at = ?
      WHERE user_id = ?`,
    Number(failedAttempts),
    lockedUntil || null,
    new Date(),
    Number(userId),
  );
}

export async function clearPinLockout(userId) {
  await ensurePinTables();
  const prisma = getPrisma();
  await prisma.$executeRawUnsafe(
    `UPDATE user_pin_credentials_table
        SET failed_attempts = 0,
            locked_until = NULL,
            updated_at = ?
      WHERE user_id = ?`,
    new Date(),
    Number(userId),
  );
}

export async function invalidateActivePinResetTokens(userId) {
  await ensurePinTables();
  const prisma = getPrisma();
  await prisma.$executeRawUnsafe(
    `UPDATE pin_reset_tokens_table
        SET used_at = ?
      WHERE user_id = ?
        AND used_at IS NULL`,
    new Date(),
    Number(userId),
  );
}

export async function insertPinResetToken({
  id,
  userId,
  email,
  tokenHash,
  platform = 'web',
  returnUrl = null,
  expiresAt,
}) {
  await ensurePinTables();
  const prisma = getPrisma();
  await prisma.$executeRawUnsafe(
    `INSERT INTO pin_reset_tokens_table
       (id, user_id, email, token_hash, platform, return_url, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    String(id),
    Number(userId),
    String(email),
    String(tokenHash),
    String(platform || 'web'),
    returnUrl ? String(returnUrl) : null,
    expiresAt,
    new Date(),
  );
}

export async function findPinResetTokenByHash(tokenHash) {
  await ensurePinTables();
  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, user_id, email, token_hash, platform, return_url, expires_at, email_verified_at, used_at, created_at
       FROM pin_reset_tokens_table
      WHERE token_hash = ?
      LIMIT 1`,
    String(tokenHash),
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function findPinResetTokenById(id) {
  await ensurePinTables();
  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, user_id, email, token_hash, platform, return_url, expires_at, email_verified_at, used_at, created_at
       FROM pin_reset_tokens_table
      WHERE id = ?
      LIMIT 1`,
    String(id),
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function findLatestActivePinResetByEmail(email) {
  await ensurePinTables();
  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, user_id, email, token_hash, platform, return_url, expires_at, email_verified_at, used_at, created_at
       FROM pin_reset_tokens_table
      WHERE LOWER(email) = LOWER(?)
        AND used_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1`,
    String(email).trim(),
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function invalidatePinResetTokenById(id) {
  await ensurePinTables();
  const prisma = getPrisma();
  await prisma.$executeRawUnsafe(
    `UPDATE pin_reset_tokens_table
        SET used_at = ?
      WHERE id = ?
        AND used_at IS NULL`,
    new Date(),
    String(id),
  );
}

export async function findLatestActivePinResetByUserId(userId) {
  await ensurePinTables();
  const prisma = getPrisma();
  const rows = await prisma.$queryRawUnsafe(
    `SELECT id, user_id, email, token_hash, platform, return_url, expires_at, email_verified_at, used_at, created_at
       FROM pin_reset_tokens_table
      WHERE user_id = ?
        AND used_at IS NULL
        AND email_verified_at IS NULL
      ORDER BY created_at DESC
      LIMIT 1`,
    Number(userId),
  );
  return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

export async function promoteVerifiedPinResetToken(id, resetTokenHash, expiresAt) {
  await ensurePinTables();
  const prisma = getPrisma();
  const now = new Date();
  const affected = await prisma.$executeRawUnsafe(
    `UPDATE pin_reset_tokens_table
        SET token_hash = ?,
            email_verified_at = ?,
            expires_at = ?
      WHERE id = ?
        AND used_at IS NULL
        AND email_verified_at IS NULL`,
    String(resetTokenHash),
    now,
    expiresAt,
    String(id),
  );
  return Number(affected) > 0;
}

export async function markPinResetEmailVerified(id) {
  await ensurePinTables();
  const prisma = getPrisma();
  const now = new Date();
  await prisma.$executeRawUnsafe(
    `UPDATE pin_reset_tokens_table
        SET email_verified_at = COALESCE(email_verified_at, ?)
      WHERE id = ?
        AND used_at IS NULL`,
    now,
    String(id),
  );
  return now;
}

/**
 * Atomically mark a verified, unused, unexpired token as consumed.
 * Returns true iff this call claimed the token (prevents replay races).
 */
export async function consumePinResetToken(id) {
  await ensurePinTables();
  const prisma = getPrisma();
  const now = new Date();
  const affected = await prisma.$executeRawUnsafe(
    `UPDATE pin_reset_tokens_table
        SET used_at = ?
      WHERE id = ?
        AND used_at IS NULL
        AND email_verified_at IS NOT NULL
        AND expires_at > ?`,
    now,
    String(id),
    now,
  );
  return Number(affected) > 0;
}
