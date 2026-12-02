/**
 * Community Position — catalog plus coach OTP (ADR-0016).
 * The member picks a role. Their coach (CoachId) receives a 24h code.
 * The position is saved only after the member enters that code.
 */
import bcrypt from 'bcryptjs';
import logger from '../../shared/lib/logger.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { clearUserProfileCache } from './profileCache.js';
import * as userRepo from './user.repository.js';
import * as repo from './communityPosition.repository.js';
import { requestApproval, recordLegacyApprovalDecision } from '../approvals/approval.service.js';
import { throwApprovalDispatchError } from '../approvals/domain/approvalDispatchError.rules.js';
import { APPROVAL_TYPE_COMMUNITY_POSITION } from '../approvals/workflows/userApprovals.workflow.js';
import { buildCommunityPositionOtpEmail } from './domain/communityPositionOtpEmail.rules.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { resolveLeadSeatForUser } from '../../utils/coachTeamSeats.js';
import {
  COMMUNITY_POSITION_OTP_BCRYPT_COST,
  COMMUNITY_POSITION_OTP_FLAG,
  COMMUNITY_POSITION_OTP_HOURS,
  COMMUNITY_POSITION_OTP_MAX_ATTEMPTS,
  LEGACY_COMMUNITY_POSITIONS,
  canonicalizePositionCode,

  POSITION_ALREADY_HELD,
  POSITION_STATUS_PENDING,
  canAttemptCommunityPositionOtp,
  classifyCommunityPositionRequest,
  communityPositionOtpExpiresAt,
  hasVerifiedCommunityIdValue,
  isCommunityPositionOtpExpired,
  isGuestPositionCode,
  normalizePositionCode,
  toPublicCommunityPosition,
  toPublicCommunityPositionRequest,
} from './domain/communityPosition.rules.js';

const IDENTITY_COLS = '"UserId", "UserName", "Email", "CoachId", "CommunityId", "TeamId"';

function featureDisabled() {
  throw new ValidationError(404, 'Community Position approval is not available.');
}

function clearProfileCache({ email, userId }) {
  clearUserProfileCache({ email, userId });
}

function legacyPublicPositions() {
  return LEGACY_COMMUNITY_POSITIONS.map((row) => ({ ...row, active: true }));
}

async function loadUser({ email, userId }) {
  if (userId) {
    const row = await userRepo.findByUserId(userId, IDENTITY_COLS);
    if (row) return row;
  }
  if (email) return userRepo.findByEmail(email, IDENTITY_COLS);
  return null;
}

async function resolveCoachApprover(user) {
  const coachId = Number(user?.CoachId);
  if (!Number.isFinite(coachId) || coachId <= 0) {
    throw new ValidationError(
      400,
      'Link a coach before choosing a community position. Ask your wellness centre to connect you.',
    );
  }
  const coach = await userRepo.findByUserId(coachId, '"UserId", "UserName", "Email"');
  if (!coach) throw new ValidationError(404, 'Your coach could not be found.');
  const coachEmail = String(coach.Email || '').trim();
  if (!coachEmail.includes('@')) {
    throw new ValidationError(
      400,
      'Your coach has no email on file, so we cannot send the approval code.',
    );
  }
  const name = String(coach.UserName || '').replace(/[\r\n]/g, ' ').trim() || 'your coach';
  return { userId: coach.UserId, email: coachEmail, name };
}

async function loadActiveCatalog() {
  try {
    const rows = await repo.listPositions({ activeOnly: true });
    return {
      source: 'catalog',
      positions: rows.map(toPublicCommunityPosition).filter(Boolean),
    };
  } catch (err) {
    if (repo.isPositionsTableMissing(err)) {
      return { source: 'legacy', positions: legacyPublicPositions() };
    }
    throw err;
  }
}

async function loadConfirmedCode(userId) {
  const prefs = await userRepo.getEventProfilePreferences(userId);
  return normalizePositionCode(prefs?.eventLevel) || 'GUEST';
}

/**
 * Active codes for event registration. Empty when the catalog table is missing
 * so callers keep the legacy allow-list.
 * @returns {Promise<string[]>}
 */
export async function listActivePositionCodes() {
  const catalog = await loadActiveCatalog();
  if (catalog.source !== 'catalog') return [];
  return catalog.positions.filter((row) => row.active).map((row) => row.code);
}

export async function listCommunityPositions({ includeGuest = false } = {}) {
  const catalog = await loadActiveCatalog();
  return {
    httpStatus: 200,
    body: {
      success: true,
      positions: catalog.positions.filter(
        (row) => row.active !== false && (includeGuest || !isGuestPositionCode(row.code)),
      ),
      source: catalog.source,
    },
  };
}

/**
 * @param {unknown} code
 * @returns {Promise<object|null>}
 */
export async function describeCommunityPosition(code) {
  const normalized = normalizePositionCode(code);
  if (!normalized) return null;
  const canonical = canonicalizePositionCode(normalized);
  try {
    const row = await repo.findPositionByCode(canonical)
      || (canonical !== normalized ? await repo.findPositionByCode(normalized) : null);
    if (row) return toPublicCommunityPosition(row);
  } catch (err) {
    if (!repo.isPositionsTableMissing(err)) throw err;
  }
  const legacy = LEGACY_COMMUNITY_POSITIONS.find(
    (row) => row.code === canonical || row.code === normalized,
  );
  if (legacy) return { ...legacy, active: true };
  return {
    code: normalized,
    label: normalized,
    featureKey: null,
    usageNote: '',
    sortOrder: 0,
    active: true,
  };
}

export async function getPublicPendingCommunityPositionRequest(userId) {
  if (!isEnabled(COMMUNITY_POSITION_OTP_FLAG)) return null;
  try {
    const pending = await repo.findPendingByRequesterId(userId);
    if (!pending) return null;
    if (isCommunityPositionOtpExpired(pending.OtpExpiresAt)) {
      await repo.markExpired(pending.Id);
      return null;
    }
    const approver = await userRepo.findByUserId(
      pending.ApproverId,
      '"UserId", "UserName", "Email"',
    );
    const described = await describeCommunityPosition(pending.PositionCode);
    return toPublicCommunityPositionRequest(pending, {
      approverName: approver?.UserName || null,
      approverEmail: approver?.Email || null,
      label: described?.label || pending.PositionCode,
      featureKey: described?.featureKey || null,
    });
  } catch (err) {
    if (repo.isPositionRequestsTableMissing(err)) {
      logger.warn('[community-position] requests table missing — run create_community_positions.sql');
      return null;
    }
    throw err;
  }
}

function setupRequired() {
  throw new ValidationError(
    503,
    'Community positions are not ready yet. Run create_community_positions.sql, then try again.',
  );
}

/**
 * @param {{ email?: string|null, userId?: number|null, positionCode: string }} input
 */
export async function requestCommunityPositionApproval({
  email = null,
  userId = null,
  positionCode,
}) {
  if (!isEnabled(COMMUNITY_POSITION_OTP_FLAG)) featureDisabled();

  const user = await loadUser({ email, userId });
  if (!user) throw new ValidationError(404, 'User not found');

  const catalog = await loadActiveCatalog();
  const confirmed = await loadConfirmedCode(user.UserId);
  const leadSeat = await resolveLeadSeatForUser(
    getMysqlClient(),
    user.UserId,
    user.CommunityId || user.TeamId || null,
  );
  const hasVerifiedCommunityId = hasVerifiedCommunityIdValue({
    teamSeat: leadSeat?.seat,
    communityId: user.CommunityId,
    teamId: user.TeamId,
  });
  const classified = classifyCommunityPositionRequest({
    requestedCode: positionCode,
    confirmedCode: confirmed,
    activeCodes: catalog.positions.map((row) => row.code),
    hasVerifiedCommunityId,
  });

  if (!classified.ok && classified.status === POSITION_ALREADY_HELD) {
    try { await repo.cancelPendingByRequesterId(user.UserId); } catch { /* non-fatal */ }
    clearProfileCache({ email: user.Email || email, userId: user.UserId });
    const held = catalog.positions.find((row) => row.code === classified.code)
      || await describeCommunityPosition(classified.code);
    return {
      httpStatus: 200,
      body: {
        success: true,
        alreadyHeld: true,
        message: classified.message,
        positionCode: classified.code,
        communityPosition: held,
      },
    };
  }
  if (!classified.ok) throw new ValidationError(400, classified.message);

  const coach = await resolveCoachApprover(user);
  const position = catalog.positions.find((row) => row.code === classified.code);
  const requestedAt = nowUtc();
  const otpExpiresAt = communityPositionOtpExpiresAt(new Date(requestedAt)).toISOString();

  let persisted = null;
  try {
    await repo.cancelPendingByRequesterId(user.UserId);
    persisted = await repo.insertRequest({
      RequesterId: user.UserId,
      ApproverId: coach.userId,
      PositionCode: classified.code,
      OtpHash: 'central_email_approval',
      OtpExpiresAt: otpExpiresAt,
      OtpSentAt: requestedAt,
      OtpAttempts: 0,
      Status: POSITION_STATUS_PENDING,
      RequestedAt: requestedAt,
    });
  } catch (err) {
    logger.warn('[community-position] request persist failed', {
      message: err?.message || String(err),
      code: err?.code || null,
    });
    if (repo.isPositionRequestsTableMissing(err) || repo.isPositionsTableMissing(err)) {
      setupRequired();
    }
    throw err;
  }

  const memberName = String(user.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const positionLabel = position?.label || classified.code;

  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_COMMUNITY_POSITION,
      entityId: persisted?.Id != null ? String(persisted.Id) : classified.code,
      requesterUserId: user.UserId,
      requesterName: user.UserName,
      requesterEmail: user.Email,
      approverUserId: coach.userId,
      approverEmail: coach.email,
      approverName: coach.name,
      expiresInMs: COMMUNITY_POSITION_OTP_HOURS * 60 * 60 * 1000,
      requestDetails: {
        memberName,
        positionCode: classified.code,
        positionLabel,
      },
      metadata: {
        legacyRequestId: persisted?.Id ?? null,
        positionCode: classified.code,
      },
      emailContent: {
        subject: `${memberName} - community position approval`,
        title: 'Community Position Approval',
        approverName: coach.name,
        memberName,
        summaryLines: [
          `${memberName} requested the community position: ${positionLabel}.`,
        ],
        detailsRows: [
          { label: 'Member', value: memberName },
          ...(user.EventLevel
            ? [{ label: 'Current position', value: String(user.EventLevel) }]
            : []),
          { label: 'New position', value: positionLabel },
        ],
        expiresText: `Click Approve to confirm this position or Reject to decline. This request expires in ${COMMUNITY_POSITION_OTP_HOURS} hours.`,
        referenceId: persisted?.Id ?? null,
      },
    });
  } catch (error) {
    logger.warn('[community-position] coach approval email failed', {
      userId: user.UserId,
      coachUserId: coach.userId,
      message: String(error?.message || error || ''),
    });
    await repo.cancelPendingByRequesterId(user.UserId).catch(() => { });
    throwApprovalDispatchError(error, {
      fallbackMessage: 'Could not email the approval request to your coach. Please try again.',
    });
  }

  logger.info('[community-position] coach approval email sent', {
    userId: user.UserId,
    coachUserId: coach.userId,
    positionCode: classified.code,
  });

  const pending = persisted || (await repo.findPendingByRequesterId(user.UserId));
  return {
    httpStatus: 200,
    body: {
      success: true,
      message: `We sent an approval request to your coach (${coach.name}). Once they tap Approve in their email, your position will update.`,
      approvalMode: 'email_action',
      communityPositionRequest: toPublicCommunityPositionRequest(pending || {
        PositionCode: classified.code,
        Status: POSITION_STATUS_PENDING,
        OtpExpiresAt: otpExpiresAt,
      }, {
        approverName: coach.name,
        approverEmail: coach.email,
        label: positionLabel,
        featureKey: position?.featureKey || null,
      }),
    },
  };
}

export async function applyApprovedCommunityPosition({
  requesterId,
  requestRowId = null,
  email = null,
} = {}) {
  const user = await loadUser({ email, userId: requesterId });
  if (!user) throw new ValidationError(404, 'User not found');

  const pending = await repo.findPendingByRequesterId(user.UserId);
  if (!pending || (requestRowId != null && Number(pending.Id) !== Number(requestRowId))) {
    throw new ValidationError(404, 'No active community position request found.');
  }

  const code = normalizePositionCode(pending.PositionCode);
  const saved = await userRepo.setEventProfilePreferences(user.UserId, { eventLevel: code });
  if (!saved) {
    throw new ValidationError(500, 'Community position could not be saved.');
  }
  await repo.markApproved(pending.Id);
  clearProfileCache({ email: user.Email || email, userId: user.UserId });

  const communityPosition = await describeCommunityPosition(code);
  logger.info('[community-position] position saved after coach approval', {
    userId: user.UserId,
    positionCode: code,
  });

  return {
    positionCode: code,
    communityPosition,
    memberName: user.UserName || 'Member',
    detail: `Community position updated to ${communityPosition?.label || code}.`,
  };
}

export async function rejectPendingCommunityPosition({ requesterId, requestRowId = null } = {}) {
  const user = await loadUser({ userId: requesterId }).catch(() => null);
  const pending = user ? await repo.findPendingByRequesterId(user.UserId).catch(() => null) : null;
  const targetId = requestRowId ?? pending?.Id;
  if (targetId != null) {
    await repo.markRejected(targetId);
  }
  return {
    memberName: user?.UserName || 'Member',
    detail: 'Community position request was rejected by coach.',
  };
}

/**
 * @param {{ email?: string|null, userId?: number|null, otp: string }} input
 */
export async function verifyCommunityPositionOtp({ email = null, userId = null, otp }) {
  if (!isEnabled(COMMUNITY_POSITION_OTP_FLAG)) featureDisabled();

  const user = await loadUser({ email, userId });
  if (!user) throw new ValidationError(404, 'User not found');

  let pending;
  try {
    pending = await repo.findPendingByRequesterId(user.UserId);
  } catch (err) {
    if (repo.isPositionRequestsTableMissing(err)) setupRequired();
    throw err;
  }
  if (!pending) {
    throw new ValidationError(400, 'No active approval code found. Ask your coach to check email, or send a new code.');
  }
  if (isCommunityPositionOtpExpired(pending.OtpExpiresAt)) {
    await repo.markExpired(pending.Id);
    throw new ValidationError(400, 'Approval code expired. Send a new one to your coach.');
  }
  if (!canAttemptCommunityPositionOtp(pending.OtpAttempts, COMMUNITY_POSITION_OTP_MAX_ATTEMPTS)) {
    throw new ValidationError(400, 'Too many tries. Send a new code to your coach.');
  }

  const matches = await bcrypt.compare(String(otp || '').trim(), pending.OtpHash);
  if (!matches) {
    const next = Number(pending.OtpAttempts || 0) + 1;
    await repo.incrementOtpAttempts(pending.Id, next);
    throw new ValidationError(400, 'Invalid approval code');
  }

  const applied = await applyApprovedCommunityPosition({
    requesterId: user.UserId,
    requestRowId: pending.Id,
    email: email || user.Email || null,
  });

  try {
    await recordLegacyApprovalDecision({
      approvalType: APPROVAL_TYPE_COMMUNITY_POSITION,
      entityId: String(pending.Id),
      requesterUserId: user.UserId,
      status: 'approved',
      action: 'legacy_otp_verified',
      reason: 'Verified via OTP compatibility endpoint',
    });
  } catch {
    /* non-fatal */
  }

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: 'Community position confirmed.',
      positionCode: applied.positionCode,
      eventLevel: applied.positionCode,
      communityPosition: applied.communityPosition,
    },
  };
}
