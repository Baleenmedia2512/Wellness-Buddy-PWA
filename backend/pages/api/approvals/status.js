/**
 * GET /api/approvals/status
 * Query the current status of a centralized approval request by `requestId`,
 * or by `approvalType` + (`entityId` / `requesterUserId`).
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { getApprovalStatus } from '../../../features/approvals/approval.service.js';
import { APPROVAL_STATUSES } from '../../../features/approvals/domain/approval.rules.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') return methodNotAllowed(res);
  res.setHeader('Cache-Control', 'no-store');

  return runService(res, async () => {
    const requestId = req.query?.requestId ? String(req.query.requestId).trim() : null;
    const approvalType = req.query?.approvalType ? String(req.query.approvalType).trim() : null;
    const entityId = req.query?.entityId != null && String(req.query.entityId).trim() !== ''
      ? String(req.query.entityId).trim()
      : null;
    const requesterUserId = req.query?.requesterUserId ?? req.query?.userId ?? null;

    if (!requestId && !approvalType) {
      return {
        httpStatus: 400,
        body: { success: false, message: 'requestId or approvalType is required' },
      };
    }

    const row = await getApprovalStatus({
      requestId,
      approvalType,
      entityId,
      requesterUserId,
    });

    if (!row) {
      return {
        httpStatus: 200,
        body: { success: true, found: false, approval: null },
      };
    }

    const expired = row.status === APPROVAL_STATUSES.PENDING
      && row.expiresAt
      && Date.now() > new Date(row.expiresAt).getTime();

    return {
      httpStatus: 200,
      body: {
        success: true,
        found: true,
        approval: {
          id: row.id,
          approvalType: row.approvalType,
          entityId: row.entityId,
          requesterUserId: row.requesterUserId,
          requesterName: row.requesterName,
          approverUserId: row.approverUserId,
          approverName: row.approverName,
          status: expired ? APPROVAL_STATUSES.EXPIRED : row.status,
          expiresAt: row.expiresAt,
          decidedAction: row.decidedAction,
          decidedAt: row.decidedAt,
          decidedByName: row.decidedByName,
          requestDetails: row.requestDetails,
          createdAt: row.createdAt,
        },
      },
    };
  });
}
