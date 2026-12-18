/**
 * Who may view another member's module performance events.
 */
import { ValidationError } from '../../../../shared/lib/ValidationError.js';
import { getPrisma } from '../../../../shared/lib/prisma.js';
import { findByUserId } from '../../../user/user.repository.js';
import { canUseTeamViewer, isAdminLikeRole } from '../modulePerformance.rules.js';

/**
 * Walk CoachId chain from target up to depth 50; true if viewer is an ancestor.
 * @param {number} viewerUserId
 * @param {number} targetUserId
 * @returns {Promise<boolean>}
 */
async function isCoachAncestor(viewerUserId, targetUserId) {
  const prisma = getPrisma();
  let currentId = targetUserId;
  for (let depth = 0; depth < 50; depth += 1) {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT CoachId AS coachId FROM team_table WHERE UserId = ? LIMIT 1`,
      currentId,
    );
    const coachId = rows?.[0]?.coachId != null ? Number(rows[0].coachId) : null;
    if (!Number.isFinite(coachId) || coachId <= 0) return false;
    if (coachId === viewerUserId) return true;
    currentId = coachId;
  }
  return false;
}

/**
 * @param {number} viewerUserId
 * @param {number} targetUserId
 */
export async function assertCanViewModulePerformance(viewerUserId, targetUserId) {
  if (viewerUserId === targetUserId) return;

  const viewer = await findByUserId(viewerUserId, '"UserId", "Role"');
  if (!viewer) throw new ValidationError(404, 'Viewer not found');

  const role = viewer.Role;
  if (isAdminLikeRole(role)) return;

  if (!canUseTeamViewer(role)) {
    throw new ValidationError(403, 'Not allowed to view this member');
  }

  const ok = await isCoachAncestor(viewerUserId, targetUserId);
  if (!ok) {
    throw new ValidationError(403, 'Not allowed to view this member');
  }
}
