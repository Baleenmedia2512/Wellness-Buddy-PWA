/**
 * Centralized approval workflows: Good Habits (Task by Coach),
 * Nutrition Centre Registration, and Wallet Cash Request.
 */
import { registerApprovalWorkflow } from '../domain/workflowRegistry.js';

export const APPROVAL_TYPE_GOOD_HABIT = 'good_habit';
export const APPROVAL_TYPE_GOOD_HABIT_REJECT = 'good_habit_reject';
export const APPROVAL_TYPE_CENTRE_REGISTRATION = 'centre_registration';
export const APPROVAL_TYPE_WALLET_CASH = 'wallet_cash';

export function registerOperationalApprovalWorkflows() {
  registerApprovalWorkflow(APPROVAL_TYPE_GOOD_HABIT, {
    label: 'Task by Coach Verification',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: true,
    async onApprove({ request, metadata }) {
      const { applyApprovedGoodHabit } = await import('../../good-habits/api/otp.handler.js');
      return applyApprovedGoodHabit({
        userId: request.requesterUserId,
        otpKey: metadata?.otpKey || request.entityId,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectPendingGoodHabit } = await import('../../good-habits/api/otp.handler.js');
      return rejectPendingGoodHabit({
        userId: request.requesterUserId,
        otpKey: metadata?.otpKey || request.entityId,
      });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_GOOD_HABIT_REJECT, {
    label: 'Task by Coach Review',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: true,
    async onApprove({ request }) {
      return { memberName: request.requesterName || 'Member', detail: 'Task kept as verified.' };
    },
    async onReject({ request, metadata }) {
      const { rejectHabitByIdFromApproval } = await import(
        '../../good-habits/api/coach-reject.service.js'
      );
      return rejectHabitByIdFromApproval({
        habitId: metadata?.habitId || request.entityId,
        userId: request.requesterUserId,
      });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_CENTRE_REGISTRATION, {
    label: 'Nutrition Centre Registration',
    defaultExpiresInMs: 30 * 60 * 1000,
    allowMultiplePending: false,
    // Coaches often have CoachId = self; legacy OTP emailed the same inbox.
    allowSelfApproval: true,
    async onApprove({ request }) {
      const { applyApprovedCentreRegistration } = await import(
        '../../nutrition-centers/centre-approval.service.js'
      );
      return applyApprovedCentreRegistration({ userId: request.requesterUserId });
    },
    async onReject({ request }) {
      const { rejectPendingCentreRegistration } = await import(
        '../../nutrition-centers/centre-approval.service.js'
      );
      return rejectPendingCentreRegistration({ userId: request.requesterUserId });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_WALLET_CASH, {
    label: 'Wallet Cash Request',
    defaultExpiresInMs: 30 * 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    async onApprove({ request, metadata, requestDetails }) {
      const { applyApprovedWalletCash } = await import('../../wallet/api/verify-otp.handler.js');
      return applyApprovedWalletCash({
        requestId: metadata?.legacyRequestId ?? request.entityId,
        requesterId: request.requesterUserId,
        amount: requestDetails?.amount ?? metadata?.amount,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectPendingWalletCash } = await import('../../wallet/api/verify-otp.handler.js');
      return rejectPendingWalletCash({
        requestId: metadata?.legacyRequestId ?? request.entityId,
        requesterId: request.requesterUserId,
      });
    },
  });
}
