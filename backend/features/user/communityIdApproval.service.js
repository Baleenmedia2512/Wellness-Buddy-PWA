/**
 * Profile Community ID create / co-sponsor — 24h sponsor OTP (ADR-0013).
 */
import bcrypt from 'bcryptjs';
import logger from '../../shared/lib/logger.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { clearUserProfileCache } from './profileCache.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { assignLeadSeat, releaseLeadSeat, releaseOtherLeadSeats, resolveLeadSeatForUser } from '../../utils/coachTeamSeats.js';
import * as userRepo from './user.repository.js';
import * as requestRepo from './communityIdApproval.repository.js';
import { requestApproval, recordLegacyApprovalDecision } from '../approvals/approval.service.js';
import { throwApprovalDispatchError } from '../approvals/domain/approvalDispatchError.rules.js';
import { APPROVAL_TYPE_COMMUNITY_ID } from '../approvals/workflows/userApprovals.workflow.js';
import { normalizeTeamCodeFromCommunityId } from './domain/communityIdTeamCodeSync.rules.js';
import {
  CLAIM_ALREADY_OWNED,
  CLAIM_FULL,
  COMMUNITY_ID_OTP_BCRYPT_COST,
  COMMUNITY_ID_OTP_FLAG,
  COMMUNITY_ID_OTP_HOURS,
  COMMUNITY_ID_OTP_MAX_ATTEMPTS,
  REQUEST_KIND_CO_SPONSOR,
  REQUEST_STATUS_PENDING,
  buildCommunityIdOccupancy,
  canAttemptCommunityIdOtp,
  classifyCommunityIdRequest,
  communityIdOtpExpiresAt,
  formatCommunityIdPairLabel,
  isCommunityIdOtpExpired,
  isRecentCommunityIdApproval,
  occupancyWithoutUser,
  resolveCoachTeamIdFromApprover,
  resolveConfirmedCommunityId,
  toPublicCommunityIdRequest,
  userAlreadyOwnsCommunityId,
} from './domain/communityIdApproval.rules.js';
import {
  buildCoSponsorCommunityIdOtpEmail,
  buildCreateCommunityIdOtpEmail,
} from './domain/communityIdOtpEmail.rules.js';

function featureDisabled() {
  throw new ValidationError(404, 'Community ID approval is not available.');
}

function clearProfileCache({ email, userId }) {
  clearUserProfileCache({ email, userId });
}

async function replayRecentCommunityIdApproval(requester, otp) {
  let recent = null;
  try {
    recent = await requestRepo.findLatestApprovedByRequesterId(requester.UserId);
  } catch {
    return null;
  }
  if (!recent?.OtpHash || !isRecentCommunityIdApproval(recent.ProcessedAt)) return null;
  const matches = await bcrypt.compare(String(otp || ''), recent.OtpHash);
  if (!matches) return null;

  const confirmedCode = normalizeTeamCodeFromCommunityId(recent.CommunityId) || recent.CommunityId;
  const resolvedSeat = recent.RequestKind === REQUEST_KIND_CO_SPONSOR ? 'co-sponsor' : 'sponsor';
  clearProfileCache({ email: requester.Email, userId: requester.UserId });
  return {
    httpStatus: 200,
    body: {
      success: true,
      message: resolvedSeat === 'co-sponsor'
        ? 'You are now Co-Sponsor of this Community ID.'
        : 'Community ID confirmed. You are the Sponsor.',
      communityId: confirmedCode,
      teamId: confirmedCode,
      teamSeat: resolvedSeat,
    },
  };
}

async function loadRequester({ email, userId }) {
  if (userId) {
    const row = await requestRepo.findUserIdentity(userId);
    if (row) return row;
  }
  if (email) {
    return userRepo.findByEmail(
      email,
      '"UserId", "UserName", "Email", "CoachId", "TeamId", "CoachTeamId", "CommunityId", "Role", "Status"',
    );
  }
  return null;
}

async function loadOccupancy(code, requesterId) {
  const [activeTeam, teamIdOwnerIds, pendingCreate] = await Promise.all([
    requestRepo.findActiveCoachTeam(code),
    requestRepo.findTeamIdOwners(code, requesterId),
    requestRepo.findPendingCreateByCommunityId(code, requesterId),
  ]);
  return buildCommunityIdOccupancy({
    activeTeam,
    teamIdOwnerIds,
    pendingCreateRequesterId: pendingCreate?.RequesterId ?? null,
  });
}

async function resolveMainSponsorName(mainSponsorId) {
  if (!mainSponsorId) return null;
  const row = await requestRepo.findUserIdentity(mainSponsorId);
  return row?.UserName ? String(row.UserName).trim() : null;
}

/**
 * Additive GET profile field. Never throws for a missing table.
 * @param {number|string} userId
 */
export async function getPublicPendingCommunityIdRequest(userId) {
  if (!isEnabled(COMMUNITY_ID_OTP_FLAG)) return null;
  try {
    const pending = await requestRepo.findPendingByRequesterId(userId);
    if (!pending) return null;
    if (isCommunityIdOtpExpired(pending.OtpExpiresAt)) {
      await requestRepo.markExpired(pending.Id);
      return null;
    }
    const approver = await requestRepo.findUserIdentity(pending.ApproverId);
    const approverEmail = String(approver?.Email || '').trim();
    return toPublicCommunityIdRequest(pending, {
      approverName: approver?.UserName || null,
      approverEmail: approverEmail.includes('@') ? approverEmail : null,
    });
  } catch (err) {
    if (requestRepo.isCommunityIdRequestsTableMissing(err)) {
      logger.warn('[community-id] requests table missing — run create_community_id_requests_table.sql');
      return null;
    }
    throw err;
  }
}

/**
 * Sponsor / Co-Sponsor first-name pair for Profile under Community ID.
 * Additive — null when the user has no lead seat on an active team.
 *
 * @param {string|null|undefined} teamId
 * @returns {Promise<{
 *   sponsorName: string|null,
 *   coSponsorName: string|null,
 *   label: string,
 * }|null>}
 */
export async function getCommunityIdLeadPair(teamId) {
  const code = normalizeTeamCodeFromCommunityId(teamId);
  if (!code) return null;
  try {
    const team = await requestRepo.findActiveCoachTeam(code);
    if (!team?.CoachId && !team?.CoCoachId) return null;
    const [sponsor, coSponsor] = await Promise.all([
      team.CoachId ? requestRepo.findUserIdentity(team.CoachId) : Promise.resolve(null),
      team.CoCoachId ? requestRepo.findUserIdentity(team.CoCoachId) : Promise.resolve(null),
    ]);
    const sponsorName = sponsor?.UserName ? String(sponsor.UserName).trim() : null;
    const coSponsorName = coSponsor?.UserName ? String(coSponsor.UserName).trim() : null;
    const label = formatCommunityIdPairLabel({ sponsorName, coSponsorName });
    if (!label) return null;
    return { sponsorName, coSponsorName, label };
  } catch (err) {
    logger.warn('[community-id] lead pair lookup failed', {
      teamId: code,
      message: err?.message,
    });
    return null;
  }
}

async function buildAlreadyOwnedResponse({
  db,
  requester,
  code,
  leadSeat,
  occupancy,
}) {
  // Always echo the code they actually hold — never the different code they typed
  // (that incorrectly skipped OTP on Profile Change).
  const ownedCode = normalizeTeamCodeFromCommunityId(leadSeat?.teamId)
    || normalizeTeamCodeFromCommunityId(requester.CommunityId)
    || normalizeTeamCodeFromCommunityId(code);

  let seat = leadSeat?.seat || null;
  if (!seat && ownedCode === normalizeTeamCodeFromCommunityId(code)) {
    const heal = await assignLeadSeat(db, ownedCode, Number(requester.UserId));
    if (heal.ok) {
      seat = heal.seat === 'already'
        ? (Number(occupancy?.sponsorUserId) === Number(requester.UserId)
          ? 'sponsor'
          : 'co-sponsor')
        : heal.seat;
    }
  }
  if (!seat && Number(occupancy?.sponsorUserId) === Number(requester.UserId)) {
    seat = 'sponsor';
  } else if (!seat && Number(occupancy?.coSponsorUserId) === Number(requester.UserId)) {
    seat = 'co-sponsor';
  }
  if (!seat) seat = 'sponsor';

  try {
    await requestRepo.cancelPendingByRequesterId(requester.UserId);
  } catch {
    /* non-fatal — still return already-owned */
  }

  let communityIdPair = null;
  try {
    communityIdPair = await getCommunityIdLeadPair(ownedCode);
  } catch {
    communityIdPair = null;
  }

  clearProfileCache({ email: requester.Email, userId: requester.UserId });

  return {
    httpStatus: 200,
    body: {
      success: true,
      alreadyOwned: true,
      communityId: ownedCode,
      teamId: ownedCode,
      teamSeat: seat,
      communityIdPair,
      message: 'This Community ID is already yours.',
    },
  };
}

export async function requestCommunityIdApproval({ email = null, userId = null, communityId }) {
  if (!isEnabled(COMMUNITY_ID_OTP_FLAG)) featureDisabled();

  const requester = await loadRequester({ email, userId });
  if (!requester) {
    throw new ValidationError(404, 'User not found');
  }

  const db = getMysqlClient();
  const profileTeamHint = normalizeTeamCodeFromCommunityId(requester.CommunityId)
    || normalizeTeamCodeFromCommunityId(requester.TeamId);
  const leadSeat = await resolveLeadSeatForUser(
    db,
    requester.UserId,
    profileTeamHint,
  );
  const confirmedCode = resolveConfirmedCommunityId({
    teamId: requester.TeamId,
    communityId: requester.CommunityId,
    teamSeat: leadSeat.seat,
  });

  const code = normalizeTeamCodeFromCommunityId(communityId);
  if (!code) {
    throw new ValidationError(400, 'Community ID is required');
  }

  let occupancy;
  try {
    occupancy = await loadOccupancy(code, requester.UserId);
  } catch (err) {
    if (requestRepo.isCommunityIdRequestsTableMissing(err)) {
      throw new ValidationError(503, 'Community ID approval is not configured yet. Run the database migration.');
    }
    throw err;
  }

  // Already confirmed on this exact code — never start a new OTP flow.
  const storedCommunityId = normalizeTeamCodeFromCommunityId(requester.CommunityId);
  const ownsRequested = userAlreadyOwnsCommunityId({
    code,
    storedCommunityId,
    confirmedCode,
  });
  if (ownsRequested) {
    return buildAlreadyOwnedResponse({
      db,
      requester,
      code,
      leadSeat,
      occupancy,
    });
  }

  let classified = classifyCommunityIdRequest({
    requestedCode: code,
    requesterId: requester.UserId,
    requesterCoachId: requester.CoachId,
    requesterConfirmedCode: confirmedCode,
    occupancy,
  });

  // Stale seat / pending row on the *new* code must not skip OTP when the user
  // is changing away from a different confirmed Community ID.
  if (!classified.ok && classified.status === CLAIM_ALREADY_OWNED) {
    classified = classifyCommunityIdRequest({
      requestedCode: code,
      requesterId: requester.UserId,
      requesterCoachId: requester.CoachId,
      requesterConfirmedCode: confirmedCode,
      occupancy: occupancyWithoutUser(occupancy, requester.UserId),
    });
  }

  if (!classified.ok) {
    if (classified.status === CLAIM_ALREADY_OWNED) {
      return buildAlreadyOwnedResponse({
        db,
        requester,
        code: classified.code,
        leadSeat,
        occupancy,
      });
    }
    throw new ValidationError(
      classified.status === CLAIM_FULL ? 409 : 400,
      classified.message,
    );
  }

  const approver = await requestRepo.findUserIdentity(requester.CoachId);
  if (!approver) {
    throw new ValidationError(404, 'Your sponsor could not be found.');
  }
  if (!approver.Email || !String(approver.Email).includes('@')) {
    throw new ValidationError(
      502,
      'Your sponsor has no email on file, so we cannot send the approval code.',
    );
  }

  const mainSponsorName = classified.kind === REQUEST_KIND_CO_SPONSOR
    ? (await resolveMainSponsorName(classified.mainSponsorId))
    : null;

  const requestedAt = nowUtc();
  const otpExpiresAt = communityIdOtpExpiresAt(new Date(requestedAt)).toISOString();

  await requestRepo.cancelPendingByRequesterId(requester.UserId);

  const inserted = await requestRepo.insertRequest({
    RequesterId: requester.UserId,
    ApproverId: approver.UserId,
    CommunityId: classified.code,
    RequestKind: classified.kind,
    MainSponsorId: classified.mainSponsorId,
    MainSponsorName: mainSponsorName,
    OtpHash: 'central_email_approval',
    OtpExpiresAt: otpExpiresAt,
    OtpSentAt: requestedAt,
    OtpAttempts: 0,
    Status: REQUEST_STATUS_PENDING,
    RequestedAt: requestedAt,
  });

  const memberName = String(requester.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const isCoSponsor = classified.kind === REQUEST_KIND_CO_SPONSOR;

  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_COMMUNITY_ID,
      entityId: inserted?.Id != null ? String(inserted.Id) : classified.code,
      requesterUserId: requester.UserId,
      requesterName: requester.UserName,
      requesterEmail: requester.Email,
      approverUserId: approver.UserId,
      approverEmail: approver.Email,
      approverName: approver.UserName || 'Sponsor',
      expiresInMs: COMMUNITY_ID_OTP_HOURS * 60 * 60 * 1000,
      requestDetails: {
        memberName,
        communityId: classified.code,
        requestKind: classified.kind,
        mainSponsorName,
      },
      metadata: {
        legacyRequestId: inserted?.Id ?? null,
        communityId: classified.code,
        requestKind: classified.kind,
      },
      emailContent: {
        subject: isCoSponsor
          ? `${memberName} - Community ID Co-Sponsor approval (${classified.code})`
          : `${memberName} - create Community ID ${classified.code}`,
        title: isCoSponsor ? 'Community ID Co-Sponsor Approval' : 'Create Community ID Approval',
        approverName: approver.UserName || 'Sponsor',
        memberName,
        summaryLines: [
          isCoSponsor
            ? `${memberName} requested to become Co-Sponsor with ${mainSponsorName || 'the main sponsor'} on Community ID ${classified.code}.`
            : `${memberName} requested to create Community ID ${classified.code}.`,
        ],
        detailsRows: [
          { label: 'Member', value: memberName },
          ...(requester.PhoneNumber ? [{ label: 'Phone', value: String(requester.PhoneNumber) }] : []),
          ...(confirmedCode && confirmedCode !== classified.code
            ? [{ label: 'Current Community ID', value: String(confirmedCode) }]
            : []),
          { label: confirmedCode && confirmedCode !== classified.code ? 'New Community ID' : 'Community ID', value: classified.code },
          { label: 'Role', value: isCoSponsor ? 'Co-Sponsor' : 'Sponsor' },
        ],
        expiresText: `Click Approve to confirm or Reject to decline. This request expires in ${COMMUNITY_ID_OTP_HOURS} hours.`,
        referenceId: inserted?.Id ?? null,
      },
    });
  } catch (err) {
    logger.warn('[community-id] sponsor approval email failed', {
      requesterId: requester.UserId,
      message: err?.message,
    });
    await requestRepo.cancelPendingByRequesterId(requester.UserId).catch(() => {});
    throwApprovalDispatchError(err, {
      fallbackMessage: 'Could not email the approval request to your sponsor. Please try again.',
      selfApproverMessage: 'You cannot approve your own Community ID request. Choose a different sponsor.',
    });
  }

  logger.info('[community-id] approval email sent', {
    requesterId: requester.UserId,
    kind: classified.kind,
    communityId: classified.code,
  });

  clearProfileCache({ email: requester.Email, userId: requester.UserId });

  const publicRequest = toPublicCommunityIdRequest(inserted, {
    approverName: approver.UserName || null,
    approverEmail: String(approver.Email || '').trim(),
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: isCoSponsor
        ? 'Approval request emailed to your sponsor. They can Approve or Reject directly from their inbox.'
        : 'Approval request emailed to your sponsor. Your Community ID will apply once they click Approve.',
      approvalMode: 'email_action',
      communityIdRequest: publicRequest,
      expiresIn: '24 hours',
    },
  };
}

export async function applyApprovedCommunityId({
  requesterId,
  requestRowId = null,
  email = null,
} = {}) {
  const requester = await loadRequester({ email, userId: requesterId });
  if (!requester) throw new ValidationError(404, 'User not found');

  const pending = await requestRepo.findPendingByRequesterId(requester.UserId);
  if (!pending || (requestRowId != null && Number(pending.Id) !== Number(requestRowId))) {
    throw new ValidationError(404, 'No active Community ID request found.');
  }

  const db = getMysqlClient();
  const nextCode = normalizeTeamCodeFromCommunityId(pending.CommunityId);
  const profileHint = normalizeTeamCodeFromCommunityId(requester.CommunityId)
    || normalizeTeamCodeFromCommunityId(requester.TeamId);
  const previousSeat = await resolveLeadSeatForUser(db, requester.UserId, profileHint);
  const previousCode = normalizeTeamCodeFromCommunityId(previousSeat.teamId);

  if (nextCode) {
    await releaseOtherLeadSeats(db, Number(requester.UserId), nextCode);
  } else if (previousSeat.seat && previousCode) {
    await releaseLeadSeat(db, Number(requester.UserId), previousCode);
  }

  const seatResult = await assignLeadSeat(
    db,
    nextCode || pending.CommunityId,
    Number(requester.UserId),
  );
  if (!seatResult.ok) {
    throw new ValidationError(409, seatResult.error || 'This Community ID is unavailable.');
  }

  const resolvedSeat = seatResult.seat === 'already'
    ? (pending.RequestKind === REQUEST_KIND_CO_SPONSOR ? 'co-sponsor' : 'sponsor')
    : seatResult.seat;

  const approver = await requestRepo.findUserIdentity(pending.ApproverId);
  const coachTeamId = resolveCoachTeamIdFromApprover({
    approverCommunityId: approver?.CommunityId,
    approverTeamId: approver?.TeamId,
    approverCoachTeamId: approver?.CoachTeamId,
    existingCoachTeamId: requester.CoachTeamId,
  });

  const confirmedCode = nextCode || pending.CommunityId;
  const teamUpdate = {
    CommunityId: confirmedCode,
    TeamId: confirmedCode,
  };
  if (coachTeamId) {
    teamUpdate.CoachTeamId = coachTeamId;
  }

  await userRepo.updateUserById(requester.UserId, teamUpdate);
  await requestRepo.markApproved(pending.Id);

  logger.info('[community-id] request approved', {
    requesterId: requester.UserId,
    communityId: confirmedCode,
    coachTeamId: coachTeamId || null,
    teamSeat: resolvedSeat,
  });

  clearProfileCache({ email: requester.Email, userId: requester.UserId });

  return {
    confirmedCode,
    resolvedSeat,
    memberName: requester.UserName || 'Member',
    detail: resolvedSeat === 'co-sponsor'
      ? `Confirmed as Co-Sponsor of ${confirmedCode}.`
      : `Confirmed as Sponsor of ${confirmedCode}.`,
  };
}

export async function rejectPendingCommunityId({ requesterId, requestRowId = null } = {}) {
  const requester = await loadRequester({ userId: requesterId }).catch(() => null);
  const pending = requester ? await requestRepo.findPendingByRequesterId(requester.UserId).catch(() => null) : null;
  const targetId = requestRowId ?? pending?.Id;
  if (targetId != null) {
    await requestRepo.markRejected(targetId);
  }
  return {
    memberName: requester?.UserName || 'Member',
    detail: 'Community ID request was rejected by sponsor.',
  };
}

export async function verifyCommunityIdOtp({ email = null, userId = null, otp }) {
  if (!isEnabled(COMMUNITY_ID_OTP_FLAG)) featureDisabled();

  const requester = await loadRequester({ email, userId });
  if (!requester) {
    throw new ValidationError(404, 'User not found');
  }

  let pending;
  try {
    pending = await requestRepo.findPendingByRequesterId(requester.UserId);
  } catch (err) {
    if (requestRepo.isCommunityIdRequestsTableMissing(err)) {
      throw new ValidationError(503, 'Community ID approval is not configured yet. Run the database migration.');
    }
    throw err;
  }

  if (!pending) {
    const replay = await replayRecentCommunityIdApproval(requester, otp);
    if (replay) return replay;
    throw new ValidationError(404, 'No pending Community ID request found.');
  }

  if (isCommunityIdOtpExpired(pending.OtpExpiresAt)) {
    await requestRepo.markExpired(pending.Id);
    throw new ValidationError(400, 'This code has expired (24 hours). Please send a new request.');
  }

  if (!canAttemptCommunityIdOtp(pending.OtpAttempts, COMMUNITY_ID_OTP_MAX_ATTEMPTS)) {
    await requestRepo.markExpired(pending.Id);
    throw new ValidationError(400, 'Maximum attempts exceeded. Please send a new request.');
  }

  const matches = await bcrypt.compare(String(otp), pending.OtpHash);
  if (!matches) {
    const next = Number(pending.OtpAttempts || 0) + 1;
    await requestRepo.incrementOtpAttempts(pending.Id, next);
    const left = COMMUNITY_ID_OTP_MAX_ATTEMPTS - next;
    throw new ValidationError(
      400,
      left > 0
        ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.`
        : 'Maximum attempts exceeded. Please send a new request.',
    );
  }

  const applied = await applyApprovedCommunityId({
    requesterId: requester.UserId,
    requestRowId: pending.Id,
    email: requester.Email || email,
  });

  try {
    await recordLegacyApprovalDecision({
      approvalType: APPROVAL_TYPE_COMMUNITY_ID,
      entityId: String(pending.Id),
      requesterUserId: requester.UserId,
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
      message: applied.resolvedSeat === 'co-sponsor'
        ? 'You are now Co-Sponsor of this Community ID.'
        : 'Community ID confirmed. You are the Sponsor.',
      communityId: applied.confirmedCode,
      teamId: applied.confirmedCode,
      teamSeat: applied.resolvedSeat,
    },
  };
}
