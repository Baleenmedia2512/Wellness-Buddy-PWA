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
  isRepositoryPremiumUploadRole,
  isRepositoryUploadEligible,
  positionAllowsAccess,
  skipsHierarchyVisibility,
} from '../repository.rules.js';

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
 * @param {{ viewerUserId: number, viewerRole?: string, viewerPositionCode?: string, file: object }} args
 */
export async function assertCanViewFile({
  viewerUserId,
  viewerRole,
  viewerPositionCode,
  file,
}) {
  if (!file) throw new ValidationError(404, 'File not found');
  const viewerId = Number(viewerUserId);
  if (viewerId === Number(file.ownerUserId)) return true;
  if (isRepositoryOrgUploader(viewerRole)) return true;

  const hierarchyOk = await isHierarchyVisible(viewerId, file.ownerUserId, {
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
