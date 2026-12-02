/**
 * Pending coach/sponsor approval via email Approve / Reject (no OTP entry).
 */
import React from 'react';
import { MailCheck } from 'lucide-react';
import TouchFeedbackButton from '../../../../shared/components/TouchFeedbackButton';

export default function CoachEmailApprovalBanner({
  title = 'Waiting for coach approval',
  coachName = 'your coach',
  coachEmail = '',
  changedFields = null,
  detail = '',
  onResend = null,
  onDismiss = null,
  busy = false,
  resendLabel = 'Resend email',
  dismissLabel = 'Dismiss',
  className = '',
}) {
  const who = String(coachName || 'your coach').trim() || 'your coach';
  const email = String(coachEmail || '').trim();
  const fields = Array.isArray(changedFields)
    ? changedFields.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  const extra = String(detail || '').trim();
  const hasActions = typeof onResend === 'function' || typeof onDismiss === 'function';

  return (
    <div
      className={`rounded-2xl border border-amber-200 bg-amber-50 overflow-hidden ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      <div className={`px-4 py-3 flex items-start gap-3 ${hasActions ? 'border-b border-amber-100' : ''}`.trim()}>
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
          <MailCheck className="w-4.5 h-4.5" aria-hidden />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-amber-950">{title}</h2>
          <p className="mt-1 text-xs leading-relaxed text-amber-900">
            We emailed <strong>{who}</strong>
            {email ? ` (${email})` : ''}
            {fields.length > 0 ? ` for: ${fields.join(', ')}` : ''}
            . They can tap <strong>Approve</strong> or <strong>Reject</strong> in that email.
            Your update applies automatically after they approve — no code needed.
            {extra ? ` ${extra}` : ''}
          </p>
        </div>
      </div>
      {hasActions ? (
        <div className="p-3 flex flex-wrap gap-2">
          {typeof onResend === 'function' ? (
            <TouchFeedbackButton
              onClick={onResend}
              disabled={busy}
              ariaLabel={resendLabel}
              className="flex-1 min-w-[7.5rem] py-2.5 rounded-xl border border-green-200 bg-white text-green-800 text-sm font-medium disabled:opacity-50"
            >
              {busy ? 'Sending…' : resendLabel}
            </TouchFeedbackButton>
          ) : null}
          {typeof onDismiss === 'function' ? (
            <TouchFeedbackButton
              onClick={onDismiss}
              disabled={busy}
              ariaLabel={dismissLabel}
              className="flex-1 min-w-[7.5rem] py-2.5 rounded-xl border border-gray-300 bg-white text-gray-700 text-sm font-medium disabled:opacity-50"
            >
              {dismissLabel}
            </TouchFeedbackButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
