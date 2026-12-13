/**
 * GET /api/approvals/history
 * Returns immutable approval audit trail entries (approver, action, timestamp, request details).
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { getApprovalHistory } from '../../../features/approvals/approval.service.js';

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
    const approverUserId = req.query?.approverUserId ?? null;
    const limit = req.query?.limit ? Number(req.query.limit) : 50;

    if (!requestId && !approvalType && !requesterUserId && !approverUserId) {
      return {
        httpStatus: 400,
        body: {
          success: false,
          message: 'Provide at least one filter (requestId, approvalType, requesterUserId, or approverUserId)',
        },
      };
    }

    const history = await getApprovalHistory({
      requestId,
      approvalType,
      entityId,
      requesterUserId,
      approverUserId,
      limit,
    });

    return {
      httpStatus: 200,
      body: {
        success: true,
        count: history.length,
        history,
      },
    };
  });
}
