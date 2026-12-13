/**
 * Centralized approval requests & audit history persistence (MySQL / Prisma).
 * Tables auto-initialize cleanly on first use (matching wallet/good-habits repos)
 * and enforce atomic single-use claiming via conditional SQL UPDATE.
 */
import { getPrisma } from '../../shared/lib/prisma.js';
import logger from '../../shared/lib/logger.js';

const CREATE_REQUESTS_SQL = `CREATE TABLE IF NOT EXISTS approval_workflow_requests_table (
  id                 VARCHAR(64)  NOT NULL,
  approval_type      VARCHAR(64)  NOT NULL,
  entity_id          VARCHAR(128) NULL,
  requester_user_id  BIGINT       NULL,
  requester_name     VARCHAR(191) NULL,
  requester_email    VARCHAR(191) NULL,
  approver_user_id   BIGINT       NULL,
  approver_email     VARCHAR(191) NOT NULL,
  approver_name      VARCHAR(191) NULL,
  status             VARCHAR(24)  NOT NULL DEFAULT 'pending',
  token_hash         CHAR(64)     NULL,
  expires_at         DATETIME(3)  NOT NULL,
  request_details    JSON         NOT NULL,
  metadata           JSON         NULL,
  decided_by_user_id BIGINT       NULL,
  decided_by_email   VARCHAR(191) NULL,
  decided_by_name    VARCHAR(191) NULL,
  decided_action     VARCHAR(24)  NULL,
  decision_reason    VARCHAR(500) NULL,
  decided_at         DATETIME(3)  NULL,
  created_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_approval_workflow_token_hash (token_hash),
  KEY idx_approval_workflow_type_req_status (approval_type, requester_user_id, status),
  KEY idx_approval_workflow_type_ent_status (approval_type, entity_id, status),
  KEY idx_approval_workflow_approver_status (approver_user_id, status),
  KEY idx_approval_workflow_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const CREATE_HISTORY_SQL = `CREATE TABLE IF NOT EXISTS approval_history_table (
  id                BIGINT       NOT NULL AUTO_INCREMENT,
  request_id        VARCHAR(64)  NOT NULL,
  approval_type     VARCHAR(64)  NOT NULL,
  entity_id         VARCHAR(128) NULL,
  requester_user_id BIGINT       NULL,
  approver_user_id  BIGINT       NULL,
  approver_email    VARCHAR(191) NULL,
  actor_user_id     BIGINT       NULL,
  actor_email       StringOrVarChar NULL,
  actor_name        VARCHAR(191) NULL,
  action            VARCHAR(32)  NOT NULL,
  previous_status   VARCHAR(24)  NULL,
  new_status        VARCHAR(24)  NOT NULL,
  request_details   JSON         NOT NULL,
  metadata          JSON         NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_approval_history_request (request_id, created_at),
  KEY idx_approval_history_type_req (approval_type, requester_user_id, created_at),
  KEY idx_approval_history_approver (approver_user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`.replace('actor_email       StringOrVarChar NULL', 'actor_email       VARCHAR(191) NULL');

let ensurePromise = null;

function toNullableNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'bigint') return Number(val);
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toIsoOrNull(val) {
  if (!val) return null;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.toISOString() : null;
  const s = String(val).trim();
  if (!s) return null;
  const parsed = new Date(s.includes('T') || s.endsWith('Z') ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : s;
}

function toMysqlDateTime3(isoOrDate) {
  if (!isoOrDate) return null;
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().replace('T', ' ').replace('Z', '');
}

function parseJsonColumn(val, fallback = {}) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(String(val));
  } catch {
    return fallback;
  }
}

function mapRequestRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    approvalType: String(row.approval_type),
    entityId: row.entity_id != null ? String(row.entity_id) : null,
    requesterUserId: toNullableNumber(row.requester_user_id),
    requesterName: row.requester_name ?? null,
    requesterEmail: row.requester_email ?? null,
    approverUserId: toNullableNumber(row.approver_user_id),
    approverEmail: String(row.approver_email || ''),
    approverName: row.approver_name ?? null,
    status: String(row.status || 'pending'),
    tokenHash: row.token_hash ?? null,
    expiresAt: toIsoOrNull(row.expires_at),
    requestDetails: parseJsonColumn(row.request_details, {}),
    metadata: parseJsonColumn(row.metadata, null),
    decidedByUserId: toNullableNumber(row.decided_by_user_id),
    decidedByEmail: row.decided_by_email ?? null,
    decidedByName: row.decided_by_name ?? null,
    decidedAction: row.decided_action ?? null,
    decisionReason: row.decision_reason ?? null,
    decidedAt: toIsoOrNull(row.decided_at),
    createdAt: toIsoOrNull(row.created_at),
    updatedAt: toIsoOrNull(row.updated_at),
  };
}

function mapHistoryRow(row) {
  if (!row) return null;
  return {
    id: toNullableNumber(row.id),
    requestId: String(row.request_id),
    approvalType: String(row.approval_type),
    entityId: row.entity_id != null ? String(row.entity_id) : null,
    requesterUserId: toNullableNumber(row.requester_user_id),
    approverUserId: toNullableNumber(row.approver_user_id),
    approverEmail: row.approver_email ?? null,
    actorUserId: toNullableNumber(row.actor_user_id),
    actorEmail: row.actor_email ?? null,
    actorName: row.actor_name ?? null,
    action: String(row.action),
    previousStatus: row.previous_status ?? null,
    newStatus: String(row.new_status),
    requestDetails: parseJsonColumn(row.request_details, {}),
    metadata: parseJsonColumn(row.metadata, null),
    createdAt: toIsoOrNull(row.created_at),
  };
}

export async function ensureApprovalSchema() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const prisma = getPrisma();
      await prisma.$executeRawUnsafe(CREATE_REQUESTS_SQL);
      await prisma.$executeRawUnsafe(CREATE_HISTORY_SQL);
    })().catch((err) => {
      ensurePromise = null;
      logger.warn('[approvals] schema ensure failed', { message: err?.message || String(err) });
      throw err;
    });
  }
  return ensurePromise;
}

export async function createRequest(row) {
  await ensureApprovalSchema();
  const nowSql = toMysqlDateTime3(row.createdAt || new Date());
  await getPrisma().$executeRawUnsafe(
    `INSERT INTO approval_workflow_requests_table (
      id, approval_type, entity_id, requester_user_id, requester_name, requester_email,
      approver_user_id, approver_email, approver_name, status, token_hash, expires_at,
      request_details, metadata, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    row.id,
    row.approvalType,
    row.entityId ?? null,
    toNullableNumber(row.requesterUserId),
    row.requesterName ?? null,
    row.requesterEmail ?? null,
    toNullableNumber(row.approverUserId),
    row.approverEmail,
    row.approverName ?? null,
    row.status || 'pending',
    row.tokenHash ?? null,
    toMysqlDateTime3(row.expiresAt),
    JSON.stringify(row.requestDetails || {}),
    row.metadata != null ? JSON.stringify(row.metadata) : null,
    nowSql,
    nowSql,
  );
  return findRequestById(row.id);
}

export async function findRequestById(id) {
  await ensureApprovalSchema();
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT * FROM approval_workflow_requests_table WHERE id = ? LIMIT 1`,
    cleanId,
  );
  return Array.isArray(rows) && rows[0] ? mapRequestRow(rows[0]) : null;
}

export async function findPendingRequests({ approvalType, entityId = null, requesterUserId = null }) {
  await ensureApprovalSchema();
  const clauses = ['approval_type = ?', `status = 'pending'`];
  const params = [String(approvalType)];
  if (entityId != null && String(entityId).trim() !== '') {
    clauses.push('entity_id = ?');
    params.push(String(entityId).trim());
  }
  if (requesterUserId != null && Number.isFinite(Number(requesterUserId))) {
    clauses.push('requester_user_id = ?');
    params.push(Number(requesterUserId));
  }
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT * FROM approval_workflow_requests_table
     WHERE ${clauses.join(' AND ')}
     ORDER BY created_at DESC`,
    ...params,
  );
  return Array.isArray(rows) ? rows.map(mapRequestRow) : [];
}

export async function findLatestRequest({ approvalType, entityId = null, requesterUserId = null, status = null }) {
  await ensureApprovalSchema();
  const clauses = ['approval_type = ?'];
  const params = [String(approvalType)];
  if (entityId != null && String(entityId).trim() !== '') {
    clauses.push('entity_id = ?');
    params.push(String(entityId).trim());
  }
  if (requesterUserId != null && Number.isFinite(Number(requesterUserId))) {
    clauses.push('requester_user_id = ?');
    params.push(Number(requesterUserId));
  }
  if (status) {
    clauses.push('status = ?');
    params.push(String(status));
  }
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT * FROM approval_workflow_requests_table
     WHERE ${clauses.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT 1`,
    ...params,
  );
  return Array.isArray(rows) && rows[0] ? mapRequestRow(rows[0]) : null;
}

/**
 * Atomically transition one `pending` request matching both `id` and
 * `tokenHash`, clearing `token_hash` so the single-use link cannot be replayed.
 */
export async function claimPendingRequestForDecision({
  requestId,
  tokenHash,
  newStatus,
  decidedByUserId = null,
  decidedByEmail = null,
  decidedByName = null,
  decidedAction = null,
  decisionReason = null,
  decidedAt = new Date(),
}) {
  await ensureApprovalSchema();
  const ts = toMysqlDateTime3(decidedAt);
  const affected = await getPrisma().$executeRawUnsafe(
    `UPDATE approval_workflow_requests_table
     SET status = ?,
         token_hash = NULL,
         decided_by_user_id = ?,
         decided_by_email = ?,
         decided_by_name = ?,
         decided_action = ?,
         decision_reason = ?,
         decided_at = ?,
         updated_at = ?
     WHERE id = ?
       AND status = 'pending'
       AND token_hash = ?`,
    String(newStatus),
    toNullableNumber(decidedByUserId),
    decidedByEmail ?? null,
    decidedByName ?? null,
    decidedAction ?? null,
    decisionReason ?? null,
    ts,
    ts,
    String(requestId),
    String(tokenHash),
  );
  if (Number(affected) !== 1) {
    return { claimed: false, request: await findRequestById(requestId) };
  }
  return { claimed: true, request: await findRequestById(requestId) };
}

export async function updatePendingRequestToken({
  requestId,
  tokenHash,
  expiresAt,
  metadata = undefined,
  updatedAt = new Date(),
}) {
  await ensureApprovalSchema();
  const ts = toMysqlDateTime3(updatedAt);
  const expSql = toMysqlDateTime3(expiresAt);
  const setMeta = metadata !== undefined ? ', metadata = ?' : '';
  const params = metadata !== undefined
    ? [String(tokenHash), expSql, ts, JSON.stringify(metadata), String(requestId)]
    : [String(tokenHash), expSql, ts, String(requestId)];
  const affected = await getPrisma().$executeRawUnsafe(
    `UPDATE approval_workflow_requests_table
     SET token_hash = ?, expires_at = ?, updated_at = ?${setMeta}
     WHERE id = ? AND status = 'pending'`,
    ...params,
  );
  if (Number(affected) !== 1) return null;
  return findRequestById(requestId);
}

export async function markRequestCancelled({
  requestId,
  cancelledAt = new Date(),
  actorUserId = null,
  actorEmail = null,
  actorName = null,
  reason = null,
}) {
  await ensureApprovalSchema();
  const ts = toMysqlDateTime3(cancelledAt);
  const affected = await getPrisma().$executeRawUnsafe(
    `UPDATE approval_workflow_requests_table
     SET status = 'cancelled',
         token_hash = NULL,
         decided_by_user_id = ?,
         decided_by_email = ?,
         decided_by_name = ?,
         decided_action = 'cancel',
         decision_reason = ?,
         decided_at = ?,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    toNullableNumber(actorUserId),
    actorEmail ?? null,
    actorName ?? null,
    reason ?? null,
    ts,
    ts,
    String(requestId),
  );
  return { updated: Number(affected) === 1, request: await findRequestById(requestId) };
}

export async function markRequestExpired({ requestId, expiredAt = new Date() }) {
  await ensureApprovalSchema();
  const ts = toMysqlDateTime3(expiredAt);
  const affected = await getPrisma().$executeRawUnsafe(
    `UPDATE approval_workflow_requests_table
     SET status = 'expired',
         token_hash = NULL,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
    ts,
    String(requestId),
  );
  return { updated: Number(affected) === 1, request: await findRequestById(requestId) };
}

/**
 * Resolve any matching pending request when a legacy endpoint (e.g. OTP)
 * completes or supersedes it, invalidating its single-use email token.
 */
export async function resolvePendingFromLegacy({
  approvalType,
  entityId = null,
  requesterUserId = null,
  newStatus,
  decidedAction,
  actorUserId = null,
  actorEmail = null,
  actorName = null,
  reason = null,
  decidedAt = new Date(),
}) {
  const pending = await findPendingRequests({ approvalType, entityId, requesterUserId });
  if (!pending.length) return [];
  const ts = toMysqlDateTime3(decidedAt);
  const updated = [];
  for (const reqRow of pending) {
    const affected = await getPrisma().$executeRawUnsafe(
      `UPDATE approval_workflow_requests_table
       SET status = ?,
           token_hash = NULL,
           decided_by_user_id = ?,
           decided_by_email = ?,
           decided_by_name = ?,
           decided_action = ?,
           decision_reason = ?,
           decided_at = ?,
           updated_at = ?
       WHERE id = ? AND status = 'pending'`,
      String(newStatus),
      toNullableNumber(actorUserId),
      actorEmail ?? null,
      actorName ?? null,
      decidedAction ?? null,
      reason ?? null,
      ts,
      ts,
      reqRow.id,
    );
    if (Number(affected) === 1) {
      updated.push({ previous: reqRow, current: await findRequestById(reqRow.id) });
    }
  }
  return updated;
}

export async function appendHistory(entry) {
  await ensureApprovalSchema();
  const createdSql = toMysqlDateTime3(entry.createdAt || new Date());
  await getPrisma().$executeRawUnsafe(
    `INSERT INTO approval_history_table (
      request_id, approval_type, entity_id, requester_user_id,
      approver_user_id, approver_email, actor_user_id, actor_email, actor_name,
      action, previous_status, new_status, request_details, metadata, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    String(entry.requestId),
    String(entry.approvalType),
    entry.entityId ?? null,
    toNullableNumber(entry.requesterUserId),
    toNullableNumber(entry.approverUserId),
    entry.approverEmail ?? null,
    toNullableNumber(entry.actorUserId),
    entry.actorEmail ?? null,
    entry.actorName ?? null,
    String(entry.action),
    entry.previousStatus ?? null,
    String(entry.newStatus),
    JSON.stringify(entry.requestDetails || {}),
    entry.metadata != null ? JSON.stringify(entry.metadata) : null,
    createdSql,
  );
  return true;
}

export async function listHistory({
  requestId = null,
  approvalType = null,
  entityId = null,
  requesterUserId = null,
  approverUserId = null,
  limit = 50,
} = {}) {
  await ensureApprovalSchema();
  const clauses = [];
  const params = [];
  if (requestId) {
    clauses.push('request_id = ?');
    params.push(String(requestId).trim());
  }
  if (approvalType) {
    clauses.push('approval_type = ?');
    params.push(String(approvalType).trim());
  }
  if (entityId != null && String(entityId).trim() !== '') {
    clauses.push('entity_id = ?');
    params.push(String(entityId).trim());
  }
  if (requesterUserId != null && Number.isFinite(Number(requesterUserId))) {
    clauses.push('requester_user_id = ?');
    params.push(Number(requesterUserId));
  }
  if (approverUserId != null && Number.isFinite(Number(approverUserId))) {
    clauses.push('approver_user_id = ?');
    params.push(Number(approverUserId));
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT * FROM approval_history_table ${whereSql} ORDER BY created_at DESC, id DESC LIMIT ?`,
    ...params,
    safeLimit,
  );
  return Array.isArray(rows) ? rows.map(mapHistoryRow) : [];
}
