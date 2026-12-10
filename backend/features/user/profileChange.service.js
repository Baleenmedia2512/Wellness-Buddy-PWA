/**
 * Unified profile-change sponsor OTP — one coach code for gated field
 * first fills (3.5.9+) and later changes on Save (ADR-0018).
 */
import bcrypt from 'bcryptjs';
import logger from '../../shared/lib/logger.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import * as userRepo from './user.repository.js';
import * as profileChangeRepo from './profileChange.repository.js';
import { clearUserProfileCache } from './profileCache.js';
import { requestApproval, recordLegacyApprovalDecision } from '../approvals/approval.service.js';
import { throwApprovalDispatchError } from '../approvals/domain/approvalDispatchError.rules.js';
import { APPROVAL_TYPE_PROFILE_CHANGE } from '../approvals/workflows/userApprovals.workflow.js';
import {
  PROFILE_CHANGE_OTP_BCRYPT_COST,
  PROFILE_CHANGE_OTP_FLAG,
  PROFILE_CHANGE_OTP_HOURS,
  PROFILE_CHANGE_OTP_MAX_ATTEMPTS,
  PROFILE_CHANGE_STATUS_APPROVED,
  PROFILE_CHANGE_STATUS_CANCELLED,
  PROFILE_CHANGE_STATUS_EXPIRED,
  PROFILE_CHANGE_STATUS_PENDING,
  buildProfileChangeEmailDetailRows,
  buildProfileChangePhotoPreview,
  classifyProfileGatedChanges,
  existingSnapshotFromUser,
  extractGatedIncoming,
  isFirstFillProfileOtpActive,
  isProfileChangeOtpExpired,
  isUnifiedProfileChangeOtpActive,
  labelsForChangedKeys,
  maskEmailForDisplay,
} from './domain/profileChange.rules.js';
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { resolveLeadSeatForUser } from '../../utils/coachTeamSeats.js';
import { buildProfileChangeOtpEmail } from './domain/profileChangeOtpEmail.rules.js';
import {
  hasVerifiedCommunityIdValue,
  validateCommunityPositionChange,
} from './domain/communityPosition.rules.js';

function featureDisabled() {
  throw new ValidationError(404, 'Profile change verification is not available.');
}

async function loadUser({ email, userId }) {
  // Do not SELECT AvatarKey — many DBs have not run the R2 avatars migration.
  // ProfileImage is enough to know whether a photo already exists.
  const colsFull = [
    '"UserId"',
    '"UserName"',
    '"Email"',
    '"PhoneNumber"',
    '"Height"',
    '"CoachId"',
    '"CommunityId"',
    '"TeamId"',
    '"EventLevel"',
    '"EventTranslation"',
    '"ProfileImage"',
    'recovered_health_issues',
  ].join(', ');
  const colsMinimal = [
    '"UserId"',
    '"UserName"',
    '"Email"',
    '"PhoneNumber"',
    '"Height"',
    '"CoachId"',
    '"CommunityId"',
    '"TeamId"',
    '"ProfileImage"',
  ].join(', ');

  async function loadWith(cols) {
    if (userId) {
      const row = await userRepo.findByUserId(userId, cols);
      if (row) return row;
    }
    if (email) {
      return userRepo.findByEmail(email, cols);
    }
    return null;
  }

  try {
    return await loadWith(colsFull);
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (!/recovered_health_issues|EventLevel|EventTranslation/i.test(msg)) throw err;
    return loadWith(colsMinimal);
  }
}

async function resolveCoachApprover(user) {
  const coachId = Number(user?.CoachId);
  if (!Number.isFinite(coachId) || coachId <= 0) {
    throw new ValidationError(
      400,
      'Link a coach before changing these profile fields. Ask your wellness centre to connect you.',
    );
  }
  const coach = await userRepo.findByUserId(coachId, '"UserId", "UserName", "Email"');
  if (!coach) {
    throw new ValidationError(404, 'Your coach could not be found.');
  }
  const email = String(coach.Email || '').trim().toLowerCase();
  if (!email.includes('@')) {
    throw new ValidationError(
      400,
      'Your coach has no email on file, so we cannot send the approval code.',
    );
  }
  const name = String(coach.UserName || '').replace(/[\r\n]/g, ' ').trim() || 'your coach';
  return { userId: coach.UserId, email, name };
}

function otpExpiryUtc(hoursFromNow) {
  const ms = Number(hoursFromNow) * 60 * 60 * 1000;
  return new Date(Date.now() + ms).toISOString();
}

function buildPendingPatch(changes) {
  const patch = { ...changes };
  const intro = {};
  for (const key of ['professionalTitle', 'herbalifeJoinedOn', 'aboutMe', 'qualification']) {
    if (patch[key] !== undefined) {
      intro[key] = patch[key];
      delete patch[key];
    }
  }
  if (Object.keys(intro).length > 0) {
    patch.profileIntro = intro;
  }
  // Email ownership stays on KYC; do not apply email via updateProfile.
  delete patch.email;
  return patch;
}

/**
 * Email the member's coach one code covering all gated field changes.
 * @param {{
 *   email?: string|null,
 *   userId?: number|null,
 *   pendingProfile?: object,
 *   appVersion?: string|null,
 * }} input
 */
export async function requestProfileChangeOtp(input = {}) {
  if (!isEnabled(PROFILE_CHANGE_OTP_FLAG)) featureDisabled();

  const {
    email = null,
    userId = null,
    pendingProfile = {},
    appVersion = null,
  } = input;

  if (!isUnifiedProfileChangeOtpActive({
    flagEnabled: true,
    appVersion,
  })) {
    throw new ValidationError(
      400,
      'Update the app to request a single profile approval code.',
    );
  }

  const user = await loadUser({ email, userId });
  if (!user) throw new ValidationError(404, 'User not found');

  let profileIntro = {};
  try {
    profileIntro = await userRepo.getProfileIntro(user.UserId);
  } catch {
    profileIntro = {};
  }

  const { loadEffectiveInitialWeightForGating } = await import('./profile.service.js');
  const existingInitial = await loadEffectiveInitialWeightForGating(
    user.UserId,
    profileIntro?.herbalifeJoinedOn,
  );
  const existing = existingSnapshotFromUser(user, {
    profileIntro,
    hasProfileImage: Boolean(user.ProfileImage),
    initialWeight: existingInitial?.weightKg ?? null,
  });
  const incoming = extractGatedIncoming(pendingProfile);
  const requireOtpForFirstFill = isFirstFillProfileOtpActive({
    flagEnabled: true,
    appVersion,
  });
  if (incoming.eventLevel !== undefined) {
    const leadSeat = await resolveLeadSeatForUser(
      getMysqlClient(),
      user.UserId,
      user.CommunityId || user.TeamId || null,
    );
    const incomingCommunityId = incoming.communityId != null && String(incoming.communityId).trim() !== ''
      ? incoming.communityId
      : null;
    const hasVerifiedCommunityId = hasVerifiedCommunityIdValue({
      teamSeat: leadSeat?.seat,
      communityId: incomingCommunityId || user.CommunityId,
      teamId: user.TeamId,
    });
    const positionCheck = validateCommunityPositionChange({
      existingCode: user.EventLevel,
      requestedCode: incoming.eventLevel,
      hasVerifiedCommunityId,
    });
    if (!positionCheck.ok) {
      throw new ValidationError(400, positionCheck.message);
    }
  }
  const classified = classifyProfileGatedChanges({
    existing,
    incoming,
    requireOtpForFirstFill,
  });

  if (!classified.needsOtp) {
    throw new ValidationError(
      400,
      'No gated profile fields need approval. Save your profile without an approval code.',
    );
  }

  const coach = await resolveCoachApprover(user);
  const expiresAt = otpExpiryUtc(PROFILE_CHANGE_OTP_HOURS);
  const pendingPatch = buildPendingPatch(classified.changes);

  await profileChangeRepo.cancelPendingByRequesterId(user.UserId);
  const inserted = await profileChangeRepo.insertRequest({
    RequesterId: user.UserId,
    ApproverId: coach.userId,
    PendingPayload: pendingPatch,
    ChangedKeys: classified.changedKeys,
    OtpHash: 'central_email_approval',
    OtpExpiresAt: expiresAt,
    OtpSentAt: nowUtc(),
    OtpAttempts: 0,
    Status: PROFILE_CHANGE_STATUS_PENDING,
    RequestedAt: nowUtc(),
  });

  const memberName = String(user.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const changedFieldLabels = labelsForChangedKeys(classified.changedKeys);
  const fieldList = changedFieldLabels.length > 0 ? changedFieldLabels.join(', ') : 'profile details';
  const photoPreview = buildProfileChangePhotoPreview(classified.changes?.profileImage);

  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_PROFILE_CHANGE,
      entityId: inserted?.Id != null ? String(inserted.Id) : null,
      requesterUserId: user.UserId,
      requesterName: user.UserName,
      requesterEmail: user.Email,
      approverUserId: coach.userId,
      approverEmail: coach.email,
      approverName: coach.name,
      expiresInMs: PROFILE_CHANGE_OTP_HOURS * 60 * 60 * 1000,
      requestDetails: {
        memberName,
        memberPhone: user.PhoneNumber || null,
        changedKeys: classified.changedKeys,
        changedFields: changedFieldLabels,
      },
      metadata: {
        legacyRequestId: inserted?.Id ?? null,
        appVersion,
        // Backup if the legacy row is later hard to resolve; keep JSON-serializable.
        pendingPayload: pendingPatch,
        changedKeys: classified.changedKeys,
      },
      attachments: photoPreview?.attachment ? [photoPreview.attachment] : [],
      emailContent: {
        subject: `${memberName} - profile change approval`,
        title: 'Profile Change Approval',
        approverName: coach.name,
        memberName,
        summaryLines: [
          `${memberName} requested updates to: ${fieldList}.`,
        ],
        detailsRows: [
          { label: 'Member', value: memberName },
          ...(user.PhoneNumber ? [{ label: 'Phone', value: String(user.PhoneNumber) }] : []),
          ...buildProfileChangeEmailDetailRows({
            changes: classified.changes,
            existing,
            changedKeys: classified.changedKeys,
          }),
        ],
        extraHtmlBeforeButtons: photoPreview?.html || '',
        extraTextLines: photoPreview?.textLine ? [photoPreview.textLine] : [],
        expiresText: `Click Approve to apply these profile updates or Reject to decline. This request expires in ${PROFILE_CHANGE_OTP_HOURS} hours.`,
        referenceId: inserted?.Id ?? null,
      },
    });
  } catch (error) {
    logger.warn('[profile-change] coach approval email failed', {
      userId: user.UserId,
      coachUserId: coach.userId,
      message: String(error?.message || error || ''),
    });
    await profileChangeRepo.cancelPendingByRequesterId(user.UserId).catch(() => { });
    throwApprovalDispatchError(error, {
      fallbackMessage: 'Could not email the approval request to your coach. Please try again.',
    });
  }

  logger.info('[profile-change] coach approval email sent', {
    userId: user.UserId,
    coachUserId: coach.userId,
    changedKeys: classified.changedKeys,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: `We sent an approval request to your coach (${coach.name}). Once they tap Approve in their email, your profile changes will apply automatically.`,
      contactType: 'email',
      destination: coach.name,
      destinationMasked: coach.name,
      approverName: coach.name,
      approverEmailMasked: maskEmailForDisplay(coach.email),
      changedFields: changedFieldLabels,
      changedKeys: classified.changedKeys,
      expiresInSeconds: PROFILE_CHANGE_OTP_HOURS * 60 * 60,
      needsOtp: true,
      approvalMode: 'email_action',
      requestId: inserted?.Id ?? null,
    },
  };
}

/**
 * Shared application logic executed when coach clicks Approve in email
 * (or legacy OTP verification succeeds). Zero duplication.
 *
 * Loads the specific profile_change row by id when possible so a superseded
 * email (cancelled) fails clearly, and a retry after a partial failure can
 * still apply a row that remained `pending` while the approval was marked done.
 */
export async function applyApprovedProfileChange({
  requesterId,
  requestRowId = null,
  email = null,
  appVersion = null,
  pendingPayloadFallback = null,
} = {}) {
  const user = await loadUser({ email, userId: requesterId });
  if (!user) throw new ValidationError(404, 'User not found');

  let pending = null;
  if (requestRowId != null && String(requestRowId).trim() !== '') {
    pending = await profileChangeRepo.findById(requestRowId);
  }
  if (!pending) {
    pending = await profileChangeRepo.findPendingByRequesterId(user.UserId);
  }
  if (!pending) {
    throw new ValidationError(404, 'No active profile change request found');
  }
  if (Number(pending.RequesterId) !== Number(user.UserId)) {
    throw new ValidationError(403, 'Profile change request does not belong to this member.');
  }

  const status = String(pending.Status || '').toLowerCase();
  if (status === PROFILE_CHANGE_STATUS_CANCELLED || status === PROFILE_CHANGE_STATUS_EXPIRED) {
    throw new ValidationError(
      409,
      'This approval email is outdated. Ask the member to Save again so a new approval email is sent.',
    );
  }
  if (status !== PROFILE_CHANGE_STATUS_PENDING && status !== PROFILE_CHANGE_STATUS_APPROVED) {
    throw new ValidationError(409, `Profile change request is ${status || 'unavailable'}.`);
  }

  const patchFromRow = pending.PendingPayload && typeof pending.PendingPayload === 'object'
    ? pending.PendingPayload
    : {};
  const patchFallback = pendingPayloadFallback && typeof pendingPayloadFallback === 'object'
    ? pendingPayloadFallback
    : {};
  const patch = Object.keys(patchFromRow).length > 0 ? patchFromRow : patchFallback;
  if (!patch || Object.keys(patch).length === 0) {
    throw new ValidationError(400, 'Approval payload was empty. Ask the member to Save again.');
  }

  // Already marked approved: only skip work when the payload is already on the profile.
  // If claim-then-apply left the row approved but fields missing, re-apply.
  if (status === PROFILE_CHANGE_STATUS_APPROVED) {
    const freshUser = await loadUser({ email: email || user.Email, userId: user.UserId }) || user;
    let existingIntro = {};
    try {
      existingIntro = await userRepo.getProfileIntro(freshUser.UserId);
    } catch {
      existingIntro = {};
    }
    const { loadEffectiveInitialWeightForGating } = await import('./profile.service.js');
    const existingInitial = await loadEffectiveInitialWeightForGating(
      freshUser.UserId,
      existingIntro?.herbalifeJoinedOn,
    );
    const existing = existingSnapshotFromUser(freshUser, {
      profileIntro: existingIntro,
      hasProfileImage: Boolean(freshUser.ProfileImage),
      initialWeight: existingInitial?.weightKg ?? null,
    });
    const incoming = extractGatedIncoming(patch);
    const stillMissing = classifyProfileGatedChanges({
      existing,
      incoming,
      requireOtpForFirstFill: true,
    });
    if (!stillMissing.needsOtp) {
      return {
        memberName: freshUser.UserName || user.UserName || 'Member',
        detail: `Already applied: ${labelsForChangedKeys(pending.ChangedKeys || []).join(', ') || 'profile details'}.`,
        alreadyApplied: true,
        changedKeys: pending.ChangedKeys || [],
      };
    }
    logger.warn('[profile-change] approved row missing profile fields; re-applying', {
      userId: freshUser.UserId,
      requestRowId: pending.Id,
      missingKeys: stillMissing.changedKeys,
    });
  }

  const { updateProfile } = await import('./profile.service.js');
  const result = await updateProfile({
    email: email || user.Email || null,
    userId: user.UserId,
    ...patch,
    appVersion,
    skipOtp: true,
  });

  if (!result || Number(result.httpStatus) >= 400 || result.body?.success === false) {
    throw new ValidationError(
      result?.httpStatus || 500,
      result?.body?.message || 'Could not apply approved profile changes.',
    );
  }

  if (status === PROFILE_CHANGE_STATUS_PENDING) {
    await profileChangeRepo.markApproved(pending.Id);
  }
  clearUserProfileCache({ email: email || user.Email, userId: user.UserId });

  logger.info('[profile-change] approved and applied', {
    userId: user.UserId,
    changedKeys: pending.ChangedKeys,
    requestRowId: pending.Id,
    reapplied: status === PROFILE_CHANGE_STATUS_APPROVED,
  });

  return {
    memberName: user.UserName || 'Member',
    detail: `Updated: ${labelsForChangedKeys(pending.ChangedKeys || []).join(', ') || 'profile details'}.`,
    changedKeys: pending.ChangedKeys || [],
    reapplied: status === PROFILE_CHANGE_STATUS_APPROVED,
  };
}

export async function rejectPendingProfileChange({ requesterId, requestRowId = null } = {}) {
  const user = await loadUser({ userId: requesterId }).catch(() => null);
  const pending = user ? await profileChangeRepo.findPendingByRequesterId(user.UserId) : null;
  const targetId = requestRowId ?? pending?.Id;
  if (targetId != null) {
    await profileChangeRepo.markRejected(targetId);
  }
  return {
    memberName: user?.UserName || 'Member',
    detail: 'Profile changes were not applied.',
  };
}

/**
 * Verify the single coach code and apply all pending gated changes.
 */
export async function verifyProfileChangeOtp({
  email = null,
  userId = null,
  otp,
  appVersion = null,
} = {}) {
  if (!isEnabled(PROFILE_CHANGE_OTP_FLAG)) featureDisabled();

  const user = await loadUser({ email, userId });
  if (!user) throw new ValidationError(404, 'User not found');

  const pending = await profileChangeRepo.findPendingByRequesterId(user.UserId);
  if (!pending) {
    throw new ValidationError(400, 'No active approval code. Save again to send a new code.');
  }

  if (isProfileChangeOtpExpired(pending.OtpExpiresAt)) {
    await profileChangeRepo.markExpired(pending.Id);
    throw new ValidationError(400, 'Approval code expired. Save again to send a new code.');
  }

  const attempts = Number(pending.OtpAttempts) || 0;
  if (attempts >= PROFILE_CHANGE_OTP_MAX_ATTEMPTS) {
    await profileChangeRepo.markExpired(pending.Id);
    throw new ValidationError(400, 'Too many attempts. Save again to send a new code.');
  }

  const code = String(otp || '').trim();
  const valid = await bcrypt.compare(code, pending.OtpHash);
  if (!valid) {
    await profileChangeRepo.incrementOtpAttempts(pending.Id, attempts + 1);
    throw new ValidationError(400, 'That approval code did not match.');
  }

  const applied = await applyApprovedProfileChange({
    requesterId: user.UserId,
    requestRowId: pending.Id,
    email: email || user.Email || null,
    appVersion,
  });

  try {
    await recordLegacyApprovalDecision({
      approvalType: APPROVAL_TYPE_PROFILE_CHANGE,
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
      message: applied.detail || 'Profile changes saved after coach approval.',
      changedFields: labelsForChangedKeys(pending.ChangedKeys || []),
      changedKeys: pending.ChangedKeys || [],
    },
  };
}
