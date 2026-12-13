/**
 * Centralized approval action endpoint.
 * GET or POST /api/approvals/action?token=<signed_token>
 * Processes Approve / Reject clicks securely without requiring OTP.
 */
import { applyCors } from '../../../shared/lib/handler.js';
import { handleApprovalActionHttpRequest } from '../../../features/approvals/approval.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const result = await handleApprovalActionHttpRequest(req);
  if (result.wantsJson) {
    return res.status(result.httpStatus).json(result.body);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.status(result.httpStatus).send(result.html);
}
