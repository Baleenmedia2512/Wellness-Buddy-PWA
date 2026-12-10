/**
 * Email the member's coach an approval code, then let the member confirm it
 * before the centre register button is used.
 */
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import logger from '../../shared/lib/logger.js';
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { nowUtc } from '../../shared/lib/datetime/index.js';
import { isValidEmailOtp } from '../auth/domain/otp-length.rules.js';
import * as authRepo from '../auth/auth.repository.js';
import * as repo from './centers.repository.js';
import {
  CENTRE_APPROVAL_CONTACT_TYPE,
  CENTRE_APPROVAL_TTL_MINUTES,
  centreApprovalExpiryIst,
  centreApprovalRecipientKey,
  centreRegisterNeedsCoachApproval,
} from './domain/centreApproval.rules.js';
import { requestApproval, recordLegacyApprovalDecision } from '../approvals/approval.service.js';
import { findLatestRequest } from '../approvals/approval.repository.js';
import { throwApprovalDispatchError } from '../approvals/domain/approvalDispatchError.rules.js';
import { APPROVAL_TYPE_CENTRE_REGISTRATION } from '../approvals/workflows/operational.workflow.js';

function requireUserId(userId) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) {
    throw new ValidationError(400, 'userId is required');
  }
  return id;
}

async function resolveCoachApprover(user) {
  const coachId = Number(user?.CoachId);
  if (!Number.isFinite(coachId) || coachId <= 0) {
    throw new ValidationError(
      400,
      'Link a coach before registering a centre. Your coach approves it with an email code.',
    );
  }
  const { data: coach, error } = await repo.findUserForCentreApproval(coachId);
  if (error) throw new ValidationError(500, 'Your coach could not be loaded.');
  if (!coach) throw new ValidationError(404, 'Your coach could not be found.');
  const email = String(coach.Email || '').trim().toLowerCase();
  if (!email.includes('@')) {
    throw new ValidationError(400, 'Your coach has no email on file, so we cannot send the approval code.');
  }
  const name = String(coach.UserName || '').replace(/[\r\n]/g, ' ').trim() || 'your coach';
  return { userId: coach.UserId, email, name };
}

export async function checkCentreCoachApprovalStatus({ userId }) {
  const uid = requireUserId(userId);
  const latest = await findLatestRequest({
    approvalType: APPROVAL_TYPE_CENTRE_REGISTRATION,
    requesterUserId: uid,
  });
  const status = String(latest?.status ?? latest?.Status ?? '').toLowerCase();
  return {
    httpStatus: 200,
    body: {
      success: true,
      data: {
        status: status || 'none',
        approved: status === 'approved',
        rejected: status === 'rejected',
      },
    },
  };
}

export async function requestCentreCoachApproval({ userId }) {
  const id = requireUserId(userId);
  const { data: user, error } = await repo.findUserForCentreApproval(id);
  if (error) throw new ValidationError(500, 'Account could not be loaded.');
  if (!user) throw new ValidationError(404, 'Account not found');
  const coach = await resolveCoachApprover(user);

  const recipient = centreApprovalRecipientKey(id);
  await authRepo.deactivateActiveOtps(recipient, CENTRE_APPROVAL_CONTACT_TYPE);
  await authRepo.insertOtpToken({
    Recipient: recipient,
    OTPHash: await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 8),
    ExpiresAt: centreApprovalExpiryIst(),
    ContactType: CENTRE_APPROVAL_CONTACT_TYPE,
    IsActive: true,
    CreatedAt: nowUtc(),
  });

  const memberName = String(user.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_CENTRE_REGISTRATION,
      entityId: recipient,
      requesterUserId: id,
      requesterName: user.UserName,
      approverUserId: coach.userId,
      approverEmail: coach.email,
      approverName: coach.name,
      expiresInMs: CENTRE_APPROVAL_TTL_MINUTES * 60 * 1000,
      requestDetails: {
        memberName,
        actionSummary: 'Register a Wellness Valley Nutrition Centre',
      },
      emailContent: {
        subject: `${memberName} - Wellness Centre registration approval`,
        title: 'Nutrition Centre Registration Approval',
        approverName: coach.name,
        memberName,
        summaryLines: [
          `${memberName} requested approval to register a Wellness Valley Nutrition Centre.`,
        ],
        detailsRows: [
          { label: 'Member', value: memberName },
        ],
        expiresText: `Click Approve to allow registration or Reject to decline. This request expires in ${CENTRE_APPROVAL_TTL_MINUTES} minutes.`,
        referenceId: id,
      },
    });
  } catch (error) {
    logger.warn('[nutrition-centers] coach approval email failed', {
      userId: id,
      coachUserId: coach.userId,
      message: String(error?.message || error || ''),
    });
    await authRepo.deactivateActiveOtps(recipient, CENTRE_APPROVAL_CONTACT_TYPE).catch(() => {});
    throwApprovalDispatchError(error, {
      fallbackMessage: 'Could not email the approval request to your coach. Please try again.',
    });
  }

  logger.info('[nutrition-centers] coach approval emailed', {
    userId: id,
    coachUserId: coach.userId,
  });

  return {
    httpStatus: 200,
    body: {
      success: true,
      message: `Sent for approval. Approval buttons emailed to your coach ${coach.name}.`,
      data: {
        coachName: coach.name,
        expiresInMinutes: CENTRE_APPROVAL_TTL_MINUTES,
        approvalMode: 'email_action',
      },
    },
  };
}

export async function applyApprovedCentreRegistration({ userId } = {}) {
  const id = requireUserId(userId);
  const recipient = centreApprovalRecipientKey(id);
  const active = await authRepo.fetchActiveOtp(recipient, CENTRE_APPROVAL_CONTACT_TYPE);
  if (active?.ID) {
    await authRepo.markOtpVerified(active.ID);
  } else {
    await authRepo.insertOtpToken({
      Recipient: recipient,
      OTPHash: 'central_email_approved',
      ExpiresAt: centreApprovalExpiryIst(),
      ContactType: CENTRE_APPROVAL_CONTACT_TYPE,
      IsActive: false,
      Verified: true,
      CreatedAt: nowUtc(),
    });
  }
  const { data: user } = await repo.findUserForCentreApproval(id);
  return {
    memberName: user?.UserName || 'Member',
    detail: 'Nutrition centre registration approved. Member can complete registration now.',
  };
}

export async function rejectPendingCentreRegistration({ userId } = {}) {
  const id = requireUserId(userId);
  await authRepo.deactivateActiveOtps(centreApprovalRecipientKey(id), CENTRE_APPROVAL_CONTACT_TYPE);
  const { data: user } = await repo.findUserForCentreApproval(id);
  return {
    memberName: user?.UserName || 'Member',
    detail: 'Nutrition centre registration request was rejected by coach.',
  };
}

export async function verifyCentreCoachApproval({ userId, otp }) {
  const id = requireUserId(userId);
  const code = String(otp || '').trim();
  if (!isValidEmailOtp(code)) {
    return { httpStatus: 400, body: { success: false, message: 'Enter the 4-digit OTP from your coach' } };
  }
  const recipient = centreApprovalRecipientKey(id);
  const otpData = await authRepo.fetchActiveOtp(recipient, CENTRE_APPROVAL_CONTACT_TYPE);
  if (!otpData) {
    return {
      httpStatus: 400,
      body: { success: false, message: 'No active approval code. Send for approval again.' },
    };
  }
  const now = new Date();
  const istOffset = 5.5 * 60 * 60 * 1000;
  const currentIst = new Date(now.getTime() + istOffset);
  const expiresAt = new Date(`${otpData.ExpiresAt}Z`);
  if (currentIst > expiresAt) {
    return {
      httpStatus: 400,
      body: { success: false, message: 'Approval code expired. Send for approval again.' },
    };
  }
  const valid = await bcrypt.compare(code, otpData.OTPHash);
  if (!valid) {
    return { httpStatus: 400, body: { success: false, message: 'Invalid OTP. Ask your coach for the code.' } };
  }
  await authRepo.markOtpVerified(otpData.ID);
  try {
    await recordLegacyApprovalDecision({
      approvalType: APPROVAL_TYPE_CENTRE_REGISTRATION,
      entityId: recipient,
      requesterUserId: id,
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
      message: 'Coach approved. You can register this centre now.',
      data: { approved: true },
    },
  };
}

export async function assertCentreCoachApproved({ userId, appVersion, openingHours }) {
  if (!centreRegisterNeedsCoachApproval({ appVersion, openingHours })) return null;
  const approved = await authRepo.fetchRecentlyVerifiedOtp(
    centreApprovalRecipientKey(userId),
    CENTRE_APPROVAL_CONTACT_TYPE,
  );
  if (!approved) {
    return 'Enter the coach approval code before registering this centre.';
  }
  return null;
}

export async function consumeCentreCoachApproval(userId) {
  await repo.clearVerifiedCentreApproval(centreApprovalRecipientKey(userId), CENTRE_APPROVAL_CONTACT_TYPE);
}
