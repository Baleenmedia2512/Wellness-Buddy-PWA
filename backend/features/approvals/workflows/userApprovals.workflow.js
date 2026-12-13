/**
 * Centralized approval workflow: gated profile edits, height change, Community ID,
 * and Community Position coach/sponsor approvals.
 */
import { registerApprovalWorkflow } from '../domain/workflowRegistry.js';

export const APPROVAL_TYPE_PROFILE_CHANGE = 'profile_change';
export const APPROVAL_TYPE_HEIGHT_CHANGE = 'height_change';
export const APPROVAL_TYPE_COMMUNITY_ID = 'community_id';
export const APPROVAL_TYPE_COMMUNITY_POSITION = 'community_position';
export const APPROVAL_TYPE_EMAIL_CHANGE = 'email_change';

export function registerUserApprovalWorkflows() {
  registerApprovalWorkflow(APPROVAL_TYPE_PROFILE_CHANGE, {
    label: 'Profile Change Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    // Coaches often have CoachId = self (legacy OTP emailed the same inbox).
    allowSelfApproval: true,
    async onApprove({ request, metadata }) {
      const { applyApprovedProfileChange } = await import('../../user/profileChange.service.js');
      return applyApprovedProfileChange({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
        email: request.requesterEmail || null,
        appVersion: metadata?.appVersion ?? null,
        pendingPayloadFallback: metadata?.pendingPayload || null,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectPendingProfileChange } = await import('../../user/profileChange.service.js');
      return rejectPendingProfileChange({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
      });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_HEIGHT_CHANGE, {
    label: 'Height Update Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    allowSelfApproval: true,
    async onApprove({ request, requestDetails }) {
      const { applyApprovedHeightChange } = await import('../../user/heightChange.service.js');
      return applyApprovedHeightChange({
        userId: request.requesterUserId,
        email: request.requesterEmail,
        newHeightCm: requestDetails?.newHeightCm,
      });
    },
    async onReject({ request }) {
      const { rejectPendingHeightChange } = await import('../../user/heightChange.service.js');
      return rejectPendingHeightChange({ userId: request.requesterUserId });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_COMMUNITY_ID, {
    label: 'Community ID Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    async onApprove({ request, metadata }) {
      const { applyApprovedCommunityId } = await import('../../user/communityIdApproval.service.js');
      return applyApprovedCommunityId({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectPendingCommunityId } = await import('../../user/communityIdApproval.service.js');
      return rejectPendingCommunityId({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
      });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_EMAIL_CHANGE, {
    label: 'Email Change Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    allowSelfApproval: true,
    async onApprove({ request, requestDetails }) {
      const { applyApprovedEmailChange } = await import('../../user/onboarding-email.service.js');
      return applyApprovedEmailChange({
        requesterId: request.requesterUserId,
        newEmail: requestDetails?.newEmail,
      });
    },
    async onReject({ request }) {
      const { rejectPendingEmailChange } = await import('../../user/onboarding-email.service.js');
      return rejectPendingEmailChange({ requesterId: request.requesterUserId });
    },
  });

  registerApprovalWorkflow(APPROVAL_TYPE_COMMUNITY_POSITION, {
    label: 'Community Position Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    allowSelfApproval: true,
    async onApprove({ request, metadata }) {
      const { applyApprovedCommunityPosition } = await import('../../user/communityPosition.service.js');
      return applyApprovedCommunityPosition({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectPendingCommunityPosition } = await import('../../user/communityPosition.service.js');
      return rejectPendingCommunityPosition({
        requesterId: request.requesterUserId,
        requestRowId: metadata?.legacyRequestId ?? request.entityId ?? null,
      });
    },
  });
}
