/**
 * Run: node --test backend/features/approvals/__tests__/approval.service.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createApprovalService } from '../approval.service.js';
import { createWorkflowRegistry } from '../domain/workflowRegistry.js';

function createMemoryApprovalRepo() {
  const requests = new Map();
  const history = [];

  return {
    requests,
    history,
    async createRequest(row) {
      const saved = {
        ...row,
        expiresAt: row.expiresAt instanceof Date ? row.expiresAt.toISOString() : row.expiresAt,
        createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
        updatedAt: (row.updatedAt || row.createdAt) instanceof Date
          ? (row.updatedAt || row.createdAt).toISOString()
          : (row.updatedAt || row.createdAt),
        decidedByUserId: null,
        decidedByEmail: null,
        decidedByName: null,
        decidedAction: null,
        decisionReason: null,
        decidedAt: null,
      };
      requests.set(saved.id, saved);
      return { ...saved };
    },
    async findRequestById(id) {
      const row = requests.get(String(id));
      return row ? { ...row } : null;
    },
    async findPendingRequests({ approvalType, entityId = null, requesterUserId = null }) {
      return [...requests.values()]
        .filter((r) => (
          r.approvalType === approvalType
          && r.status === 'pending'
          && (entityId == null || r.entityId === String(entityId))
          && (requesterUserId == null || Number(r.requesterUserId) === Number(requesterUserId))
        ))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    },
    async findLatestRequest({ approvalType, entityId = null, requesterUserId = null, status = null }) {
      const matches = [...requests.values()]
        .filter((r) => (
          r.approvalType === approvalType
          && (entityId == null || r.entityId === String(entityId))
          && (requesterUserId == null || Number(r.requesterUserId) === Number(requesterUserId))
          && (!status || r.status === status)
        ))
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return matches[0] ? { ...matches[0] } : null;
    },
    async claimPendingRequestForDecision({
      requestId,
      tokenHash,
      newStatus,
      decidedByUserId,
      decidedByEmail,
      decidedByName,
      decidedAction,
      decisionReason,
      decidedAt,
    }) {
      const row = requests.get(String(requestId));
      if (!row || row.status !== 'pending' || row.tokenHash !== tokenHash) {
        return { claimed: false, request: row ? { ...row } : null };
      }
      const iso = decidedAt instanceof Date ? decidedAt.toISOString() : decidedAt;
      Object.assign(row, {
        status: newStatus,
        tokenHash: null,
        decidedByUserId,
        decidedByEmail,
        decidedByName,
        decidedAction,
        decisionReason,
        decidedAt: iso,
        updatedAt: iso,
      });
      return { claimed: true, request: { ...row } };
    },
    async updatePendingRequestToken({ requestId, tokenHash, expiresAt, metadata, updatedAt }) {
      const row = requests.get(String(requestId));
      if (!row || row.status !== 'pending') return null;
      row.tokenHash = tokenHash;
      row.expiresAt = expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt;
      if (metadata !== undefined) row.metadata = metadata;
      row.updatedAt = updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt;
      return { ...row };
    },
    async markRequestCancelled({ requestId, cancelledAt, actorUserId, actorEmail, actorName, reason }) {
      const row = requests.get(String(requestId));
      if (!row || row.status !== 'pending') return { updated: false, request: row ? { ...row } : null };
      const iso = cancelledAt instanceof Date ? cancelledAt.toISOString() : cancelledAt;
      Object.assign(row, {
        status: 'cancelled',
        tokenHash: null,
        decidedByUserId: actorUserId,
        decidedByEmail: actorEmail,
        decidedByName: actorName,
        decidedAction: 'cancel',
        decisionReason: reason,
        decidedAt: iso,
        updatedAt: iso,
      });
      return { updated: true, request: { ...row } };
    },
    async markRequestExpired({ requestId, expiredAt }) {
      const row = requests.get(String(requestId));
      if (!row || row.status !== 'pending') return { updated: false, request: row ? { ...row } : null };
      const iso = expiredAt instanceof Date ? expiredAt.toISOString() : expiredAt;
      Object.assign(row, { status: 'expired', tokenHash: null, updatedAt: iso });
      return { updated: true, request: { ...row } };
    },
    async resolvePendingFromLegacy({
      approvalType,
      entityId = null,
      requesterUserId = null,
      newStatus,
      decidedAction,
      actorUserId = null,
      actorEmail = null,
      actorName = null,
      reason = null,
      decidedAt = new Date(),
    }) {
      const pending = await this.findPendingRequests({ approvalType, entityId, requesterUserId });
      const iso = decidedAt instanceof Date ? decidedAt.toISOString() : decidedAt;
      return pending.map((prev) => {
        const current = requests.get(prev.id);
        Object.assign(current, {
          status: newStatus,
          tokenHash: null,
          decidedByUserId: actorUserId,
          decidedByEmail: actorEmail,
          decidedByName: actorName,
          decidedAction,
          decisionReason: reason,
          decidedAt: iso,
          updatedAt: iso,
        });
        return { previous: prev, current: { ...current } };
      });
    },
    async appendHistory(entry) {
      history.push({
        id: history.length + 1,
        ...entry,
        createdAt: entry.createdAt instanceof Date ? entry.createdAt.toISOString() : entry.createdAt,
      });
      return true;
    },
    async listHistory(filters = {}) {
      return history
        .filter((h) => (
          (!filters.requestId || h.requestId === filters.requestId)
          && (!filters.approvalType || h.approvalType === filters.approvalType)
          && (!filters.requesterUserId || Number(h.requesterUserId) === Number(filters.requesterUserId))
        ))
        .slice()
        .reverse();
    },
  };
}

describe('centralized approval service', () => {
  const ENV = {
    APPROVAL_TOKEN_SECRET: 'svc-test-secret',
    APPROVAL_ACTION_BASE_URL: 'https://wellnessvalley.in',
  };

  it('handles configurable workflows, emails Approve/Reject buttons, executes Approve once, and logs history', async () => {
    const repo = createMemoryApprovalRepo();
    const sentMails = [];
    const registry = createWorkflowRegistry();
    let clock = 1_700_000_000_000;
    let approvedCalls = 0;

    registry.register('leave_request', {
      label: 'Coach Leave Request',
      onApprove: async ({ request }) => {
        approvedCalls += 1;
        return { memberName: request.requesterName, detail: `Approved leave ${request.entityId}` };
      },
      onReject: async () => {
        throw new Error('should not be called');
      },
    });

    const service = createApprovalService({
      repo,
      sendMail: async (mail) => { sentMails.push(mail); },
      workflowRegistry: registry,
      env: ENV,
      now: () => clock,
    });

    const created = await service.requestApproval({
      approvalType: 'leave_request',
      entityId: 'LV-99',
      requesterUserId: 101,
      requesterName: 'Adithya',
      requesterEmail: 'adithya@example.com',
      approverUserId: 202,
      approverEmail: 'coach@example.com',
      approverName: 'Coach Priya',
      requestDetails: { days: 2, reason: 'Family event' },
      detailsRows: [{ label: 'Days', value: '2' }],
    });

    assert.equal(sentMails.length, 1);
    assert.match(sentMails[0].html, />Approve</);
    assert.match(sentMails[0].html, />Reject</);
    assert.match(sentMails[0].html, /token=/);

    clock += 5000;
    const approveToken = new URL(created.approveUrl).searchParams.get('token');
    const firstResult = await service.processApprovalDecision({ rawToken: approveToken });
    assert.equal(firstResult.httpStatus, 200);
    assert.equal(firstResult.resultStatus, 'approved');
    assert.equal(approvedCalls, 1);

    // Duplicate click prevention (Approve again or Reject after Approve)
    const duplicateApprove = await service.processApprovalDecision({ rawToken: approveToken });
    assert.equal(duplicateApprove.resultStatus, 'already_approved');
    assert.equal(approvedCalls, 1);

    const rejectToken = new URL(created.rejectUrl).searchParams.get('token');
    const lateReject = await service.processApprovalDecision({ rawToken: rejectToken });
    assert.equal(lateReject.resultStatus, 'already_approved');
    assert.equal(approvedCalls, 1);

    const history = await service.getApprovalHistory({ requestId: created.requestId });
    assert.equal(history.length, 2);
    assert.equal(history[0].action, 'approved');
    assert.equal(history[0].actorEmail, 'coach@example.com');
    assert.equal(history[1].action, 'requested');
    assert.deepEqual(history[0].requestDetails, { days: 2, reason: 'Family event' });
  });

  it('processes Reject without OTP, invokes onReject, and blocks unauthorized approvers', async () => {
    const repo = createMemoryApprovalRepo();
    const registry = createWorkflowRegistry();
    let allow = true;
    let rejectCount = 0;

    registry.register('payout_review', {
      label: 'Payout Review',
      authorizeApprover: async () => (allow ? { authorized: true } : { authorized: false, reason: 'Coach unassigned' }),
      onReject: async ({ decisionReason }) => {
        rejectCount += 1;
        return { detail: `Declined (${decisionReason || 'no note'})` };
      },
    });

    const service = createApprovalService({
      repo,
      sendMail: async () => {},
      workflowRegistry: registry,
      env: ENV,
    });

    const req = await service.requestApproval({
      approvalType: 'payout_review',
      entityId: 'PAY-1',
      requesterUserId: 11,
      requesterName: 'Balaji',
      approverUserId: 22,
      approverEmail: 'lead@example.com',
      approverName: 'Coach Sam',
      requestDetails: { amount: 500 },
    });

    // Server-side authorization failure blocks action & logs unauthorized_attempt
    allow = false;
    const rejectToken = new URL(req.rejectUrl).searchParams.get('token');
    const blocked = await service.processApprovalDecision({ rawToken: rejectToken });
    assert.equal(blocked.httpStatus, 403);
    assert.equal(blocked.resultStatus, 'unauthorized');
    assert.equal(rejectCount, 0);

    // Authorized reject succeeds
    allow = true;
    const rejected = await service.processApprovalDecision({
      rawToken: rejectToken,
      decisionReason: 'Receipt unclear',
    });
    assert.equal(rejected.httpStatus, 200);
    assert.equal(rejected.resultStatus, 'rejected');
    assert.equal(rejectCount, 1);

    const history = await service.getApprovalHistory({ requestId: req.requestId });
    assert.equal(history[0].action, 'rejected');
    assert.equal(history[1].action, 'unauthorized_attempt');
  });

  it('invalidates superseded tokens on resend/new request and enforces expiry', async () => {
    const repo = createMemoryApprovalRepo();
    const registry = createWorkflowRegistry();
    let clock = 1_700_000_000_000;
    let approveCalls = 0;

    registry.register('height_change', {
      label: 'Height Update',
      onApprove: async () => {
        approveCalls += 1;
        return { detail: 'Updated' };
      },
    });

    const service = createApprovalService({
      repo,
      sendMail: async () => {},
      workflowRegistry: registry,
      env: ENV,
      now: () => clock,
    });

    const first = await service.requestApproval({
      approvalType: 'height_change',
      requesterUserId: 7,
      requesterName: 'Sita',
      approverUserId: 8,
      approverEmail: 'coach@example.com',
      expiresInMs: 60_000,
    });

    const oldToken = new URL(first.approveUrl).searchParams.get('token');
    const resent = await service.resendApproval({ requestId: first.requestId, expiresInMs: 60_000 });
    const newToken = new URL(resent.approveUrl).searchParams.get('token');

    // Old link rotated out -> rejected as unauthorized/superseded
    const staleAttempt = await service.processApprovalDecision({ rawToken: oldToken });
    assert.equal(staleAttempt.httpStatus, 403);
    assert.equal(staleAttempt.resultStatus, 'unauthorized');
    assert.equal(approveCalls, 0);

    // Advance past expiry -> expired (410)
    clock += 120_000;
    const expiredAttempt = await service.processApprovalDecision({ rawToken: newToken });
    assert.equal(expiredAttempt.httpStatus, 410);
    assert.equal(expiredAttempt.resultStatus, 'expired');
    assert.equal(approveCalls, 0);
  });

  it('returns HTML confirmation or JSON payload from handleActionHttpRequest', async () => {
    const repo = createMemoryApprovalRepo();
    const registry = createWorkflowRegistry();
    registry.register('centre_registration', {
      label: 'Nutrition Centre Registration',
      onApprove: async () => ({ memberName: 'Deepak', detail: 'Ready to register.' }),
    });

    const service = createApprovalService({
      repo,
      sendMail: async () => {},
      workflowRegistry: registry,
      env: ENV,
    });

    const created = await service.requestApproval({
      approvalType: 'centre_registration',
      requesterUserId: 30,
      requesterName: 'Deepak',
      approverUserId: 40,
      approverEmail: 'sponsor@example.com',
    });

    const token = new URL(created.approveUrl).searchParams.get('token');
    const htmlRes = await service.handleActionHttpRequest({
      method: 'GET',
      query: { token },
      headers: {},
    });
    assert.equal(htmlRes.httpStatus, 200);
    assert.equal(htmlRes.wantsJson, false);
    assert.match(htmlRes.html, /Nutrition Centre Registration Approved/);

    const jsonDupRes = await service.handleActionHttpRequest({
      method: 'POST',
      body: { token },
      query: { format: 'json' },
      headers: { accept: 'application/json' },
    });
    assert.equal(jsonDupRes.httpStatus, 200);
    assert.equal(jsonDupRes.wantsJson, true);
    assert.equal(jsonDupRes.body.status, 'already_approved');
  });

  it('allows self-approval when the workflow opts in (coach CoachId = self)', async () => {
    const repo = createMemoryApprovalRepo();
    const registry = createWorkflowRegistry();
    let approved = 0;
    registry.register('profile_change', {
      label: 'Profile Change Request',
      allowSelfApproval: true,
      onApprove: async () => {
        approved += 1;
        return { detail: 'Applied' };
      },
    });
    registry.register('blocked_self', {
      label: 'Blocked Self',
      allowSelfApproval: false,
    });

    const service = createApprovalService({
      repo,
      sendMail: async () => {},
      workflowRegistry: registry,
      env: ENV,
    });

    await assert.rejects(
      () => service.requestApproval({
        approvalType: 'blocked_self',
        requesterUserId: 922024,
        approverUserId: 922024,
        approverEmail: 'self@example.com',
      }),
      /own approver/i,
    );

    const created = await service.requestApproval({
      approvalType: 'profile_change',
      requesterUserId: 922024,
      requesterName: 'Self Coach',
      approverUserId: 922024,
      approverEmail: 'self@example.com',
      requestDetails: { changedFields: ['Community ID'] },
    });
    assert.equal(created.status, 'pending');

    const token = new URL(created.approveUrl).searchParams.get('token');
    const result = await service.processApprovalDecision({ rawToken: token });
    assert.equal(result.resultStatus, 'approved');
    assert.equal(approved, 1);
  });
});
