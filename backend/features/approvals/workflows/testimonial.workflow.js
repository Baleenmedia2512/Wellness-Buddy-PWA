/**
 * Centralized approval workflow: transformation testimonial photo/video approval.
 */
import { registerApprovalWorkflow } from '../domain/workflowRegistry.js';
import { isSelfApprovalAllowed } from '../../testimonials/domain/otpRecipient.rules.js';

export const APPROVAL_TYPE_TESTIMONIAL = 'testimonial';

export function registerTestimonialWorkflow() {
  return registerApprovalWorkflow(APPROVAL_TYPE_TESTIMONIAL, {
    label: 'Transformation Story',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: true,
    // Dev/test only: production never allows a member to approve their own transformation.
    allowSelfApproval: isSelfApprovalAllowed(),
    async authorizeApprover({ request, actor }) {
      const { findCoachIdForUser, findById, findByUserId } = await import(
        '../../testimonials/testimonials.repository.js'
      );
      const userId = request.requesterUserId;
      const entityId = request.entityId;
      const row = (entityId ? await findById(entityId) : null) || (userId ? await findByUserId(userId) : null);
      if (!row) {
        return { authorized: false, reason: 'Transformation record was not found.' };
      }
      const userCoach = await findCoachIdForUser(row.user_id).catch(() => null);
      // team_table is the source of truth for coach linkage; testimonials_table.coach_id is a copy that can go stale.
      const expectedCoachId = Number(userCoach?.coachId || row.coach_id || request.approverUserId);
      if (
        actor?.userId != null
        && Number.isFinite(expectedCoachId)
        && expectedCoachId > 0
        && Number(actor.userId) !== expectedCoachId
      ) {
        return { authorized: false, reason: 'Only the assigned coach can approve or reject this transformation.' };
      }
      return { authorized: true };
    },
    async onApprove({ request, metadata, requestDetails }) {
      const { applyTestimonialCoachDecisionByContext } = await import(
        '../../testimonials/testimonials.service.js'
      );
      return applyTestimonialCoachDecisionByContext({
        userId: request.requesterUserId,
        testimonialId: request.entityId || metadata?.testimonialId,
        channel: metadata?.channel || requestDetails?.channel || 'unified',
        action: 'approve',
      });
    },
    async onReject({ request, metadata, requestDetails }) {
      const { applyTestimonialCoachDecisionByContext } = await import(
        '../../testimonials/testimonials.service.js'
      );
      return applyTestimonialCoachDecisionByContext({
        userId: request.requesterUserId,
        testimonialId: request.entityId || metadata?.testimonialId,
        channel: metadata?.channel || requestDetails?.channel || 'unified',
        action: 'reject',
      });
    },
  });
}
