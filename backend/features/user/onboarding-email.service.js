/**
 * Phone onboarding: attach a verified email, or recover an existing
 * email-account after OTP (changed phone number).
 */
import logger from '../../shared/lib/logger.js';
import { sendOtp, verifyEmailOwnershipOtp } from '../auth/auth.service.js';
import * as repo from './user.repository.js';
import { hasValidProfileName } from './domain/profileCompleteness.js';
import { normalizeEmailForStorage } from './domain/emailIdentity.rules.js';
import {
  decideOnboardingEmailAction,
  planAdoptPhoneTransfer,
  EMAIL_TAKEN_ADOPT_MESSAGE,
} from './domain/onboardingEmail.rules.js';
import { requiresCoachEmailApproval } from './domain/emailChangeApproval.rules.js';
import { requestApproval } from '../approvals/approval.service.js';
import { throwApprovalDispatchError } from '../approvals/domain/approvalDispatchError.rules.js';
import { APPROVAL_TYPE_EMAIL_CHANGE } from '../approvals/workflows/userApprovals.workflow.js';
import { clearUserProfileCache } from './profileCache.js';

const USER_COLS = '"UserId", "UserName", "Email", "PhoneNumber", "Status"';
const EMAIL_CHANGE_OTP_HOURS = 24;
const LINK_COACH_EMAIL_MESSAGE =
  'Link a coach before changing your email. Ask your wellness centre to connect you.';

/**
 * Ask the member's coach to approve a new email. The email is saved only
 * after the coach taps Approve (see applyApprovedEmailChange).
 */
async function requestEmailChangeCoachApproval({ current, email }) {
  const coachId = Number(current.CoachId);
  if (!Number.isFinite(coachId) || coachId <= 0) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        message: LINK_COACH_EMAIL_MESSAGE,
      },
    };
  }

  const coach = await repo.findByUserId(coachId, '"UserId", "UserName", "Email"');
  if (!coach) {
    return { httpStatus: 404, body: { success: false, message: 'Your coach could not be found.' } };
  }
  const coachEmail = String(coach.Email || '').trim().toLowerCase();
  if (!coachEmail.includes('@')) {
    return {
      httpStatus: 400,
      body: {
        success: false,
        message: 'Your coach has no email on file, so we cannot send the approval request.',
      },
    };
  }

  const newEmail = normalizeEmailForStorage(email);
  const coachName = String(coach.UserName || '').replace(/[\r\n]/g, ' ').trim() || 'your coach';
  const memberName = String(current.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const currentEmail = normalizeEmailForStorage(current.Email) || null;

  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_EMAIL_CHANGE,
      entityId: String(current.UserId),
      requesterUserId: current.UserId,
      requesterName: current.UserName,
      requesterEmail: currentEmail,
      approverUserId: coach.UserId,
      approverEmail: coachEmail,
      approverName: coachName,
      expiresInMs: EMAIL_CHANGE_OTP_HOURS * 60 * 60 * 1000,
      requestDetails: {
        memberName,
        newEmail,
        currentEmail,
      },
      emailContent: {
        subject: `${memberName} - email change approval`,
        title: 'Email Change Approval',
        approverName: coachName,
        memberName,
        summaryLines: [
          `${memberName} requested to change their email address.`,
        ],
        detailsRows: [
          { label: 'Member', value: memberName },
          ...(currentEmail ? [{ label: 'Current email', value: currentEmail }] : []),
          { label: 'New email', value: newEmail },
        ],
        expiresText: `Click Approve to accept the new email or Reject to decline. This request expires in ${EMAIL_CHANGE_OTP_HOURS} hours.`,
        referenceId: current.UserId,
      },
    });
  } catch (error) {
    logger.warn('[onboarding-email] coach email-change approval failed', {
      userId: current.UserId,
      coachUserId: coach.UserId,
      message: String(error?.message || error || ''),
    });
    throwApprovalDispatchError(error, {
      fallbackMessage: 'Could not email the approval request to your coach. Please try again.',
    });
  }

  logger.info('[onboarding-email] coach email-change approval sent', {
    userId: current.UserId,
    coachUserId: coach.UserId,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      pendingCoachApproval: true,
      email: newEmail,
      destination: coachName,
      message: `We sent an approval request to your coach (${coachName}). Your new email will be saved once they tap Approve in their email.`,
    },
  };
}

/**
 * Coach tapped Approve: save the email the member verified earlier.
 */
export async function applyApprovedEmailChange({ requesterId, newEmail } = {}) {
  const uid = Number(requesterId);
  const email = normalizeEmailForStorage(newEmail);
  if (!Number.isFinite(uid) || uid < 1 || !email) {
    throw new Error('Invalid email change request');
  }

  const current = await repo.findByUserId(uid, USER_COLS);
  if (!current) {
    return { memberName: 'Member', detail: 'User not found.' };
  }

  const owner = await repo.findByEmailExcludingUserId(email, uid, '"UserId"');
  if (owner?.UserId) {
    return {
      memberName: current.UserName || 'Member',
      detail: 'That email is already used by another account, so it was not saved.',
    };
  }

  await repo.updateUserById(uid, { Email: email });
  clearUserProfileCache({ email: current.Email || email, userId: uid });
  logger.info('[onboarding-email] email changed after coach approval', { userId: uid });

  return {
    memberName: current.UserName || 'Member',
    detail: `Email updated to ${email}.`,
  };
}

/**
 * Coach tapped Reject: keep the old email.
 */
export async function rejectPendingEmailChange({ requesterId } = {}) {
  const current = requesterId != null
    ? await repo.findByUserId(requesterId, USER_COLS).catch(() => null)
    : null;
  return {
    memberName: current?.UserName || 'Member',
    detail: 'Email change request was rejected by coach.',
  };
}

function toSessionUser(row, { phone } = {}) {
  return {
    id: row.UserId,
    username: row.UserName,
    email: row.Email || '',
    phone: row.PhoneNumber || phone || '',
    status: row.Status,
  };
}

export async function checkOnboardingEmail({
  userId,
  email,
  sendOtp: shouldSendOtp = false,
  appVersion = null,
}) {
  const conflict = await repo.findByEmailExcludingUserId(email, userId, '"UserId"');
  if (conflict?.UserId) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        available: false,
        code: 'EMAIL_TAKEN',
        message: EMAIL_TAKEN_ADOPT_MESSAGE,
      },
    };
  }
  if (!shouldSendOtp) {
    return {
      httpStatus: 200,
      body: { success: true, available: true },
    };
  }

  // Apps 3.6.0+: stop before sending a code if the member has no coach to approve it.
  if (requiresCoachEmailApproval(appVersion)) {
    const member = await repo.findByUserId(userId, '"UserId", "CoachId"');
    const coachId = Number(member?.CoachId);
    if (!Number.isFinite(coachId) || coachId <= 0) {
      return {
        httpStatus: 400,
        body: { success: false, message: LINK_COACH_EMAIL_MESSAGE },
      };
    }
  }

  const sent = await sendOtp({ recipient: email, contactType: 'email' });
  if (sent.httpStatus !== 200) {
    return sent;
  }
  return {
    httpStatus: 200,
    body: { success: true, available: true, otpSent: true },
  };
}

export async function verifyOnboardingEmail({
  userId,
  email,
  otp,
  name,
  adoptExisting,
  appVersion = null,
}) {
  const otpResult = await verifyEmailOwnershipOtp({ recipient: email, otp });
  if (otpResult.httpStatus !== 200) {
    return otpResult;
  }

  const current = await repo.findByUserId(userId, USER_COLS);
  if (!current) {
    return { httpStatus: 404, body: { success: false, message: 'User not found' } };
  }

  const owner = await repo.findByEmail(email, USER_COLS);
  const decision = decideOnboardingEmailAction({
    currentUserId: userId,
    emailOwnerUserId: owner?.UserId ?? null,
    adoptExisting,
  });

  if (decision.action === 'OFFER_ADOPT') {
    return {
      httpStatus: 409,
      body: {
        success: false,
        code: decision.code,
        message: decision.message,
        canAdopt: true,
      },
    };
  }

  // Apps 3.6.0+: a new or changed email needs the coach's approval first.
  if (decision.action === 'ASSIGN' && requiresCoachEmailApproval(appVersion)) {
    return requestEmailChangeCoachApproval({ current, email });
  }

  const cleanName = String(name || '').trim();
  const shouldSetName = cleanName.length >= 2
    && hasValidProfileName(cleanName, { phoneNumber: current.PhoneNumber });

  if (decision.action === 'ASSIGN' || decision.action === 'ALREADY_OWNED') {
    const patch = { Email: normalizeEmailForStorage(email) };
    if (shouldSetName) patch.UserName = cleanName;
    await repo.updateUserById(userId, patch);
    const updated = await repo.findByUserId(userId, USER_COLS);
    logger.info('[onboarding-email] assigned verified email', { userId });
    return {
      httpStatus: 200,
      body: {
        success: true,
        adopted: false,
        email: updated?.Email || email,
        userName: updated?.UserName || cleanName,
        user: toSessionUser(updated || current),
      },
    };
  }

  // ADOPT — recover the email account and move this phone onto it.
  const phonePlan = planAdoptPhoneTransfer({
    newPhone: current.PhoneNumber,
    existingPhone: owner.PhoneNumber,
  });
  if (!phonePlan.ok) {
    return { httpStatus: 400, body: { success: false, message: phonePlan.message } };
  }

  const originalPhone = current.PhoneNumber;
  try {
    await repo.updateUserById(userId, {
      PhoneNumber: null,
      Status: 'Inactive',
    });

    const existingPatch = {};
    if (!phonePlan.samePhone) {
      existingPatch.PhoneNumber = originalPhone;
    }
    if (shouldSetName && !hasValidProfileName(owner.UserName, {
      phoneNumber: owner.PhoneNumber,
      email: owner.Email,
    })) {
      existingPatch.UserName = cleanName;
    }
    if (Object.keys(existingPatch).length > 0) {
      await repo.updateUserById(owner.UserId, existingPatch);
    }
  } catch (err) {
    try {
      await repo.updateUserById(userId, {
        PhoneNumber: originalPhone,
        Status: current.Status || 'Active',
      });
    } catch {
      /* restore best-effort */
    }
    logger.warn('[onboarding-email] adopt failed', { message: err?.message });
    return {
      httpStatus: 500,
      body: { success: false, message: 'Could not move your number onto that account. Try again.' },
    };
  }

  const recovered = await repo.findByUserId(owner.UserId, USER_COLS);
  try {
    const migrated = await repo.migrateBcmLeadToAdoptedUser(userId, owner.UserId);
    logger.info('[onboarding-email] migrated BCM lead onto adopted account', {
      fromUserId: userId,
      toUserId: owner.UserId,
      cardsMoved: migrated?.cardsMoved,
      metricsCopied: migrated?.metricsCopied,
    });
  } catch (migrateErr) {
    // Non-fatal — phone already moved; metrics may still need manual fix.
    logger.warn('[onboarding-email] BCM lead migrate failed', {
      fromUserId: userId,
      toUserId: owner.UserId,
      message: migrateErr?.message,
    });
  }
  logger.info('[onboarding-email] recovered existing email account', {
    fromUserId: userId,
    toUserId: owner.UserId,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      adopted: true,
      email: recovered?.Email || email,
      userName: recovered?.UserName || owner.UserName,
      user: toSessionUser(recovered || owner, { phone: current.PhoneNumber }),
    },
  };
}
