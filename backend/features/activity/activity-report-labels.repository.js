/**
 * Persistence for Activity Report Labels (coach/co-coach member groups).
 */
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { getPrisma } from '../../shared/lib/prisma.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import logger from '../../shared/lib/logger.js';

const CREATE_LABELS_SQL = `CREATE TABLE IF NOT EXISTS activity_report_labels_table (
  Id           BIGINT       NOT NULL AUTO_INCREMENT,
  PartnerKey   VARCHAR(64)  NOT NULL,
  Name         VARCHAR(80)  NOT NULL,
  CreatedBy    BIGINT       NOT NULL,
  UpdatedBy    BIGINT       NOT NULL,
  CreatedAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UpdatedAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (Id),
  UNIQUE KEY uq_activity_report_labels_partner_name (PartnerKey, Name),
  KEY idx_activity_report_labels_partner (PartnerKey)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

const CREATE_MEMBERS_SQL = `CREATE TABLE IF NOT EXISTS activity_report_label_members_table (
  LabelId      BIGINT       NOT NULL,
  UserId       BIGINT       NOT NULL,
  CreatedAt    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (LabelId, UserId),
  KEY idx_activity_report_label_members_user (UserId),
  CONSTRAINT fk_activity_report_label_members_label
    FOREIGN KEY (LabelId) REFERENCES activity_report_labels_table (Id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let ensurePromise = null;

async function ensureTables() {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const prisma = getPrisma();
      await prisma.$executeRawUnsafe(CREATE_LABELS_SQL);
      await prisma.$executeRawUnsafe(CREATE_MEMBERS_SQL);
    })().catch((error) => {
      ensurePromise = null;
      logger.warn('activity_report_labels tables could not be prepared', {
        message: error?.message || String(error),
      });
      throw error;
    });
  }
  return ensurePromise;
}

function isMissingTableError(error) {
  return /does not exist|doesn't exist|1146/i.test(String(error?.message || error?.code || ''));
}

/**
 * @param {string} partnerKey
 * @returns {Promise<Array<{ id: number, name: string, memberCount: number, createdBy: number, updatedBy: number }>>}
 */
export async function listLabelsByPartnerKey(partnerKey) {
  await ensureTables();
  const db = getMysqlClient();
  const key = String(partnerKey || '').trim();
  const { data, error } = await db
    .from('activity_report_labels_table')
    .select('Id, Name, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt')
    .eq('PartnerKey', key)
    .order('Name', { ascending: true });

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  const labels = data || [];
  if (labels.length === 0) return [];

  const ids = labels.map((row) => Number(row.Id)).filter((id) => Number.isFinite(id));
  const countByLabel = new Map(ids.map((id) => [id, 0]));

  const { data: memberRows, error: memberError } = await db
    .from('activity_report_label_members_table')
    .select('LabelId')
    .in('LabelId', ids);

  if (memberError) {
    if (!isMissingTableError(memberError)) throw memberError;
  } else {
    for (const row of memberRows || []) {
      const labelId = Number(row.LabelId);
      if (countByLabel.has(labelId)) {
        countByLabel.set(labelId, (countByLabel.get(labelId) || 0) + 1);
      }
    }
  }

  return labels.map((row) => {
    const id = Number(row.Id);
    return {
      id,
      name: String(row.Name || ''),
      memberCount: countByLabel.get(id) || 0,
      createdBy: Number(row.CreatedBy) || null,
      updatedBy: Number(row.UpdatedBy) || null,
      createdAt: row.CreatedAt || null,
      updatedAt: row.UpdatedAt || null,
    };
  });
}

/**
 * @param {number} labelId
 * @returns {Promise<{ id: number, partnerKey: string, name: string, createdBy: number, updatedBy: number }|null>}
 */
export async function findLabelById(labelId) {
  await ensureTables();
  const id = Number(labelId);
  if (!Number.isFinite(id) || id <= 0) return null;

  const db = getMysqlClient();
  const { data, error } = await db
    .from('activity_report_labels_table')
    .select('Id, PartnerKey, Name, CreatedBy, UpdatedBy, CreatedAt, UpdatedAt')
    .eq('Id', id)
    .maybeSingle();

  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  if (!data) return null;

  return {
    id: Number(data.Id),
    partnerKey: String(data.PartnerKey || ''),
    name: String(data.Name || ''),
    createdBy: Number(data.CreatedBy) || null,
    updatedBy: Number(data.UpdatedBy) || null,
    createdAt: data.CreatedAt || null,
    updatedAt: data.UpdatedAt || null,
  };
}

/**
 * @param {number} labelId
 * @returns {Promise<number[]>}
 */
export async function fetchLabelMemberIds(labelId) {
  await ensureTables();
  const id = Number(labelId);
  if (!Number.isFinite(id) || id <= 0) return [];

  const db = getMysqlClient();
  const { data, error } = await db
    .from('activity_report_label_members_table')
    .select('UserId')
    .eq('LabelId', id);

  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }

  return (data || [])
    .map((row) => Number(row.UserId))
    .filter((uid) => Number.isFinite(uid) && uid > 0);
}

/**
 * @param {{ partnerKey: string, name: string, createdBy: number, memberIds: number[] }} payload
 * @returns {Promise<{ id: number, name: string, memberCount: number }>}
 */
export async function createLabel({ partnerKey, name, createdBy, memberIds }) {
  await ensureTables();
  const db = getMysqlClient();
  const stamp = nowUtc();
  const { data, error } = await db
    .from('activity_report_labels_table')
    .insert({
      PartnerKey: partnerKey,
      Name: name,
      CreatedBy: createdBy,
      UpdatedBy: createdBy,
      CreatedAt: stamp,
      UpdatedAt: stamp,
    })
    .select('Id, Name')
    .single();

  if (error) throw error;

  const labelId = Number(data.Id);
  await replaceLabelMembers(labelId, memberIds);

  return {
    id: labelId,
    name: String(data.Name || name),
    memberCount: memberIds.length,
  };
}

/**
 * @param {number} labelId
 * @param {{ name?: string, updatedBy: number, memberIds?: number[]|null }} patch
 */
export async function updateLabel(labelId, { name, updatedBy, memberIds = null }) {
  await ensureTables();
  const id = Number(labelId);
  const db = getMysqlClient();
  const stamp = nowUtc();
  const update = {
    UpdatedBy: updatedBy,
    UpdatedAt: stamp,
  };
  if (typeof name === 'string') update.Name = name;

  const { error } = await db
    .from('activity_report_labels_table')
    .update(update)
    .eq('Id', id);

  if (error) throw error;

  if (Array.isArray(memberIds)) {
    await replaceLabelMembers(id, memberIds);
  }
}

/**
 * @param {number} labelId
 */
export async function deleteLabel(labelId) {
  await ensureTables();
  const id = Number(labelId);
  const db = getMysqlClient();

  // Members cascade via FK; delete explicitly for clients without FK enforce.
  await db.from('activity_report_label_members_table').delete().eq('LabelId', id);
  const { error } = await db.from('activity_report_labels_table').delete().eq('Id', id);
  if (error) throw error;
}

/**
 * @param {number} labelId
 * @param {number[]} memberIds
 */
export async function replaceLabelMembers(labelId, memberIds) {
  await ensureTables();
  const id = Number(labelId);
  const db = getMysqlClient();
  await db.from('activity_report_label_members_table').delete().eq('LabelId', id);

  const ids = Array.isArray(memberIds) ? memberIds : [];
  if (ids.length === 0) return;

  const stamp = nowUtc();
  const rows = ids.map((userId) => ({
    LabelId: id,
    UserId: userId,
    CreatedAt: stamp,
  }));

  const { error } = await db.from('activity_report_label_members_table').insert(rows);
  if (error) throw error;
}

/**
 * @param {number[]} userIds
 * @returns {Promise<Map<number, { userId: number, memberName: string }>>}
 */
export async function fetchMemberDisplayByIds(userIds) {
  const ids = [...new Set(
    (Array.isArray(userIds) ? userIds : [])
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0),
  )];
  if (ids.length === 0) return new Map();

  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('UserId, UserName')
    .in('UserId', ids);

  if (error) throw error;

  const map = new Map();
  for (const row of data || []) {
    const userId = Number(row.UserId);
    if (!Number.isFinite(userId)) continue;
    map.set(userId, {
      userId,
      memberName: row.UserName || `User ${userId}`,
    });
  }
  return map;
}
