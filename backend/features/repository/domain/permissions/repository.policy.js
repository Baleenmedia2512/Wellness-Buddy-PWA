/**
 * Repository visibility: hierarchy (downline + upline coaches) + community position.
 */
import { ValidationError } from '../../../../shared/lib/ValidationError.js';
import { getMysqlClient } from '../../../../utils/mysqlClient.js';
import {
  getReportingMemberIds,
  getUplineMembers,
  isReportingDownlineMember,
  loadReportingContextForCoach,
} from '../../../../utils/reportingHierarchyService.js';
import { getReportAccess } from '../../../payments/api/report-access.handler.js';
import {
  canUploadRepository,
  evaluateRepositoryDeleteAccess,
  isRepositoryOrgUploader,
  isRepositoryOwnerLibraryVisible,
  isRepositoryPremiumUploadRole,
  isRepositoryUploadEligible,
  positionAllowsAccess,
  skipsHierarchyVisibility,
} from '../repository.rules.js';
import { getPrisma } from '../../../../shared/lib/prisma.js';

export async function loadRepositoryHierarchyContext(viewerUserId) {
  const db = getMysqlClient();
  return loadReportingContextForCoach(db, Number(viewerUserId));
}

export function getUplineUserIdsForOwner(ownerUserId, context) {
  const ownerId = Number(ownerUserId);
  if (!Number.isFinite(ownerId) || !context) return [];
  return getUplineMembers(ownerId, context)
    .map((row) => Number(row.UserId))
    .filter((id) => Number.isFinite(id) && id > 0);
}

/**
 * Candidate file owners the viewer may see (before position filter).
 * @param {number} viewerUserId
 * @param {{ role?: string }} viewer
 * @returns {Promise<{ ownerIds: number[], seeAll: boolean, context: object|null }>}
 */
export async function resolveVisibleOwnerIds(viewerUserId, viewer = {}) {
  const viewerId = Number(viewerUserId);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    return { ownerIds: [], seeAll: false, context: null };
  }

  if (isRepositoryOrgUploader(viewer.role)) {
    return { ownerIds: [], seeAll: true, context: null };
  }

  const db = getMysqlClient();
  const ctx = await loadReportingContextForCoach(db, viewerId);
  const ownerIds = new Set([viewerId]);

  for (const ancestor of getUplineMembers(viewerId, ctx)) {
    const id = Number(ancestor.UserId);
    if (Number.isFinite(id) && id > 0) ownerIds.add(id);
  }

  for (const id of getReportingMemberIds(viewerId, 'full', ctx)) {
    const n = Number(id);
    if (Number.isFinite(n) && n > 0) ownerIds.add(n);
  }

  return { ownerIds: [...ownerIds], seeAll: false, context: ctx };
}

/**
 * Hierarchy edge between viewer and file owner.
 * @param {number} viewerUserId
 * @param {number} ownerUserId
 * @param {{ role?: string }} owner
 */
export async function isHierarchyVisible(viewerUserId, ownerUserId, owner = {}) {
  const viewerId = Number(viewerUserId);
  const ownerId = Number(ownerUserId);
  if (!Number.isFinite(viewerId) || !Number.isFinite(ownerId)) return false;
  if (viewerId === ownerId) return true;
  if (skipsHierarchyVisibility(owner.role)) return true;

  const db = getMysqlClient();
  const ctx = await loadReportingContextForCoach(db, viewerId);
  // Viewer is downline of owner → owner is on viewer's upline chain
  const uplineHit = getUplineMembers(viewerId, ctx).some(
    (row) => Number(row.UserId) === ownerId,
  );
  if (uplineHit) return true;
  // Viewer is upline coach of owner → owner is in viewer's downline
  if (isReportingDownlineMember(viewerId, ownerId, ctx, 'full')) return true;
  return false;
}

/**
 * Load Role for owner user ids (team_table). Missing rows → empty role.
 * @param {number[]} userIds
 * @returns {Promise<Map<number, string>>}
 */
export async function loadRolesByUserIds(userIds) {
  const ids = [...new Set(
    (Array.isArray(userIds) ? userIds : [])
      .map((n) => Number(n))
      .filter((n) => Number.isFinite(n) && n > 0),
  )];
  const map = new Map();
  if (!ids.length) return map;
  const placeholders = ids.map(() => '?').join(', ');
  const rows = await getPrisma().$queryRawUnsafe(
    `SELECT UserId AS userId, Role AS role
     FROM team_table
     WHERE UserId IN (${placeholders})`,
    ...ids,
  );
  for (const row of rows || []) {
    const id = Number(row.userId ?? row.UserId);
    if (!Number.isFinite(id)) continue;
    map.set(id, String(row.role ?? row.Role ?? ''));
  }
  return map;
}

/**
 * True when this owner's Library uploads may be listed/opened today.
 * Coach/upline need active Premium or trial; admin/developer always visible.
 * @param {number} ownerUserId
 * @param {string|null|undefined} ownerRole
 * @param {{ getAccess?: Function }} [deps]
 */
export async function isOwnerLibraryContentVisibleToday(ownerUserId, ownerRole, deps = {}) {
  if (isRepositoryOrgUploader(ownerRole)) return true;
  if (!isRepositoryPremiumUploadRole(ownerRole)) return false;
  const access = await resolveRepositoryUploadAccess(ownerRole, ownerUserId, deps);
  return access.canUpload === true;
}

/**
 * Map ownerUserId → visible today (for list/suggest filtering).
 * @param {Array<{ userId: number, role?: string|null }>} owners
 * @param {{ getAccess?: Function }} [deps]
 * @returns {Promise<Map<number, boolean>>}
 */
export async function mapOwnerLibraryVisibility(owners, deps = {}) {
  const list = Array.isArray(owners) ? owners : [];
  const map = new Map();
  await Promise.all(list.map(async (owner) => {
    const id = Number(owner?.userId);
    if (!Number.isFinite(id) || id <= 0) return;
    if (map.has(id)) return;
    const visible = await isOwnerLibraryContentVisibleToday(id, owner?.role, deps);
    map.set(id, visible);
  }));
  return map;
}

/**
 * Drop hierarchy owner ids whose Library uploads must stay hidden today.
 * @param {number[]} ownerIds
 * @param {{ getAccess?: Function }} [deps]
 * @returns {Promise<number[]>}
 */
export async function filterOwnerIdsWithVisibleLibrary(ownerIds, deps = {}) {
  const ids = (Array.isArray(ownerIds) ? ownerIds : [])
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (!ids.length) return [];
  const roles = await loadRolesByUserIds(ids);
  const visibility = await mapOwnerLibraryVisibility(
    ids.map((userId) => ({ userId, role: roles.get(userId) || '' })),
    deps,
  );
  return ids.filter((id) => visibility.get(id) === true);
}

/**
 * @param {{ viewerUserId: number, viewerRole?: string, viewerPositionCode?: string, file: object }} args
 */
export async function assertCanViewFile({
  viewerUserId,
  viewerRole,
  viewerPositionCode,
  file,
  deps = {},
}) {
  if (!file) throw new ValidationError(404, 'File not found');
  const viewerId = Number(viewerUserId);
  const ownerId = Number(file.ownerUserId);

  // Premium-gated uploaders: hide all their docs when trial/Premium is not active today
  // (including from the uploader and from admins).
  let ownerRole = file.ownerRole;
  if (ownerRole == null || String(ownerRole).trim() === '') {
    const roles = await loadRolesByUserIds([ownerId]);
    ownerRole = roles.get(ownerId) || '';
  }
  const ownerVisible = await isOwnerLibraryContentVisibleToday(ownerId, ownerRole, deps);
  if (!ownerVisible) {
    throw new ValidationError(404, 'File not found');
  }

  if (viewerId === ownerId) return true;
  if (isRepositoryOrgUploader(viewerRole)) return true;

  const hierarchyOk = await isHierarchyVisible(viewerId, ownerId, {
    role: file.ownerRole,
  });
  if (!hierarchyOk) {
    throw new ValidationError(403, 'You cannot access this file');
  }
  if (!positionAllowsAccess(viewerPositionCode, {
    accessMode: file.accessMode,
    accessPositionCode: file.accessPositionCode,
  })) {
    throw new ValidationError(403, 'Your Community Position cannot open this file');
  }
  return true;
}

/**
 * Org uploaders always. Coach/upline need Premium or an active free trial.
 * @param {string|null|undefined} role
 * @param {number} userId
 * @param {{ getAccess?: Function }} [deps]
 */
export async function assertCanUpload(role, userId, deps = {}) {
  if (isRepositoryOrgUploader(role)) return true;
  if (!isRepositoryPremiumUploadRole(role)) {
    throw new ValidationError(403, 'Upload is not available for your account');
  }
  const getAccess = deps.getAccess || getReportAccess;
  const result = await getAccess({ userId });
  const canUpload = result?.body?.data?.canSeeDetails === true;
  if (!canUpload) {
    throw new ValidationError(403, 'Start your free trial or go Premium to upload');
  }
  return true;
}

/**
 * Resolve upload flags for meta / list (shared with handler).
 * @param {string|null|undefined} role
 * @param {number} userId
 * @param {{ getAccess?: Function }} [deps]
 */
export async function resolveRepositoryUploadAccess(role, userId, deps = {}) {
  const uploadEligible = isRepositoryUploadEligible(role);
  if (isRepositoryOrgUploader(role)) {
    return { canUpload: true, uploadEligible: true, orgUploader: true };
  }
  if (!isRepositoryPremiumUploadRole(role)) {
    return { canUpload: false, uploadEligible: false, orgUploader: false };
  }
  const getAccess = deps.getAccess || getReportAccess;
  let entitled = false;
  try {
    const result = await getAccess({ userId });
    entitled = result?.body?.data?.canSeeDetails === true;
  } catch {
    entitled = false;
  }
  return {
    canUpload: canUploadRepository(role, { entitled }),
    uploadEligible,
    orgUploader: false,
  };
}

export async function assertCanDelete({
  viewerUserId,
  viewerRole = null,
  file,
  ctx = null,
}) {
  if (!file) throw new ValidationError(404, 'File not found');
  const viewerId = Number(viewerUserId);
  const ownerId = Number(file.ownerUserId);

  if (isRepositoryOrgUploader(viewerRole)) {
    return { allowed: true, reason: 'admin', notifyOwner: false };
  }

  let uplineUserIds = [];
  if (viewerId !== ownerId) {
    const context = ctx || (await loadRepositoryHierarchyContext(ownerId));
    uplineUserIds = getUplineUserIdsForOwner(ownerId, context);
  }

  const access = evaluateRepositoryDeleteAccess({
    viewerUserId: viewerId,
    ownerUserId: ownerId,
    uplineUserIds,
    viewerRole,
  });
  if (!access.allowed) {
    throw new ValidationError(403, 'Only the uploader, their upline coach, or an admin can delete this file');
  }
  return access;
}
