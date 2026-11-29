/**
 * Run: node --test backend/features/approvals/__tests__/approval.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_ACTIONS,
  buildApprovalActionUrls,
  generateApprovalNonce,
  hashApprovalNonce,
  matchesStoredNonceHash,
  signApprovalToken,
  validateApproverAuthorization,
  verifyApprovalToken,
} from '../domain/approval.rules.js';

const ENV = {
  APPROVAL_TOKEN_SECRET: 'central-test-secret',
  APPROVAL_ACTION_BASE_URL: 'https://api.wellnessvalley.in',
};

describe('approval.rules', () => {
  it('mints unique Approve and Reject URLs sharing a single-use nonce hash', () => {
    const nonce = generateApprovalNonce();
    const tokenHash = hashApprovalNonce(nonce);
    assert.equal(matchesStoredNonceHash(tokenHash, nonce), true);
    assert.equal(matchesStoredNonceHash(tokenHash, `${nonce}x`), false);

    const expMs = Date.now() + 3600_000;
    const urls = buildApprovalActionUrls({
      requestId: 'req-123',
      approvalType: 'profile_change',
      entityId: '77',
      nonce,
      approverUserId: 10,
      approverEmail: 'coach@wellnessvalley.in',
      expiresAtMs: expMs,
      env: ENV,
    });

    assert.match(urls.approveUrl, /^https:\/\/api\.wellnessvalley\.in\/api\/approvals\/action\?token=/);
    assert.match(urls.rejectUrl, /^https:\/\/api\.wellnessvalley\.in\/api\/approvals\/action\?token=/);

    const approveVerified = verifyApprovalToken(urls.approveToken, ENV);
    assert.equal(approveVerified.ok, true);
    assert.equal(approveVerified.payload.action, APPROVAL_ACTIONS.APPROVE);
    assert.equal(approveVerified.payload.requestId, 'req-123');
    assert.equal(approveVerified.payload.approvalType, 'profile_change');
    assert.equal(approveVerified.payload.approverUserId, 10);
    assert.equal(approveVerified.payload.approverEmail, 'coach@wellnessvalley.in');

    const rejectVerified = verifyApprovalToken(urls.rejectToken, ENV);
    assert.equal(rejectVerified.ok, true);
    assert.equal(rejectVerified.payload.action, APPROVAL_ACTIONS.REJECT);
    assert.equal(rejectVerified.payload.nonce, nonce);
  });

  it('rejects tampered and expired tokens cleanly', () => {
    const token = signApprovalToken({
      requestId: 'req-9',
      approvalType: 'wallet_cash',
      nonce: generateApprovalNonce(),
      action: APPROVAL_ACTIONS.APPROVE,
      approverUserId: 5,
      approverEmail: 'lead@example.com',
      expMs: 1_000_000,
    }, ENV);

    const tampered = `${token.slice(0, -4)}AAAA`;
    assert.deepEqual(verifyApprovalToken(tampered, ENV, 500_000), { ok: false, reason: 'invalid' });
    assert.deepEqual(verifyApprovalToken(token, { APPROVAL_TOKEN_SECRET: 'wrong' }, 500_000), { ok: false, reason: 'invalid' });

    const expired = verifyApprovalToken(token, ENV, 2_000_000);
    assert.equal(expired.ok, false);
    assert.equal(expired.reason, 'expired');
    assert.equal(expired.payload.requestId, 'req-9');
  });

  it('enforces server-side approver authorization and blocks self-approval', () => {
    const nonce = generateApprovalNonce();
    const request = {
      id: 'req-1',
      requesterUserId: 50,
      approverUserId: 88,
      approverEmail: 'coach@example.com',
      tokenHash: hashApprovalNonce(nonce),
    };

    const validOk = validateApproverAuthorization({
      request,
      tokenPayload: { nonce, approverUserId: 88, approverEmail: 'coach@example.com' },
    });
    assert.equal(validOk.authorized, true);

    const wrongApprover = validateApproverAuthorization({
      request,
      tokenPayload: { nonce, approverUserId: 99, approverEmail: 'coach@example.com' },
    });
    assert.equal(wrongApprover.authorized, false);

    const wrongEmail = validateApproverAuthorization({
      request,
      tokenPayload: { nonce, approverUserId: 88, approverEmail: 'attacker@example.com' },
    });
    assert.equal(wrongEmail.authorized, false);

    const badActor = validateApproverAuthorization({
      request,
      tokenPayload: { nonce, approverUserId: 88, approverEmail: 'coach@example.com' },
      actor: { userId: 777, email: 'other@example.com' },
    });
    assert.equal(badActor.authorized, false);

    const selfReq = {
      ...request,
      requesterUserId: 88,
    };
    const selfBlocked = validateApproverAuthorization({
      request: selfReq,
      tokenPayload: { nonce, approverUserId: 88, approverEmail: 'coach@example.com' },
    });
    assert.equal(selfBlocked.authorized, false);

    const selfAllowed = validateApproverAuthorization({
      request: selfReq,
      tokenPayload: { nonce, approverUserId: 88, approverEmail: 'coach@example.com' },
      allowSelfApproval: true,
    });
    assert.equal(selfAllowed.authorized, true);
  });
});
