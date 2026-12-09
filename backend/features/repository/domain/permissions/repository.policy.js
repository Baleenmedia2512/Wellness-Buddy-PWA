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
import {
  canUploadRepository,
  positionAllowsAccess,
  skipsHierarchyVisibility,
} from '../repository.rules.js';

/**
 * Candidate file owners the viewer may see (before position filter).
 * @param {number} viewerUserId
 * @param {{ role?: string }} viewer
 * @returns {Promise<{ ownerIds: number[], seeAll: boolean }>}
 */
export async function resolveVisibleOwnerIds(viewerUserId, viewer = {}) {
  const viewerId = Number(viewerUserId);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    return { ownerIds: [], seeAll: false };
  }

  if (canUploadRepository(viewer.role)) {
    return { ownerIds: [], seeAll: true };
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

  return { ownerIds: [...ownerIds], seeAll: false };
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
  if (canUploadRepository(viewerRole)) return true;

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

export function assertCanUpload(role) {
  if (!canUploadRepository(role)) {
    throw new ValidationError(403, 'Upload is limited to admin for now');
  }
}

export function assertCanDelete({ viewerUserId, viewerRole, file }) {
  if (!file) throw new ValidationError(404, 'File not found');
  if (canUploadRepository(viewerRole)) return;
  if (Number(viewerUserId) === Number(file.ownerUserId)) return;
  throw new ValidationError(403, 'Only the uploader can delete this file');
}
