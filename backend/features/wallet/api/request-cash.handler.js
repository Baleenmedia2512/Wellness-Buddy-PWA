import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import logger from '../../../shared/lib/logger.js';
import {
  formatWalletAmount,
  toPublicCashRequest,
  uniqueWalletIdentity,
  WALLET_FLAG,
  walletOtpResendWaitMs,
} from '../domain/wallet.rules.js';
import * as walletRepo from '../data/wallet.repo.js';
import { findActivePersonByUserId } from '../data/people.repo.js';
import { validateRequestCash, validateResendOtp } from '../validation/wallet.schema.js';
import { scheduleWalletOtpMail } from './deferred-mail.js';
import { sendTransactionalMail } from '../../../shared/lib/smtp-mail.js';
import { requestApproval } from '../../approvals/approval.service.js';
import { APPROVAL_TYPE_WALLET_CASH } from '../../approvals/workflows/operational.workflow.js';

async function sendWalletOtpMail({
  requestId,
  requesterId,
  approverId,
  approverEmail,
  mail,
}) {
  try {
    await sendTransactionalMail({
      to: approverEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
  } catch (err) {
    logger.warn('[wallet] cash OTP email failed', {
      requesterId,
      message: err?.message,
    });
    await walletRepo.cancelPendingById(requestId);
    throw err;
  }
  await walletRepo.markOtpEmailSent(requestId);
  logger.info('[wallet] cash OTP sent', { requesterId, approverId });
}

export async function requestWalletCash(body) {
  if (!isEnabled(WALLET_FLAG)) {
    throw new ValidationError(404, 'Wallet is not available');
  }
  const { userId, amount, approverUserId } = validateRequestCash(body);
  const identity = uniqueWalletIdentity(userId);
  const requester = await findActivePersonByUserId(identity.userId);
  if (!requester) {
    throw new ValidationError(404, 'Account not found');
  }

  const approver = await findActivePersonByUserId(approverUserId);
  if (!approver || String(approver.Status || '').trim().toLowerCase() !== 'active') {
    throw new ValidationError(404, 'Select a person who is in Wellness Valley');
  }
  if (!approver.Email) {
    throw new ValidationError(
      422,
      'That person has no Wellness Valley email, so we cannot send the code',
    );
  }

  await walletRepo.getOrCreateWallet(identity.userId);
  await walletRepo.cancelPendingByRequesterId(identity.userId);

  const inserted = await walletRepo.insertCashRequest({
    requesterId: identity.userId,
    approverId: approver.UserId,
    amount,
    otpHash: 'central_email_approval',
  });
  if (!inserted?.Id) {
    throw new ValidationError(500, 'Could not start the cash request');
  }

  const requesterName = String(requester.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const amountLabel = formatWalletAmount(amount);

  scheduleWalletOtpMail(async () => {
    try {
      await requestApproval({
        approvalType: APPROVAL_TYPE_WALLET_CASH,
        entityId: String(inserted.Id),
        requesterUserId: identity.userId,
        requesterName: requester.UserName,
        requesterEmail: requester.Email,
        approverUserId: approver.UserId,
        approverEmail: approver.Email,
        approverName: approver.UserName || null,
        expiresInMs: 30 * 24 * 60 * 60 * 1000,
        requestDetails: {
          requesterName,
          requesterPhone: requester.PhoneNumber || null,
          amount,
          amountLabel,
        },
        metadata: {
          legacyRequestId: inserted.Id,
          amount,
        },
        emailContent: {
          subject: `${requesterName} - Wallet cash approval (Rs. ${amountLabel})`,
          title: 'Wallet Cash Approval Request',
          approverName: approver.UserName || '',
          memberName: requesterName,
          summaryLines: [
            `${requesterName} paid you Rs. ${amountLabel} by CASH, UPI, or CARD and requested wallet credit.`,
          ],
          detailsRows: [
            { label: 'Member', value: requesterName },
            ...(requester.PhoneNumber ? [{ label: 'Phone', value: String(requester.PhoneNumber) }] : []),
            { label: 'Amount', value: `Rs. ${amountLabel}` },
          ],
          expiresText: 'Tap Approve to credit their Wellness Valley wallet or Reject to decline.',
          referenceId: inserted.Id,
        },
      });
      await walletRepo.markOtpEmailSent(inserted.Id);
      logger.info('[wallet] cash approval emailed', {
        requesterId: identity.userId,
        approverId: approver.UserId,
      });
    } catch (err) {
      logger.warn('[wallet] cash approval email failed', {
        requesterId: identity.userId,
        message: err?.message,
      });
      await walletRepo.cancelPendingById(inserted.Id).catch(() => {});
    }
  });

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        pendingRequest: toPublicCashRequest(inserted, {
          approverName: approver.UserName || null,
          approverEmail: approver.Email,
        }),
        approvalMode: 'email_action',
        message: `Approval request is being emailed to ${approver.UserName || 'the selected person'} with Approve and Reject buttons.`,
      },
    },
  };
}

export async function resendWalletOtp(body) {
  if (!isEnabled(WALLET_FLAG)) {
    throw new ValidationError(404, 'Wallet is not available');
  }
  const { userId } = validateResendOtp(body);
  const identity = uniqueWalletIdentity(userId);
  const requester = await findActivePersonByUserId(identity.userId);
  if (!requester) {
    throw new ValidationError(404, 'Account not found');
  }

  const pending = await walletRepo.findPendingByRequesterId(identity.userId);
  if (!pending) {
    throw new ValidationError(404, 'No pending wallet request found');
  }
  if (!pending.OtpSentAt) {
    throw new ValidationError(429, 'The approval email is still being sent. Wait a moment, then resend.');
  }
  const waitMs = walletOtpResendWaitMs(pending.OtpSentAt);
  if (waitMs > 0) {
    const seconds = Math.max(1, Math.ceil(waitMs / 1000));
    throw new ValidationError(429, `Wait ${seconds}s before resending the email.`);
  }

  const approver = await findActivePersonByUserId(pending.ApproverId);
  if (!approver?.Email) {
    throw new ValidationError(
      422,
      'That person has no Wellness Valley email, so we cannot send the approval request',
    );
  }

  const requesterName = String(requester.UserName || 'A member').replace(/[\r\n]/g, ' ').trim() || 'A member';
  const amountLabel = formatWalletAmount(pending.Amount);

  try {
    await requestApproval({
      approvalType: APPROVAL_TYPE_WALLET_CASH,
      entityId: String(pending.Id),
      requesterUserId: identity.userId,
      requesterName: requester.UserName,
      requesterEmail: requester.Email,
      approverUserId: approver.UserId,
      approverEmail: approver.Email,
      approverName: approver.UserName || null,
      expiresInMs: 30 * 24 * 60 * 60 * 1000,
      requestDetails: {
        requesterName,
        requesterPhone: requester.PhoneNumber || null,
        amount: pending.Amount,
        amountLabel,
      },
      metadata: {
        legacyRequestId: pending.Id,
        amount: pending.Amount,
      },
      emailContent: {
        subject: `${requesterName} - Wallet cash approval (Rs. ${amountLabel})`,
        title: 'Wallet Cash Approval Request',
        approverName: approver.UserName || '',
        memberName: requesterName,
        summaryLines: [
          `${requesterName} paid you Rs. ${amountLabel} by CASH, UPI, or CARD and requested wallet credit.`,
        ],
        detailsRows: [
          { label: 'Member', value: requesterName },
          ...(requester.PhoneNumber ? [{ label: 'Phone', value: String(requester.PhoneNumber) }] : []),
          { label: 'Amount', value: `Rs. ${amountLabel}` },
        ],
        expiresText: 'Tap Approve to credit their Wellness Valley wallet or Reject to decline.',
        referenceId: pending.Id,
      },
    });
  } catch (err) {
    logger.warn('[wallet] cash approval resend failed', {
      requesterId: identity.userId,
      requestId: pending.Id,
      message: err?.message,
    });
    throw new ValidationError(502, 'Could not resend the approval email. Try again.');
  }

  await walletRepo.markOtpEmailSent(pending.Id);
  const refreshed = await walletRepo.findPendingByRequesterId(identity.userId);
  logger.info('[wallet] cash approval resent', {
    requesterId: identity.userId,
    requestId: pending.Id,
  });

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        pendingRequest: toPublicCashRequest(refreshed || pending, {
          approverName: approver.UserName || null,
          approverEmail: approver.Email,
        }),
        approvalMode: 'email_action',
        message: 'Approval email sent again.',
      },
    },
  };
}
