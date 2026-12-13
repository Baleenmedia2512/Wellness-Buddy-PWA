/**
 * Run: node --test backend/features/testimonials/__tests__/coachDecision.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COACH_REJECTED_MARKER,
  buildCoachDecisionUrls,
  generateDecisionNonce,
  hashDecisionNonce,
  isDecisionTokenHash,
  isPendingDecisionHash,
  isRejectedDecisionHash,
  renderCoachDecisionHtml,
  signCoachDecisionToken,
  verifyCoachDecisionToken,
} from '../domain/coachDecision.rules.js';

const ENV = {
  TESTIMONIAL_DECISION_SECRET: 'test-secret-key',
  PUBLIC_API_BASE_URL: 'https://api.example.com',
};

describe('coachDecision.rules', () => {
  it('signs and verifies single-use Approve and Reject URLs', () => {
    const nonce = generateDecisionNonce();
    const hash = hashDecisionNonce(nonce);
    assert.equal(isDecisionTokenHash(hash), true);
    assert.equal(isPendingDecisionHash(hash), true);
    assert.equal(isRejectedDecisionHash(hash), false);
    assert.equal(isRejectedDecisionHash(COACH_REJECTED_MARKER), true);
    assert.equal(isPendingDecisionHash(COACH_REJECTED_MARKER), false);

    const exp = Date.now() + 60_000;
    const { approveUrl, rejectUrl } = buildCoachDecisionUrls({
      userId: 42,
      testimonialId: 105,
      nonce,
      channel: 'unified',
      expiresAtMs: exp,
      env: ENV,
    });

    assert.match(approveUrl, /^https:\/\/api\.example\.com\/api\/testimonials\/coach-decision\?token=/);
    assert.match(rejectUrl, /^https:\/\/api\.example\.com\/api\/testimonials\/coach-decision\?token=/);

    const approveToken = new URL(approveUrl).searchParams.get('token');
    const rejectToken = new URL(rejectUrl).searchParams.get('token');

    const appVerified = verifyCoachDecisionToken(approveToken, ENV);
    assert.equal(appVerified.valid, true);
    assert.equal(appVerified.payload.action, 'approve');
    assert.equal(appVerified.payload.userId, 42);
    assert.equal(appVerified.payload.testimonialId, 105);
    assert.equal(appVerified.payload.nonce, nonce);

    const rejVerified = verifyCoachDecisionToken(rejectToken, ENV);
    assert.equal(rejVerified.valid, true);
    assert.equal(rejVerified.payload.action, 'reject');
    assert.equal(hashDecisionNonce(rejVerified.payload.nonce), hash);
  });

  it('rejects tampered and expired tokens', () => {
    const nonce = generateDecisionNonce();
    const token = signCoachDecisionToken(
      { userId: 1, testimonialId: 2, nonce, action: 'approve', channel: 'photo', expMs: 1_000_000 },
      ENV,
    );
    const tampered = `${token.slice(0, -4)}xxxx`;
    assert.deepEqual(verifyCoachDecisionToken(tampered, ENV, 500_000), { valid: false, reason: 'invalid' });

    const expired = verifyCoachDecisionToken(token, ENV, 2_000_000);
    assert.equal(expired.valid, false);
    assert.equal(expired.reason, 'expired');
  });

  it('renders clear HTML responses for approved and rejected states', () => {
    const approvedHtml = renderCoachDecisionHtml({ resultStatus: 'approved', memberName: 'Balaji' });
    assert.match(approvedHtml, /Approved/);
    assert.match(approvedHtml, /Balaji/);

    const rejectedHtml = renderCoachDecisionHtml({ resultStatus: 'rejected', memberName: 'Balaji' });
    assert.match(rejectedHtml, /Rejected/);
    assert.match(rejectedHtml, /not accepted by coach/i);
  });
});
