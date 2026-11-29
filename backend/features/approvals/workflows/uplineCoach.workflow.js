/**
 * Centralized approval workflow: member onboarding / reactivation upline coach link.
 */
import { registerApprovalWorkflow } from '../domain/workflowRegistry.js';

export const APPROVAL_TYPE_UPLINE_COACH = 'upline_coach';

export function registerUplineCoachWorkflow() {
  return registerApprovalWorkflow(APPROVAL_TYPE_UPLINE_COACH, {
    label: 'Coach Link Request',
    defaultExpiresInMs: 24 * 60 * 60 * 1000,
    allowMultiplePending: false,
    async onApprove({ request, metadata }) {
      const { completeUplineCoachApproval } = await import(
        '../../upline/uplineApproval.service.js'
      );
      return completeUplineCoachApproval({
        requestId: metadata?.legacyRequestId ?? request.entityId ?? null,
        requesterId: request.requesterUserId,
        uplineCoachId: request.approverUserId,
      });
    },
    async onReject({ request, metadata }) {
      const { rejectUplineCoachApproval } = await import(
        '../../upline/uplineApproval.service.js'
      );
      await rejectUplineCoachApproval({
        requestId: metadata?.legacyRequestId ?? request.entityId ?? null,
        requesterId: request.requesterUserId,
      });
      return { memberName: request.requesterName || 'Member' };
    },
    async onCancel({ request, metadata }) {
      const { getMysqlClient } = await import('../../../utils/mysqlClient.js');
      const { nowUtc } = await import('../../../shared/lib/datetime/index.js');
      const db = getMysqlClient();
      const legacyId = metadata?.legacyRequestId ?? request.entityId;
      if (legacyId != null && Number.isFinite(Number(legacyId))) {
        await db
          .from('approval_requests_table')
          .update({ Status: 'cancelled', ProcessedAt: nowUtc() })
          .eq('Id', Number(legacyId))
          .eq('Status', 'pending');
      }
    },
  });
}
