/**
 * Centralized approval service — single DRY entry point for creating, resending,
 * cancelling, deciding (Approve/Reject), authorizing, and auditing approval
 * requests across the entire application.
 */
import crypto from 'crypto';
import { sendTransactionalMail } from '../../shared/lib/smtp-mail.js';
import logger from '../../shared/lib/logger.js';
import {
  APPROVAL_ACTIONS,
  APPROVAL_HISTORY_ACTIONS,
  APPROVAL_STATUSES,
  DEFAULT_APPROVAL_TTL_MS,
  buildApprovalActionUrls,
  generateApprovalNonce,
  hashApprovalNonce,
  normalizeApprovalEmail,
  normalizeApprovalUserId,
  validateApproverAuthorization,
  verifyApprovalToken,
} from './domain/approval.rules.js';
import {
  buildApprovalEmail,
  cleanApprovalLine,
  renderApprovalResultHtml,
} from './domain/approvalEmail.rules.js';
import { getDefaultWorkflowRegistry } from './domain/workflowRegistry.js';
import * as defaultRepo from './approval.repository.js';

function maskEmail(email) {
  const s = String(email || '').trim();
  const at = s.indexOf('@');
  if (at <= 1) return s;
  const local = s.slice(0, at);
  return `${local.slice(0, 2)}***${s.slice(at)}`;
}

function defaultEmailCopy({ workflow, input, approveUrl, rejectUrl }) {
  const memberName = cleanApprovalLine(input.requesterName, 'A member');
  const typeLabel = cleanApprovalLine(workflow?.label || input.approvalType, 'Approval');
  const detailsRows = Array.isArray(input.detailsRows) ? input.detailsRows : [];
  return buildApprovalEmail({
    subject: input.subject || `${memberName} - ${typeLabel} approval request`,
    title: input.emailTitle || `${typeLabel} Approval`,
    approverName: input.approverName || '',
    memberName,
    summaryLines: input.summaryLines || [
      `${memberName} submitted a ${typeLabel.toLowerCase()} request that needs your review.`,
    ],
    detailsRows,
    approveUrl,
    rejectUrl,
    approveLabel: input.approveLabel || 'Approve',
    rejectLabel: input.rejectLabel || 'Reject',
    extraHtmlBeforeButtons: input.extraHtmlBeforeButtons || '',
    extraHtmlAfterButtons: input.extraHtmlAfterButtons || '',
    extraTextLines: input.extraTextLines || [],
    expiresText: input.expiresText || 'This approval link expires in 24 hours.',
    footerNote: input.footerNote || 'If you were not expecting this request, you can ignore this message.',
    referenceId: input.referenceId ?? input.entityId ?? null,
  });
}

function buildEmailFromWorkflowOrInput({ workflow, record, approveUrl, rejectUrl, input = {} }) {
  if (workflow?.buildEmailContent) {
    const custom = workflow.buildEmailContent({
      request: record,
      approveUrl,
      rejectUrl,
      input,
    });
    if (custom && typeof custom.subject === 'string' && typeof custom.html === 'string' && typeof custom.text === 'string') {
      return custom;
    }
    if (custom && typeof custom === 'object') {
      return buildApprovalEmail({
        ...custom,
        approveUrl,
        rejectUrl,
      });
    }
  }
  return defaultEmailCopy({ workflow, input, approveUrl, rejectUrl });
}

/**
 * Factory so tests and callers can swap repo, mail sender, registry, clock, or env.
 */
export function createApprovalService({
  repo = defaultRepo,
  sendMail = sendTransactionalMail,
  workflowRegistry = getDefaultWorkflowRegistry(),
  env = process.env,
  now = () => Date.now(),
  ensureWorkflowsLoaded = null,
} = {}) {
  async function loadWorkflow(approvalType) {
    if (typeof ensureWorkflowsLoaded === 'function') {
      await ensureWorkflowsLoaded();
    }
    return workflowRegistry.get(approvalType);
  }

  async function safeAppendHistory(entry) {
    try {
      await repo.appendHistory(entry);
    } catch (err) {
      logger.warn('[approvals] history append failed', {
        requestId: entry?.requestId,
        action: entry?.action,
        message: err?.message || String(err),
      });
    }
  }

  async function cancelPending({
    approvalType,
    entityId = null,
    requesterUserId = null,
    actor = null,
    reason = 'Superseded or cancelled',
  } = {}) {
    const workflow = await loadWorkflow(approvalType);
    const pending = await repo.findPendingRequests({
      approvalType,
      entityId,
      requesterUserId,
    });
    const cancelled = [];
    const cancelledAt = new Date(now());
    for (const row of pending) {
      const res = await repo.markRequestCancelled({
        requestId: row.id,
        cancelledAt,
        actorUserId: actor?.userId ?? null,
        actorEmail: actor?.email ?? null,
        actorName: actor?.name ?? null,
        reason,
      });
      if (res.updated) {
        await safeAppendHistory({
          requestId: row.id,
          approvalType: row.approvalType,
          entityId: row.entityId,
          requesterUserId: row.requesterUserId,
          approverUserId: row.approverUserId,
          approverEmail: row.approverEmail,
          actorUserId: actor?.userId ?? row.requesterUserId ?? null,
          actorEmail: actor?.email ?? row.requesterEmail ?? null,
          actorName: actor?.name ?? row.requesterName ?? null,
          action: APPROVAL_HISTORY_ACTIONS.CANCELLED,
          previousStatus: APPROVAL_STATUSES.PENDING,
          newStatus: APPROVAL_STATUSES.CANCELLED,
          requestDetails: row.requestDetails,
          metadata: { reason },
          createdAt: cancelledAt,
        });
        if (workflow?.onCancel) {
          await workflow.onCancel({ request: res.request, actor, reason });
        }
        cancelled.push(res.request);
      }
    }
    return { cancelledCount: cancelled.length, requests: cancelled };
  }

  /**
   * Create a centralized approval request, mint unique Approve/Reject URLs,
   * record initial history, and email the approver.
   */
  async function requestApproval(input = {}) {
    const approvalType = String(input.approvalType || '').trim();
    if (!approvalType) {
      throw new Error('approvalType is required');
    }

    const workflow = await loadWorkflow(approvalType);
    const approverEmail = normalizeApprovalEmail(input.approverEmail);
    if (!approverEmail) {
      throw new Error('Valid approverEmail is required');
    }

    const approverUserId = normalizeApprovalUserId(input.approverUserId);
    const requesterUserId = normalizeApprovalUserId(input.requesterUserId);
    const allowSelfApproval = input.allowSelfApproval === true || workflow?.allowSelfApproval === true;

    if (!allowSelfApproval && requesterUserId != null && approverUserId != null && String(requesterUserId) === String(approverUserId)) {
      throw new Error('Requester cannot be their own approver');
    }

    const entityId = input.entityId != null && String(input.entityId).trim() !== ''
      ? String(input.entityId).trim()
      : null;

    if (!(input.allowMultiplePending === true || workflow?.allowMultiplePending === true)) {
      await cancelPending({
        approvalType,
        entityId: entityId != null && input.cancelScopeByEntityOnly ? entityId : null,
        requesterUserId,
        actor: {
          userId: requesterUserId,
          email: input.requesterEmail || null,
          name: input.requesterName || null,
        },
        reason: 'Superseded by a new approval request',
      });
    }

    const createdAtMs = now();
    const createdAt = new Date(createdAtMs);
    const ttlMs = Number(input.expiresInMs) > 0
      ? Number(input.expiresInMs)
      : (workflow?.defaultExpiresInMs || DEFAULT_APPROVAL_TTL_MS);
    const expiresAtMs = createdAtMs + ttlMs;
    const expiresAt = new Date(expiresAtMs);

    const requestId = String(input.requestId || crypto.randomUUID());
    const nonce = generateApprovalNonce();
    const tokenHash = hashApprovalNonce(nonce);

    const requestDetails = input.requestDetails && typeof input.requestDetails === 'object'
      ? input.requestDetails
      : {};
    const metadata = input.metadata && typeof input.metadata === 'object'
      ? input.metadata
      : null;

    const record = await repo.createRequest({
      id: requestId,
      approvalType,
      entityId,
      requesterUserId,
      requesterName: input.requesterName || null,
      requesterEmail: normalizeApprovalEmail(input.requesterEmail) || null,
      approverUserId,
      approverEmail,
      approverName: input.approverName || null,
      status: APPROVAL_STATUSES.PENDING,
      tokenHash,
      expiresAt,
      requestDetails,
      metadata,
      createdAt,
    });

    const { approveUrl, rejectUrl, approveToken, rejectToken } = buildApprovalActionUrls({
      requestId,
      approvalType,
      entityId,
      nonce,
      approverUserId,
      approverEmail,
      expiresAtMs,
      baseUrl: input.baseUrl,
      actionPath: input.actionPath,
      env,
    });

    const mail = typeof input.emailContent === 'function'
      ? input.emailContent({ approveUrl, rejectUrl, request: record })
      : input.emailContent && typeof input.emailContent === 'object'
        ? (input.emailContent.subject && input.emailContent.html
          ? input.emailContent
          : buildApprovalEmail({ ...input.emailContent, approveUrl, rejectUrl }))
        : buildEmailFromWorkflowOrInput({
            workflow,
            record: {
              ...record,
              requestDetails,
              metadata,
            },
            approveUrl,
            rejectUrl,
            input,
          });

    await safeAppendHistory({
      requestId,
      approvalType,
      entityId,
      requesterUserId,
      approverUserId,
      approverEmail,
      actorUserId: requesterUserId,
      actorEmail: normalizeApprovalEmail(input.requesterEmail) || null,
      actorName: input.requesterName || null,
      action: APPROVAL_HISTORY_ACTIONS.REQUESTED,
      previousStatus: null,
      newStatus: APPROVAL_STATUSES.PENDING,
      requestDetails,
      metadata: { expiresAt: expiresAt.toISOString(), ...(metadata || {}) },
      createdAt,
    });

    const attachments = Array.isArray(input.attachments) && input.attachments.length > 0
      ? input.attachments
      : undefined;
    const dispatch = typeof input.dispatchMail === 'function' ? input.dispatchMail : sendMail;

    try {
      await dispatch({
        to: approverEmail,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        ...(attachments ? { attachments } : {}),
      });
    } catch (err) {
      if (input.cancelOnMailFailure !== false) {
        await repo.markRequestCancelled({
          requestId,
          cancelledAt: new Date(now()),
          reason: `Email delivery failed: ${err?.message || 'unknown error'}`,
        }).catch(() => {});
        await safeAppendHistory({
          requestId,
          approvalType,
          entityId,
          requesterUserId,
          approverUserId,
          approverEmail,
          actorUserId: requesterUserId,
          actorEmail: normalizeApprovalEmail(input.requesterEmail) || null,
          actorName: input.requesterName || null,
          action: APPROVAL_HISTORY_ACTIONS.CANCELLED,
          previousStatus: APPROVAL_STATUSES.PENDING,
          newStatus: APPROVAL_STATUSES.CANCELLED,
          requestDetails,
          metadata: { reason: 'mail_delivery_failed', message: err?.message || String(err) },
          createdAt: new Date(now()),
        });
      }
      throw err;
    }

    return {
      requestId,
      approvalType,
      entityId,
      status: APPROVAL_STATUSES.PENDING,
      expiresAt: expiresAt.toISOString(),
      approverEmail,
      maskedApproverEmail: maskEmail(approverEmail),
      approverName: input.approverName || null,
      approveUrl,
      rejectUrl,
      approveToken,
      rejectToken,
      request: record,
    };
  }

  /**
   * Rotate single-use token for an existing pending request and resend email.
   */
  async function resendApproval(input = {}) {
    const requestId = String(input.requestId || '').trim();
    const existing = requestId
      ? await repo.findRequestById(requestId)
      : await repo.findLatestRequest({
          approvalType: input.approvalType,
          entityId: input.entityId ?? null,
          requesterUserId: input.requesterUserId ?? null,
          status: APPROVAL_STATUSES.PENDING,
        });

    if (!existing || existing.status !== APPROVAL_STATUSES.PENDING) {
      throw new Error('No pending approval request found to resend');
    }

    const workflow = await loadWorkflow(existing.approvalType);
    const nowMs = now();
    const nowDate = new Date(nowMs);
    const ttlMs = Number(input.expiresInMs) > 0
      ? Number(input.expiresInMs)
      : (workflow?.defaultExpiresInMs || DEFAULT_APPROVAL_TTL_MS);
    const expiresAtMs = nowMs + ttlMs;
    const expiresAt = new Date(expiresAtMs);

    const nonce = generateApprovalNonce();
    const tokenHash = hashApprovalNonce(nonce);
    const mergedMeta = input.metadata
      ? { ...(existing.metadata || {}), ...input.metadata }
      : existing.metadata;

    const updated = await repo.updatePendingRequestToken({
      requestId: existing.id,
      tokenHash,
      expiresAt,
      metadata: mergedMeta,
      updatedAt: nowDate,
    });
    if (!updated) {
      throw new Error('Could not rotate pending approval token');
    }

    const { approveUrl, rejectUrl } = buildApprovalActionUrls({
      requestId: existing.id,
      approvalType: existing.approvalType,
      entityId: existing.entityId,
      nonce,
      approverUserId: existing.approverUserId,
      approverEmail: existing.approverEmail,
      expiresAtMs,
      baseUrl: input.baseUrl,
      actionPath: input.actionPath,
      env,
    });

    const mail = typeof input.emailContent === 'function'
      ? input.emailContent({ approveUrl, rejectUrl, request: updated })
      : input.emailContent
        ? buildApprovalEmail({ ...input.emailContent, approveUrl, rejectUrl })
        : buildEmailFromWorkflowOrInput({
            workflow,
            record: updated,
            approveUrl,
            rejectUrl,
            input: {
              approverName: updated.approverName,
              requesterName: updated.requesterName,
              ...input,
            },
          });

    const attachments = Array.isArray(input.attachments) && input.attachments.length > 0
      ? input.attachments
      : undefined;

    await sendMail({
      to: updated.approverEmail,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      ...(attachments ? { attachments } : {}),
    });

    await safeAppendHistory({
      requestId: existing.id,
      approvalType: existing.approvalType,
      entityId: existing.entityId,
      requesterUserId: existing.requesterUserId,
      approverUserId: existing.approverUserId,
      approverEmail: existing.approverEmail,
      actorUserId: input.actor?.userId ?? existing.requesterUserId,
      actorEmail: input.actor?.email ?? existing.requesterEmail,
      actorName: input.actor?.name ?? existing.requesterName,
      action: APPROVAL_HISTORY_ACTIONS.RESENT,
      previousStatus: APPROVAL_STATUSES.PENDING,
      newStatus: APPROVAL_STATUSES.PENDING,
      requestDetails: updated.requestDetails,
      metadata: { expiresAt: expiresAt.toISOString() },
      createdAt: nowDate,
    });

    return {
      requestId: existing.id,
      approvalType: existing.approvalType,
      status: APPROVAL_STATUSES.PENDING,
      expiresAt: expiresAt.toISOString(),
      approveUrl,
      rejectUrl,
    };
  }

  /**
   * Process an Approve / Reject click securely without OTP verification.
   */
  async function processApprovalDecision({
    rawToken,
    expectedAction = null,
    actorOverride = null,
    decisionReason = null,
  } = {}) {
    const nowMs = now();
    const verified = verifyApprovalToken(rawToken, env, nowMs);

    if (!verified.ok) {
      if (verified.reason === 'expired' && verified.payload?.requestId) {
        const existing = await repo.findRequestById(verified.payload.requestId).catch(() => null);
        if (existing && existing.status === APPROVAL_STATUSES.PENDING) {
          await repo.markRequestExpired({ requestId: existing.id, expiredAt: new Date(nowMs) }).catch(() => {});
          await safeAppendHistory({
            requestId: existing.id,
            approvalType: existing.approvalType,
            entityId: existing.entityId,
            requesterUserId: existing.requesterUserId,
            approverUserId: existing.approverUserId,
            approverEmail: existing.approverEmail,
            actorUserId: existing.approverUserId,
            actorEmail: existing.approverEmail,
            actorName: existing.approverName,
            action: APPROVAL_HISTORY_ACTIONS.EXPIRED,
            previousStatus: APPROVAL_STATUSES.PENDING,
            newStatus: APPROVAL_STATUSES.EXPIRED,
            requestDetails: existing.requestDetails,
            createdAt: new Date(nowMs),
          });
        }
        const wf = existing ? await loadWorkflow(existing.approvalType) : null;
        return {
          httpStatus: 410,
          resultStatus: 'expired',
          workflowLabel: wf?.label || existing?.approvalType || 'Request',
          memberName: existing?.requesterName || '',
          approvalType: existing?.approvalType || verified.payload.approvalType,
          entityId: existing?.entityId || verified.payload.entityId || null,
        };
      }
      return {
        httpStatus: 400,
        resultStatus: 'invalid',
        workflowLabel: 'Request',
        memberName: '',
      };
    }

    const { payload } = verified;
    const reqAction = String(expectedAction || '').trim().toLowerCase();
    if (reqAction && reqAction !== payload.action) {
      return {
        httpStatus: 400,
        resultStatus: 'invalid',
        workflowLabel: 'Request',
        memberName: '',
        detail: 'Action parameter does not match signed approval token.',
      };
    }

    const request = await repo.findRequestById(payload.requestId);
    if (!request) {
      return {
        httpStatus: 404,
        resultStatus: 'not_found',
        workflowLabel: 'Request',
        memberName: '',
      };
    }

    const workflow = await loadWorkflow(request.approvalType);
    const workflowLabel = workflow?.label || request.approvalType;
    // Only retry apply for workflows that may leave domain work unfinished
    // after the claim (profile / height / community gates). Leave tests expect
    // a single onApprove execution for other types.
    const retryApplyTypes = new Set([
      'profile_change',
      'height_change',
      'community_id',
      'community_position',
      'email_change',
    ]);

    // Duplicate-action prevention & terminal state handling.
    // If Approve already claimed the workflow row but applying the profile
    // patch failed, retry onApprove so a second email click can finish saving.
    if (request.status === APPROVAL_STATUSES.APPROVED) {
      let recoveryDetail = '';
      let recoveryName = request.requesterName || '';
      const retryApprove = payload.action === APPROVAL_ACTIONS.APPROVE
        && workflow?.onApprove
        && retryApplyTypes.has(String(request.approvalType || ''));
      if (retryApprove) {
        try {
          const recovered = (await workflow.onApprove({
            request,
            actor: {
              userId: request.approverUserId ?? payload.approverUserId ?? null,
              email: request.approverEmail ?? payload.approverEmail ?? null,
              name: request.approverName ?? null,
            },
            metadata: request.metadata || {},
            requestDetails: request.requestDetails || {},
            decisionReason: null,
          })) || {};
          recoveryDetail = recovered.detail || '';
          recoveryName = recovered.memberName || recoveryName;
        } catch (err) {
          logger.warn('[approvals] already_approved recovery apply failed', {
            approvalType: request.approvalType,
            entityId: request.entityId,
            message: err?.message || String(err),
          });
          recoveryDetail = err?.message || 'Approval was recorded earlier, but the profile update could not be completed.';
          return {
            httpStatus: 500,
            resultStatus: 'error',
            workflowLabel,
            memberName: recoveryName,
            detail: recoveryDetail,
            approvalType: request.approvalType,
            entityId: request.entityId,
            decidedAt: request.decidedAt,
          };
        }
      }
      return {
        httpStatus: 200,
        resultStatus: 'already_approved',
        workflowLabel,
        memberName: recoveryName,
        detail: recoveryDetail,
        approvalType: request.approvalType,
        entityId: request.entityId,
        decidedAt: request.decidedAt,
      };
    }
    if (request.status === APPROVAL_STATUSES.REJECTED) {
      return {
        httpStatus: 200,
        resultStatus: 'already_rejected',
        workflowLabel,
        memberName: request.requesterName || '',
        approvalType: request.approvalType,
        entityId: request.entityId,
        decidedAt: request.decidedAt,
      };
    }
    if (request.status === APPROVAL_STATUSES.CANCELLED) {
      return {
        httpStatus: 409,
        resultStatus: 'cancelled',
        workflowLabel,
        memberName: request.requesterName || '',
        approvalType: request.approvalType,
        entityId: request.entityId,
      };
    }
    if (request.status === APPROVAL_STATUSES.EXPIRED) {
      return {
        httpStatus: 410,
        resultStatus: 'expired',
        workflowLabel,
        memberName: request.requesterName || '',
        approvalType: request.approvalType,
        entityId: request.entityId,
      };
    }

    const expiresMs = request.expiresAt ? new Date(request.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    if (Number.isFinite(expiresMs) && nowMs > expiresMs) {
      await repo.markRequestExpired({ requestId: request.id, expiredAt: new Date(nowMs) });
      await safeAppendHistory({
        requestId: request.id,
        approvalType: request.approvalType,
        entityId: request.entityId,
        requesterUserId: request.requesterUserId,
        approverUserId: request.approverUserId,
        approverEmail: request.approverEmail,
        actorUserId: request.approverUserId,
        actorEmail: request.approverEmail,
        actorName: request.approverName,
        action: APPROVAL_HISTORY_ACTIONS.EXPIRED,
        previousStatus: APPROVAL_STATUSES.PENDING,
        newStatus: APPROVAL_STATUSES.EXPIRED,
        requestDetails: request.requestDetails,
        createdAt: new Date(nowMs),
      });
      return {
        httpStatus: 410,
        resultStatus: 'expired',
        workflowLabel,
        memberName: request.requesterName || '',
        approvalType: request.approvalType,
        entityId: request.entityId,
      };
    }

    // Server-side authorization check
    const baseAuth = validateApproverAuthorization({
      request,
      tokenPayload: payload,
      actor: actorOverride,
      allowSelfApproval: workflow?.allowSelfApproval === true,
    });
    if (!baseAuth.authorized) {
      await safeAppendHistory({
        requestId: request.id,
        approvalType: request.approvalType,
        entityId: request.entityId,
        requesterUserId: request.requesterUserId,
        approverUserId: request.approverUserId,
        approverEmail: request.approverEmail,
        actorUserId: actorOverride?.userId ?? payload.approverUserId ?? null,
        actorEmail: actorOverride?.email ?? payload.approverEmail ?? null,
        actorName: actorOverride?.name ?? null,
        action: APPROVAL_HISTORY_ACTIONS.UNAUTHORIZED_ATTEMPT,
        previousStatus: request.status,
        newStatus: request.status,
        requestDetails: request.requestDetails,
        metadata: { reason: baseAuth.reason, attemptedAction: payload.action },
        createdAt: new Date(nowMs),
      });
      return {
        httpStatus: 403,
        resultStatus: 'unauthorized',
        workflowLabel,
        memberName: request.requesterName || '',
        detail: baseAuth.reason,
        approvalType: request.approvalType,
        entityId: request.entityId,
      };
    }

    const actor = {
      userId: actorOverride?.userId ?? request.approverUserId ?? payload.approverUserId ?? null,
      email: actorOverride?.email ?? request.approverEmail ?? payload.approverEmail ?? null,
      name: actorOverride?.name ?? request.approverName ?? null,
    };

    if (workflow?.authorizeApprover) {
      const customAuth = await workflow.authorizeApprover({ request, payload, actor });
      if (!customAuth || customAuth.authorized === false) {
        await safeAppendHistory({
          requestId: request.id,
          approvalType: request.approvalType,
          entityId: request.entityId,
          requesterUserId: request.requesterUserId,
          approverUserId: request.approverUserId,
          approverEmail: request.approverEmail,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          actorName: actor.name,
          action: APPROVAL_HISTORY_ACTIONS.UNAUTHORIZED_ATTEMPT,
          previousStatus: request.status,
          newStatus: request.status,
          requestDetails: request.requestDetails,
          metadata: {
            reason: customAuth?.reason || 'Workflow approver authorization denied',
            attemptedAction: payload.action,
          },
          createdAt: new Date(nowMs),
        });
        return {
          httpStatus: 403,
          resultStatus: 'unauthorized',
          workflowLabel,
          memberName: request.requesterName || '',
          detail: customAuth?.reason || 'Not authorized to approve this request.',
          approvalType: request.approvalType,
          entityId: request.entityId,
        };
      }
    }

    const isApprove = payload.action === APPROVAL_ACTIONS.APPROVE;
    const nextStatus = isApprove ? APPROVAL_STATUSES.APPROVED : APPROVAL_STATUSES.REJECTED;
    const decidedAt = new Date(nowMs);
    const tokenHash = hashApprovalNonce(payload.nonce);

    // Atomic single-use claim — prevents duplicate execution under concurrent requests
    const claim = await repo.claimPendingRequestForDecision({
      requestId: request.id,
      tokenHash,
      newStatus: nextStatus,
      decidedByUserId: actor.userId,
      decidedByEmail: actor.email,
      decidedByName: actor.name,
      decidedAction: payload.action,
      decisionReason: decisionReason || null,
      decidedAt,
    });

    if (!claim.claimed) {
      const current = claim.request;
      const fallbackStatus = current?.status === APPROVAL_STATUSES.APPROVED
        ? 'already_approved'
        : current?.status === APPROVAL_STATUSES.REJECTED
          ? 'already_rejected'
          : current?.status === APPROVAL_STATUSES.CANCELLED
            ? 'cancelled'
            : current?.status === APPROVAL_STATUSES.EXPIRED
              ? 'expired'
              : 'invalid';
      // Losing the race after another Approve claim: still try onApprove so a
      // failed first apply (claim succeeded, handler threw) can finish saving.
      let raceDetail = '';
      let raceName = current?.requesterName || request.requesterName || '';
      if (
        fallbackStatus === 'already_approved'
        && payload.action === APPROVAL_ACTIONS.APPROVE
        && workflow?.onApprove
        && retryApplyTypes.has(String(request.approvalType || ''))
      ) {
        try {
          const recovered = (await workflow.onApprove({
            request: current || request,
            actor: {
              userId: current?.approverUserId ?? request.approverUserId ?? payload.approverUserId ?? null,
              email: current?.approverEmail ?? request.approverEmail ?? payload.approverEmail ?? null,
              name: current?.approverName ?? request.approverName ?? null,
            },
            metadata: (current || request).metadata || request.metadata || {},
            requestDetails: (current || request).requestDetails || request.requestDetails || {},
            decisionReason: null,
          })) || {};
          raceDetail = recovered.detail || '';
          raceName = recovered.memberName || raceName;
        } catch (err) {
          logger.warn('[approvals] claim-race recovery apply failed', {
            approvalType: request.approvalType,
            entityId: request.entityId,
            message: err?.message || String(err),
          });
          return {
            httpStatus: 500,
            resultStatus: 'error',
            workflowLabel,
            memberName: raceName,
            detail: err?.message || 'Approval was recorded, but the profile update could not be completed.',
            approvalType: request.approvalType,
            entityId: request.entityId,
            decidedAt: current?.decidedAt || null,
          };
        }
      }
      return {
        httpStatus: fallbackStatus === 'cancelled' ? 409 : fallbackStatus === 'expired' ? 410 : 200,
        resultStatus: fallbackStatus,
        workflowLabel,
        memberName: raceName,
        detail: raceDetail,
        approvalType: request.approvalType,
        entityId: request.entityId,
        decidedAt: current?.decidedAt || null,
      };
    }

    const decidedRequest = claim.request || { ...request, status: nextStatus, decidedAt: decidedAt.toISOString() };
    let handlerResult = {};
    try {
      if (isApprove && workflow?.onApprove) {
        handlerResult = (await workflow.onApprove({
          request: decidedRequest,
          actor,
          metadata: request.metadata || {},
          requestDetails: request.requestDetails || {},
          decisionReason,
        })) || {};
      } else if (!isApprove && workflow?.onReject) {
        handlerResult = (await workflow.onReject({
          request: decidedRequest,
          actor,
          metadata: request.metadata || {},
          requestDetails: request.requestDetails || {},
          decisionReason,
        })) || {};
      }
    } catch (err) {
      logger.error('[approvals] onApprove/onReject failed after claim', {
        approvalType: request.approvalType,
        entityId: request.entityId,
        message: err?.message || String(err),
      });
      return {
        httpStatus: Number(err?.status) || 500,
        resultStatus: 'error',
        workflowLabel,
        memberName: request.requesterName || '',
        detail: err?.message || 'Could not apply the approved changes.',
        approvalType: request.approvalType,
        entityId: request.entityId,
        decidedAt: decidedAt.toISOString(),
      };
    }

    await safeAppendHistory({
      requestId: request.id,
      approvalType: request.approvalType,
      entityId: request.entityId,
      requesterUserId: request.requesterUserId,
      approverUserId: request.approverUserId,
      approverEmail: request.approverEmail,
      actorUserId: actor.userId,
      actorEmail: actor.email,
      actorName: actor.name,
      action: isApprove ? APPROVAL_HISTORY_ACTIONS.APPROVED : APPROVAL_HISTORY_ACTIONS.REJECTED,
      previousStatus: APPROVAL_STATUSES.PENDING,
      newStatus: nextStatus,
      requestDetails: request.requestDetails,
      metadata: {
        decisionReason: decisionReason || null,
        handlerResult: handlerResult && typeof handlerResult === 'object' ? handlerResult : null,
      },
      createdAt: decidedAt,
    });

    return {
      httpStatus: 200,
      resultStatus: isApprove ? 'approved' : 'rejected',
      action: payload.action,
      requestId: request.id,
      approvalType: request.approvalType,
      workflowLabel,
      entityId: request.entityId,
      memberName: handlerResult.memberName || request.requesterName || '',
      detail: handlerResult.detail || '',
      decidedAt: decidedAt.toISOString(),
      handlerResult,
    };
  }

  /**
   * Keep approval history & token invalidation synchronized when a legacy
   * flow (such as OTP verification or cancellation) resolves a pending request.
   */
  async function recordLegacyDecision({
    approvalType,
    entityId = null,
    requesterUserId = null,
    status = APPROVAL_STATUSES.APPROVED,
    action = APPROVAL_HISTORY_ACTIONS.LEGACY_OTP_VERIFIED,
    actor = null,
    reason = null,
    requestDetails = {},
  } = {}) {
    const decidedAt = new Date(now());
    const resolved = await repo.resolvePendingFromLegacy({
      approvalType,
      entityId,
      requesterUserId,
      newStatus: status,
      decidedAction: action,
      actorUserId: actor?.userId ?? null,
      actorEmail: actor?.email ?? null,
      actorName: actor?.name ?? null,
      reason,
      decidedAt,
    });
    for (const pair of resolved) {
      await safeAppendHistory({
        requestId: pair.previous.id,
        approvalType: pair.previous.approvalType,
        entityId: pair.previous.entityId,
        requesterUserId: pair.previous.requesterUserId,
        approverUserId: pair.previous.approverUserId,
        approverEmail: pair.previous.approverEmail,
        actorUserId: actor?.userId ?? pair.previous.approverUserId ?? null,
        actorEmail: actor?.email ?? pair.previous.approverEmail ?? null,
        actorName: actor?.name ?? pair.previous.approverName ?? null,
        action,
        previousStatus: APPROVAL_STATUSES.PENDING,
        newStatus: status,
        requestDetails: { ...pair.previous.requestDetails, ...requestDetails },
        metadata: { via: 'legacy_flow', reason },
        createdAt: decidedAt,
      });
    }
    return resolved.length;
  }

  async function getApprovalStatus({
    requestId = null,
    approvalType = null,
    entityId = null,
    requesterUserId = null,
  } = {}) {
    if (requestId) {
      return repo.findRequestById(requestId);
    }
    if (!approvalType) return null;
    return repo.findLatestRequest({ approvalType, entityId, requesterUserId });
  }

  async function getApprovalHistory(filters = {}) {
    return repo.listHistory(filters);
  }

  /**
   * Shared HTTP handler helper for `/api/approvals/action` (GET email link click
   * or POST action). Renders confirmation HTML by default or JSON when requested.
   */
  async function handleActionHttpRequest(req) {
    const method = String(req?.method || 'GET').toUpperCase();
    const wantsJson = String(req?.query?.format || req?.body?.format || '').toLowerCase() === 'json'
      || String(req?.headers?.accept || '').toLowerCase().includes('application/json');

    if (method !== 'GET' && method !== 'POST') {
      return {
        httpStatus: 405,
        wantsJson,
        body: { success: false, status: 'invalid', message: 'Method not allowed' },
        html: renderApprovalResultHtml({ resultStatus: 'invalid', detail: 'Method not allowed' }),
      };
    }

    const token = String(req?.body?.token || req?.query?.token || '').trim();
    const expectedAction = String(req?.body?.action || req?.query?.action || '').trim().toLowerCase() || null;
    const reason = req?.body?.reason != null ? String(req.body.reason).slice(0, 500) : null;

    if (!token) {
      return {
        httpStatus: 400,
        wantsJson,
        body: { success: false, status: 'invalid', message: 'Approval token is required' },
        html: renderApprovalResultHtml({ resultStatus: 'invalid' }),
      };
    }

    let result;
    try {
      result = await processApprovalDecision({
        rawToken: token,
        expectedAction,
        decisionReason: reason,
      });
    } catch (err) {
      logger.error('[approvals] action processing error', {
        message: err?.message || String(err),
      });
      const detail = String(err?.message || '').trim();
      const statusCode = Number(err?.status) || 500;
      return {
        httpStatus: statusCode >= 400 && statusCode < 600 ? statusCode : 500,
        wantsJson,
        body: {
          success: false,
          status: 'error',
          message: detail || 'Could not process approval decision',
        },
        html: renderApprovalResultHtml({
          resultStatus: 'error',
          detail: detail || undefined,
        }),
      };
    }

    return {
      httpStatus: result.httpStatus,
      wantsJson,
      body: {
        success: result.resultStatus === 'approved'
          || result.resultStatus === 'rejected'
          || result.resultStatus === 'already_approved'
          || result.resultStatus === 'already_rejected',
        status: result.resultStatus,
        action: result.action || null,
        requestId: result.requestId || null,
        approvalType: result.approvalType || null,
        entityId: result.entityId || null,
        memberName: result.memberName || '',
        detail: result.detail || '',
        decidedAt: result.decidedAt || null,
      },
      html: renderApprovalResultHtml({
        resultStatus: result.resultStatus,
        workflowLabel: result.workflowLabel,
        memberName: result.memberName,
        detail: result.detail,
      }),
    };
  }

  return {
    requestApproval,
    resendApproval,
    cancelPending,
    processApprovalDecision,
    recordLegacyDecision,
    getApprovalStatus,
    getApprovalHistory,
    handleActionHttpRequest,
  };
}

async function ensureAllWorkflowsLoaded() {
  // Re-register each call so updated workflow flags (e.g. allowSelfApproval) apply
  // without a process restart. registerApprovalWorkflow overwrites by type.
  const mod = await import('./workflows/index.js');
  return mod.registerAllApprovalWorkflows();
}

const defaultApprovalService = createApprovalService({
  ensureWorkflowsLoaded: ensureAllWorkflowsLoaded,
});

export default defaultApprovalService;
export const requestApproval = (...args) => defaultApprovalService.requestApproval(...args);
export const resendApproval = (...args) => defaultApprovalService.resendApproval(...args);
export const cancelApproval = (...args) => defaultApprovalService.cancelPending(...args);
export const processApprovalDecision = (...args) => defaultApprovalService.processApprovalDecision(...args);
export const recordLegacyApprovalDecision = (...args) => defaultApprovalService.recordLegacyDecision(...args);
export const getApprovalStatus = (...args) => defaultApprovalService.getApprovalStatus(...args);
export const getApprovalHistory = (...args) => defaultApprovalService.getApprovalHistory(...args);
export const handleApprovalActionHttpRequest = (...args) => defaultApprovalService.handleActionHttpRequest(...args);
