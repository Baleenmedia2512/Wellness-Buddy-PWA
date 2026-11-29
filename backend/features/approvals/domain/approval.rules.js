/**
 * Centralized approval workflow rules — pure token, expiry & auth helpers.
 * No I/O so every module and unit test can import safely.
 */
import crypto from 'crypto';

export const APPROVAL_STATUSES = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
});

export const APPROVAL_ACTIONS = Object.freeze({
  APPROVE: 'approve',
  REJECT: 'reject',
});

export const APPROVAL_HISTORY_ACTIONS = Object.freeze({
  REQUESTED: 'requested',
  RESENT: 'resent',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  LEGACY_OTP_VERIFIED: 'legacy_otp_verified',
  UNAUTHORIZED_ATTEMPT: 'unauthorized_attempt',
});

export const DEFAULT_APPROVAL_TTL_MS = 24 * 60 * 60 * 1000;
export const CENTRAL_APPROVAL_ACTION_PATH = '/api/approvals/action';

const DEFAULT_DEV_BASE = 'http://localhost:3000';
const DEFAULT_PROD_BASE = 'https://wellnessvalley.in';

function signingSecret(env = process.env) {
  return String(
    env.APPROVAL_TOKEN_SECRET
    || env.CRON_SECRET
    || env.TESTIMONIAL_FILE_SECRET
    || 'wellness-central-approval-secret',
  );
}

/**
 * Cryptographically strong single-use nonce (64 hex chars).
 * @returns {string}
 */
export function generateApprovalNonce() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * SHA-256 hex digest persisted in `token_hash`. Raw nonces are never stored.
 * @param {string} nonce
 * @returns {string}
 */
export function hashApprovalNonce(nonce) {
  const clean = String(nonce || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex');
}

/**
 * Constant-time SHA-256 string comparison for stored token hashes.
 * @param {string} expectedHash
 * @param {string} rawNonce
 * @returns {boolean}
 */
export function matchesStoredNonceHash(expectedHash, rawNonce) {
  const expected = String(expectedHash || '').trim().toLowerCase();
  const actual = hashApprovalNonce(rawNonce).toLowerCase();
  if (!expected || !actual || expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

/**
 * Base URL used in outgoing approval action emails.
 * @param {string} [explicit]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function resolveApprovalBaseUrl(explicit, env = process.env) {
  const raw = String(
    explicit
    || env.APPROVAL_ACTION_BASE_URL
    || env.PUBLIC_API_BASE_URL
    || env.TESTIMONIAL_COACH_DECISION_BASE_URL
    || env.TESTIMONIAL_FILE_BASE_URL
    || env.NEXT_PUBLIC_API_BASE_URL
    || env.API_BASE_URL
    || (env.NODE_ENV === 'production' ? DEFAULT_PROD_BASE : DEFAULT_DEV_BASE),
  ).trim();
  return raw.replace(/\/+$/, '');
}

function signPayloadEncoded(encoded, env = process.env) {
  return crypto
    .createHmac('sha256', signingSecret(env))
    .update(encoded)
    .digest('base64url');
}

export function normalizeApprovalEmail(email) {
  const clean = String(email || '').trim().toLowerCase();
  return clean.includes('@') ? clean : '';
}

export function normalizeApprovalUserId(userId) {
  if (userId === null || userId === undefined || String(userId).trim() === '') return null;
  const num = Number(userId);
  return Number.isFinite(num) && num > 0 ? num : String(userId).trim();
}

/**
 * Mint an HMAC-signed single-use approval action token bound to a specific
 * request, approvalType, entityId, approver, nonce and action ('approve'|'reject').
 */
export function signApprovalToken({
  requestId,
  approvalType,
  entityId = null,
  nonce,
  action,
  approverUserId = null,
  approverEmail = '',
  expMs,
}, env = process.env) {
  const reqId = String(requestId || '').trim();
  const type = String(approvalType || '').trim();
  const cleanNonce = String(nonce || '').trim();
  const normalizedAction = String(action || '').trim().toLowerCase();
  const exp = Number(expMs);

  if (!reqId) throw new Error('requestId is required to sign approval token');
  if (!type) throw new Error('approvalType is required to sign approval token');
  if (!cleanNonce) throw new Error('nonce is required to sign approval token');
  if (normalizedAction !== APPROVAL_ACTIONS.APPROVE && normalizedAction !== APPROVAL_ACTIONS.REJECT) {
    throw new Error(`Invalid approval action: ${action}`);
  }
  if (!Number.isFinite(exp) || exp <= 0) {
    throw new Error('Valid expMs is required to sign approval token');
  }

  const payloadObj = {
    v: 2,
    requestId: reqId,
    approvalType: type,
    entityId: entityId != null && String(entityId).trim() !== '' ? String(entityId).trim() : null,
    nonce: cleanNonce,
    action: normalizedAction,
    approverUserId: normalizeApprovalUserId(approverUserId),
    approverEmail: normalizeApprovalEmail(approverEmail) || null,
    expMs: exp,
  };
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = signPayloadEncoded(encoded, env);
  return `${encoded}.${sig}`;
}

/**
 * Verify signature, payload structure, and expiry of an approval token.
 * @returns {{ ok: true, payload: object } | { ok: false, reason: 'invalid'|'expired', payload?: object }}
 */
export function verifyApprovalToken(rawToken, env = process.env, nowMs = Date.now()) {
  const token = String(rawToken || '').trim();
  if (!token) return { ok: false, reason: 'invalid' };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'invalid' };
  const [encoded, sig] = parts;
  if (!encoded || !sig) return { ok: false, reason: 'invalid' };

  const expectedSig = signPayloadEncoded(encoded, env);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: 'invalid' };
  }

  let parsed = null;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  if (
    !parsed
    || parsed.v !== 2
    || !parsed.requestId
    || !parsed.approvalType
    || !parsed.nonce
    || (parsed.action !== APPROVAL_ACTIONS.APPROVE && parsed.action !== APPROVAL_ACTIONS.REJECT)
    || !Number.isFinite(Number(parsed.expMs))
  ) {
    return { ok: false, reason: 'invalid' };
  }

  if (Number(parsed.expMs) < Number(nowMs)) {
    return { ok: false, reason: 'expired', payload: parsed };
  }

  return { ok: true, payload: parsed };
}

/**
 * Build Approve and Reject action URLs sharing one single-use nonce.
 */
export function buildApprovalActionUrls({
  requestId,
  approvalType,
  entityId = null,
  nonce,
  approverUserId = null,
  approverEmail = '',
  expiresAtMs,
  baseUrl,
  actionPath = CENTRAL_APPROVAL_ACTION_PATH,
  env = process.env,
} = {}) {
  const root = resolveApprovalBaseUrl(baseUrl, env);
  const cleanPath = `/${String(actionPath || CENTRAL_APPROVAL_ACTION_PATH).replace(/^\/+/, '')}`;
  const approveToken = signApprovalToken({
    requestId,
    approvalType,
    entityId,
    nonce,
    action: APPROVAL_ACTIONS.APPROVE,
    approverUserId,
    approverEmail,
    expMs: expiresAtMs,
  }, env);
  const rejectToken = signApprovalToken({
    requestId,
    approvalType,
    entityId,
    nonce,
    action: APPROVAL_ACTIONS.REJECT,
    approverUserId,
    approverEmail,
    expMs: expiresAtMs,
  }, env);

  const approveParams = new URLSearchParams({ token: approveToken });
  const rejectParams = new URLSearchParams({ token: rejectToken });
  return {
    approveToken,
    rejectToken,
    approveUrl: `${root}${cleanPath}?${approveParams.toString()}`,
    rejectUrl: `${root}${cleanPath}?${rejectParams.toString()}`,
  };
}

/**
 * Validate server-side that token + optional caller actor match the stored
 * approval request's assigned approver, and enforce non-self-approval unless
 * the workflow explicitly permits it.
 */
export function validateApproverAuthorization({
  request,
  tokenPayload,
  actor = null,
  allowSelfApproval = false,
} = {}) {
  if (!request) {
    return { authorized: false, reason: 'Approval request was not found.' };
  }

  if (!matchesStoredNonceHash(request.tokenHash ?? request.token_hash, tokenPayload?.nonce)) {
    return { authorized: false, reason: 'This approval link is no longer active or was superseded.' };
  }

  const reqApproverId = normalizeApprovalUserId(request.approverUserId ?? request.approver_user_id);
  const tokApproverId = normalizeApprovalUserId(tokenPayload?.approverUserId);
  if (reqApproverId != null && tokApproverId != null && String(reqApproverId) !== String(tokApproverId)) {
    return { authorized: false, reason: 'Approval token approver ID does not match the assigned approver.' };
  }

  const reqApproverEmail = normalizeApprovalEmail(request.approverEmail ?? request.approver_email);
  const tokApproverEmail = normalizeApprovalEmail(tokenPayload?.approverEmail);
  if (reqApproverEmail && tokApproverEmail && reqApproverEmail !== tokApproverEmail) {
    return { authorized: false, reason: 'Approval token approver email does not match the assigned approver.' };
  }

  const requesterId = normalizeApprovalUserId(request.requesterUserId ?? request.requester_user_id);
  if (!allowSelfApproval && requesterId != null && reqApproverId != null && String(requesterId) === String(reqApproverId)) {
    return { authorized: false, reason: 'Requesters cannot approve their own request.' };
  }

  if (actor && (actor.userId != null || actor.email)) {
    const actorId = normalizeApprovalUserId(actor.userId);
    const actorEmail = normalizeApprovalEmail(actor.email);
    const actorMatchesId = reqApproverId != null && actorId != null && String(actorId) === String(reqApproverId);
    const actorMatchesEmail = reqApproverEmail && actorEmail && actorEmail === reqApproverEmail;
    if (!actorMatchesId && !actorMatchesEmail) {
      return { authorized: false, reason: 'You are not authorized to act on this approval request.' };
    }
    if (!allowSelfApproval && requesterId != null && actorId != null && String(actorId) === String(requesterId)) {
      return { authorized: false, reason: 'Requesters cannot approve their own request.' };
    }
  }

  return { authorized: true };
}
