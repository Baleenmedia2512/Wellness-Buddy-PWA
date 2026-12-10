/**
 * Activity Report Labels service — CRUD + eligible member picker.
 * Shared within Sponsor ↔ Co-Sponsor seat (PartnerKey).
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { resolveLeadSeatForUser } from '../../utils/coachTeamSeats.js';
import * as userRepo from '../user/user.repository.js';
import { canAccessPage, getForMe } from '../nav-page-access/index.js';
import {
  buildActivityReportLabelPartnerKey,
  intersectActivityReportUserIdsWithLabel,
} from './domain/activity-report.labels.js';
import { resolveActivityReportUserIds, TEAM_SCOPES } from './domain/activity-report.scope.js';
import { lookupActivityReportMemberMeta } from './domain/activity-report.hierarchy.js';
import * as labelsRepo from './activity-report-labels.repository.js';

function assertLabelsFeatureEnabled() {
  if (!isEnabled('ff.activity-report-labels')) {
    throw new ValidationError(403, 'Activity Report Labels are disabled');
  }
}

/**
 * @param {string|null|undefined} role
 * @returns {'admin'|'coach'}
 */
function mapRoleForScope(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'admin' || r === 'developer') return 'admin';
  return 'coach';
}

async function assertCanManageLabels(viewerUserId) {
  const viewerId = Number(viewerUserId);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    throw new ValidationError(400, 'userId is required');
  }

  const profile = await userRepo.findByUserId(viewerId, '"UserId", "Role"');
  if (!profile) {
    throw new ValidationError(404, 'Viewer not found');
  }

  const access = await getForMe({ requesterUserId: viewerId });
  const activityAvailable = canAccessPage(access.body?.data?.pages, 'activity-report');
  if (!activityAvailable) {
    throw new ValidationError(403, 'You are not allowed to manage Activity Report labels');
  }

  return { viewerId, role: profile.Role };
}

/**
 * @param {number} viewerId
 * @returns {Promise<string>}
 */
export async function resolveViewerLabelPartnerKey(viewerId) {
  const db = getMysqlClient();
  const seat = await resolveLeadSeatForUser(db, viewerId);
  return buildActivityReportLabelPartnerKey({
    teamId: seat?.teamId || null,
    userId: viewerId,
  });
}

/**
 * Full-team pool used for picker + write validation.
 * @param {number} viewerId
 * @param {string|null|undefined} role
 */
async function resolveEligiblePool(viewerId, role) {
  const scopeRole = mapRoleForScope(role);
  const [directScope, fullScope] = await Promise.all([
    resolveActivityReportUserIds({
      userId: viewerId,
      role: scopeRole,
      teamScope: TEAM_SCOPES.DIRECT,
    }),
    resolveActivityReportUserIds({
      userId: viewerId,
      role: scopeRole,
      teamScope: TEAM_SCOPES.FULL,
    }),
  ]);

  const directSet = new Set(
    (directScope.userIds || []).map(Number).filter((id) => Number.isFinite(id)),
  );
  // Direct may already include viewer; also tag pure downline directs for shortcuts.
  const fullIds = (fullScope.userIds || [])
    .map(Number)
    .filter((id) => Number.isFinite(id) && id > 0);

  return {
    eligibleIds: fullIds,
    directIds: [...directSet],
    memberMeta: fullScope.memberMeta,
  };
}

async function assertMembersInEligiblePool(viewerId, role, memberIds) {
  const { eligibleIds } = await resolveEligiblePool(viewerId, role);
  const allowed = new Set(eligibleIds);
  const invalid = memberIds.filter((id) => !allowed.has(id));
  if (invalid.length > 0) {
    throw new ValidationError(
      403,
      'One or more selected members are outside your Activity Report team scope',
    );
  }
}

async function assertLabelAccess(viewerId, labelId) {
  const label = await labelsRepo.findLabelById(labelId);
  if (!label) {
    throw new ValidationError(404, 'Label not found');
  }
  const partnerKey = await resolveViewerLabelPartnerKey(viewerId);
  if (label.partnerKey !== partnerKey) {
    throw new ValidationError(403, 'You cannot access this label');
  }
  return { label, partnerKey };
}

/**
 * Resolve label member IDs when the viewer is allowed to use the label.
 * Returns null when labelId is absent.
 *
 * @param {{ viewerUserId: number, labelId?: number|null }} args
 * @returns {Promise<number[]|null>}
 */
export async function resolveActivityReportLabelMemberIdsForViewer({
  viewerUserId,
  labelId = null,
}) {
  if (labelId == null) return null;
  if (!isEnabled('ff.activity-report-labels')) {
    throw new ValidationError(400, 'Activity Report Labels are disabled');
  }

  const viewerId = Number(viewerUserId);
  const { label } = await assertLabelAccess(viewerId, labelId);
  void label;
  return labelsRepo.fetchLabelMemberIds(labelId);
}

/**
 * Apply label ∩ scope. No-op when labelMemberIds is null.
 */
export function applyActivityReportLabelFilter(scopeUserIds, labelMemberIds) {
  return intersectActivityReportUserIdsWithLabel(scopeUserIds, labelMemberIds);
}

export async function listActivityReportLabels({ userId }) {
  assertLabelsFeatureEnabled();
  const { viewerId } = await assertCanManageLabels(userId);
  const partnerKey = await resolveViewerLabelPartnerKey(viewerId);
  const labels = await labelsRepo.listLabelsByPartnerKey(partnerKey);
  return {
    httpStatus: 200,
    body: {
      success: true,
      partnerKey,
      labels,
    },
  };
}

export async function listEligibleActivityReportLabelMembers({ userId }) {
  assertLabelsFeatureEnabled();
  const { viewerId, role } = await assertCanManageLabels(userId);
  const partnerKey = await resolveViewerLabelPartnerKey(viewerId);
  const { eligibleIds, directIds, memberMeta } = await resolveEligiblePool(viewerId, role);
  const directSet = new Set(directIds.map(Number));
  const displayMap = await labelsRepo.fetchMemberDisplayByIds(eligibleIds);

  const members = eligibleIds
    .map((id) => {
      const meta = lookupActivityReportMemberMeta(id, memberMeta);
      const display = displayMap.get(id);
      return {
        userId: id,
        memberName: display?.memberName || `User ${id}`,
        level: meta.level,
        memberType: meta.memberType,
        isDirect: directSet.has(id),
        isSelf: id === viewerId,
      };
    })
    .sort((a, b) => String(a.memberName).localeCompare(String(b.memberName)));

  return {
    httpStatus: 200,
    body: {
      success: true,
      partnerKey,
      members,
      shortcuts: {
        allIds: eligibleIds,
        directIds,
        fullIds: eligibleIds,
      },
    },
  };
}

export async function createActivityReportLabel({ userId, name, memberIds }) {
  assertLabelsFeatureEnabled();
  const { viewerId, role } = await assertCanManageLabels(userId);
  await assertMembersInEligiblePool(viewerId, role, memberIds);
  const partnerKey = await resolveViewerLabelPartnerKey(viewerId);

  try {
    const created = await labelsRepo.createLabel({
      partnerKey,
      name,
      createdBy: viewerId,
      memberIds,
    });
    return {
      httpStatus: 201,
      body: {
        success: true,
        label: created,
      },
    };
  } catch (error) {
    if (/duplicate|uq_activity_report_labels_partner_name|ER_DUP_ENTRY/i.test(String(error?.message || error?.code || ''))) {
      throw new ValidationError(409, 'A label with this name already exists');
    }
    throw error;
  }
}

export async function getActivityReportLabel({ userId, labelId }) {
  assertLabelsFeatureEnabled();
  const { viewerId } = await assertCanManageLabels(userId);
  const { label } = await assertLabelAccess(viewerId, labelId);
  const memberIds = await labelsRepo.fetchLabelMemberIds(labelId);
  const displayMap = await labelsRepo.fetchMemberDisplayByIds(memberIds);

  return {
    httpStatus: 200,
    body: {
      success: true,
      label: {
        id: label.id,
        name: label.name,
        memberCount: memberIds.length,
        memberIds,
        members: memberIds.map((id) => ({
          userId: id,
          memberName: displayMap.get(id)?.memberName || `User ${id}`,
        })),
        createdBy: label.createdBy,
        updatedBy: label.updatedBy,
      },
    },
  };
}

export async function updateActivityReportLabel({ userId, labelId, name, memberIds }) {
  assertLabelsFeatureEnabled();
  const { viewerId, role } = await assertCanManageLabels(userId);
  await assertLabelAccess(viewerId, labelId);

  if (Array.isArray(memberIds)) {
    await assertMembersInEligiblePool(viewerId, role, memberIds);
  }

  try {
    await labelsRepo.updateLabel(labelId, {
      name,
      updatedBy: viewerId,
      memberIds: Array.isArray(memberIds) ? memberIds : null,
    });
  } catch (error) {
    if (/duplicate|uq_activity_report_labels_partner_name|ER_DUP_ENTRY/i.test(String(error?.message || error?.code || ''))) {
      throw new ValidationError(409, 'A label with this name already exists');
    }
    throw error;
  }

  const memberIdsFinal = Array.isArray(memberIds)
    ? memberIds
    : await labelsRepo.fetchLabelMemberIds(labelId);

  return {
    httpStatus: 200,
    body: {
      success: true,
      label: {
        id: labelId,
        name: name || (await labelsRepo.findLabelById(labelId))?.name,
        memberCount: memberIdsFinal.length,
      },
    },
  };
}

export async function deleteActivityReportLabel({ userId, labelId }) {
  assertLabelsFeatureEnabled();
  const { viewerId } = await assertCanManageLabels(userId);
  await assertLabelAccess(viewerId, labelId);
  await labelsRepo.deleteLabel(labelId);
  return {
    httpStatus: 200,
    body: {
      success: true,
      deletedLabelId: labelId,
    },
  };
}
