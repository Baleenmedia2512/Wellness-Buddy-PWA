/**
 * Legacy v1 coach decision helpers for testimonials — delegates non-v1 primitives
 * (nonce generation, hashing, HTML confirmation rendering, URL base resolution)
 * to the centralized approvals rules to maintain DRYness while preserving
 * compatibility with existing in-flight v1 tokens and unit tests.
 */
import crypto from 'crypto';
import {
  generateApprovalNonce,
  hashApprovalNonce,
  resolveApprovalBaseUrl,
} from '../../approvals/domain/approval.rules.js';
import { renderApprovalResultHtml } from '../../approvals/domain/approvalEmail.rules.js';

export const COACH_REJECTED_MARKER = 'coach_rejected';

export const generateDecisionNonce = generateApprovalNonce;
export const hashDecisionNonce = hashApprovalNonce;
export const resolveCoachDecisionBaseUrl = resolveApprovalBaseUrl;

export function isRejectedDecisionHash(hash) {
  return String(hash || '').trim() === COACH_REJECTED_MARKER;
}

export function isDecisionTokenHash(hash) {
  return /^[0-9a-f]{64}$/i.test(String(hash || '').trim());
}

export function isPendingDecisionHash(hash) {
  const s = String(hash || '').trim();
  return Boolean(s) && !isRejectedDecisionHash(s);
}

function decisionSecret(env = process.env) {
  return String(
    env.TESTIMONIAL_DECISION_SECRET
    || env.APPROVAL_TOKEN_SECRET
    || env.CRON_SECRET
    || env.TESTIMONIAL_FILE_SECRET
    || 'wellness-coach-decision-secret',
  );
}

function signEncodedPayload(encoded, env = process.env) {
  return crypto
    .createHmac('sha256', decisionSecret(env))
    .update(encoded)
    .digest('base64url');
}

export function signCoachDecisionToken(
  { userId, testimonialId, nonce, action, channel = 'unified', expMs },
  env = process.env,
) {
  if (!userId || !testimonialId || !nonce || !expMs) {
    throw new Error('userId, testimonialId, nonce, and expMs are required');
  }
  const normalizedAction = action === 'reject' ? 'reject' : action === 'approve' ? 'approve' : '';
  if (!normalizedAction) throw new Error(`Invalid coach decision action: ${action}`);
  const encoded = Buffer.from(
    JSON.stringify({
      v: 1,
      userId: Number(userId),
      testimonialId: Number(testimonialId),
      nonce: String(nonce),
      action: normalizedAction,
      channel: String(channel || 'unified'),
      expMs: Number(expMs),
    }),
    'utf8',
  ).toString('base64url');
  return `${encoded}.${signEncodedPayload(encoded, env)}`;
}

export function verifyCoachDecisionToken(rawToken, env = process.env, nowMs = Date.now()) {
  const token = String(rawToken || '').trim();
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'invalid' };
  }
  const [encoded, sig] = parts;
  const expected = signEncodedPayload(encoded, env);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'invalid' };
  }
  let payload = null;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid' };
  }
  if (
    !payload
    || payload.v !== 1
    || !payload.userId
    || !payload.testimonialId
    || !payload.nonce
    || (payload.action !== 'approve' && payload.action !== 'reject')
    || !Number.isFinite(Number(payload.expMs))
  ) {
    return { valid: false, reason: 'invalid' };
  }
  if (Number(payload.expMs) < Number(nowMs)) {
    return { valid: false, reason: 'expired', payload };
  }
  return { valid: true, payload };
}

export function buildCoachDecisionUrls({
  userId,
  testimonialId,
  nonce,
  channel = 'unified',
  expiresAtMs,
  baseUrl,
  env = process.env,
} = {}) {
  const root = resolveApprovalBaseUrl(baseUrl, env);
  const approveToken = signCoachDecisionToken(
    { userId, testimonialId, nonce, action: 'approve', channel, expMs: expiresAtMs },
    env,
  );
  const rejectToken = signCoachDecisionToken(
    { userId, testimonialId, nonce, action: 'reject', channel, expMs: expiresAtMs },
    env,
  );
  return {
    approveToken,
    rejectToken,
    approveUrl: `${root}/api/testimonials/coach-decision?token=${encodeURIComponent(approveToken)}`,
    rejectUrl: `${root}/api/testimonials/coach-decision?token=${encodeURIComponent(rejectToken)}`,
  };
}

export function renderCoachDecisionHtml({ resultStatus, memberName = '', detail = '' } = {}) {
  return renderApprovalResultHtml({
    resultStatus,
    workflowLabel: 'Transformation',
    memberName,
    detail,
  });
}
