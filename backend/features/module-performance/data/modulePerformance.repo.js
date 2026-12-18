/**
 * Module performance events — MySQL via Prisma raw SQL.
 */
import { getPrisma } from '../../../shared/lib/prisma.js';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS module_performance_events_table (
  Id              BIGINT        NOT NULL AUTO_INCREMENT,
  UserId          BIGINT        NOT NULL,
  ModuleKey       VARCHAR(64)   NOT NULL,
  ActionKey       VARCHAR(96)   NOT NULL,
  DurationMs      INT           NOT NULL,
  Status          VARCHAR(32)   NOT NULL DEFAULT 'ok',
  TriggerSource   VARCHAR(32)   NOT NULL DEFAULT 'user_tap',
  Platform        VARCHAR(16)   NULL,
  AppVersion      VARCHAR(32)   NULL,
  MetaJson        JSON          NULL,
  CreatedAt       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  KEY idx_mpe_user_created (UserId, CreatedAt),
  KEY idx_mpe_module_action_created (ModuleKey, ActionKey, CreatedAt),
  KEY idx_mpe_created (CreatedAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let ensurePromise = null;

async function ensureSchema() {
  if (!ensurePromise) {
    ensurePromise = getPrisma().$executeRawUnsafe(CREATE_TABLE_SQL);
  }
  await ensurePromise;
}

/**
 * @param {object} event
 * @returns {Promise<{ id: number }>}
 */
export async function insertEvent(event) {
  await ensureSchema();
  const prisma = getPrisma();
  // MetaJson: pass null or a JSON string. Avoid CAST(? AS JSON) — with null
  // that can 500 on some MySQL builds and surface as a global app error banner.
  const metaValue = event.metaJson == null ? null : String(event.metaJson);
  await prisma.$executeRawUnsafe(
    `INSERT INTO module_performance_events_table
      (UserId, ModuleKey, ActionKey, DurationMs, Status, TriggerSource, Platform, AppVersion, MetaJson, CreatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    event.userId,
    event.moduleKey,
    event.actionKey,
    event.durationMs,
    event.status,
    event.triggerSource,
    event.platform,
    event.appVersion,
    metaValue,
  );
  const rows = await prisma.$queryRawUnsafe(
    `SELECT LAST_INSERT_ID() AS id`,
  );
  return { id: Number(rows?.[0]?.id) || 0 };
}

/**
 * @param {{
 *   targetUserId: number,
 *   moduleKey?: string|null,
 *   actionKey?: string|null,
 *   fromIso?: string|null,
 *   toIso?: string|null,
 *   limit: number,
 * }} filters
 */
export async function listEvents(filters) {
  await ensureSchema();
  const prisma = getPrisma();
  const clauses = ['UserId = ?'];
  const params = [filters.targetUserId];

  if (filters.moduleKey) {
    clauses.push('ModuleKey = ?');
    params.push(filters.moduleKey);
  }
  if (filters.actionKey) {
    clauses.push('ActionKey = ?');
    params.push(filters.actionKey);
  }
  if (filters.fromIso) {
    clauses.push('CreatedAt >= ?');
    params.push(new Date(filters.fromIso));
  }
  if (filters.toIso) {
    clauses.push('CreatedAt <= ?');
    params.push(new Date(filters.toIso));
  }

  params.push(filters.limit);

  const rows = await prisma.$queryRawUnsafe(
    `SELECT
       Id AS id,
       UserId AS userId,
       ModuleKey AS moduleKey,
       ActionKey AS actionKey,
       DurationMs AS durationMs,
       Status AS status,
       TriggerSource AS triggerSource,
       Platform AS platform,
       AppVersion AS appVersion,
       MetaJson AS metaJson,
       CreatedAt AS createdAt
     FROM module_performance_events_table
     WHERE ${clauses.join(' AND ')}
     ORDER BY CreatedAt DESC, Id DESC
     LIMIT ?`,
    ...params,
  );

  return (rows || []).map((row) => ({
    id: Number(row.id),
    userId: Number(row.userId),
    moduleKey: row.moduleKey,
    actionKey: row.actionKey,
    durationMs: Number(row.durationMs),
    status: row.status,
    triggerSource: row.triggerSource,
    platform: row.platform || null,
    appVersion: row.appVersion || null,
    meta: parseMeta(row.metaJson),
    createdAt: row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : String(row.createdAt),
  }));
}

function parseMeta(raw) {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return null;
  }
}
