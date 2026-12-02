/**
 * Centralized approval email template & landing-page HTML renderer.
 * Pure — zero I/O, ASCII-safe transactional copy so mail clients render
 * Approve and Reject buttons cleanly without spam-trigger markup.
 */

export function escapeApprovalHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function cleanApprovalLine(value, fallback = '') {
  const cleaned = String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
  return cleaned || fallback;
}

/**
 * Reusable HTML Approve / Reject button bar for any transactional approval email.
 * Table layout ensures solid rendering in Gmail, Outlook, and Apple Mail.
 */
export function buildApprovalButtonsHtml({
  approveUrl,
  rejectUrl,
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
} = {}) {
  const rawApprove = String(approveUrl || '').trim();
  const rawReject = String(rejectUrl || '').trim();
  if (!rawApprove && !rawReject) return '';
  const cells = [];
  if (rawApprove) {
    const safeApprove = escapeApprovalHtml(rawApprove);
    cells.push(
      `    <td style="padding-right:${rawReject ? '12px' : '0'}">`,
      `      <a href="${safeApprove}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#059669;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:8px;border:1px solid #047857">${escapeApprovalHtml(approveLabel)}</a>`,
      '    </td>',
    );
  }
  if (rawReject) {
    const safeReject = escapeApprovalHtml(rawReject);
    cells.push(
      '    <td>',
      `      <a href="${safeReject}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background-color:#dc2626;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:8px;border:1px solid #b91c1c">${escapeApprovalHtml(rejectLabel)}</a>`,
      '    </td>',
    );
  }
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 12px">',
    '  <tr>',
    ...cells,
    '  </tr>',
    '</table>',
  ].join('\n');
}

/**
 * Plain-text equivalent for Approve / Reject actions.
 */
export function buildApprovalButtonsText({
  approveUrl,
  rejectUrl,
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
} = {}) {
  const lines = [];
  if (approveUrl) lines.push(`${approveLabel}: ${approveUrl}`);
  if (rejectUrl) lines.push(`${rejectLabel}: ${rejectUrl}`);
  return lines;
}

/**
 * Build a complete transactional approval email using a unified structure.
 * Supports configurable header/title, summary lines, structured key-value
 * detail rows, optional pre-button/post-button HTML blocks (e.g. photo preview),
 * and Approve / Reject action buttons.
 *
 * @param {{
 *   subject: string,
 *   title?: string,
 *   approverName?: string,
 *   memberName?: string,
 *   summaryLines?: string[],
 *   detailsRows?: Array<{ label: string, value: string }>,
 *   approveUrl: string,
 *   rejectUrl: string,
 *   approveLabel?: string,
 *   rejectLabel?: string,
 *   extraHtmlBeforeButtons?: string,
 *   extraHtmlAfterButtons?: string,
 *   extraTextLines?: string[],
 *   expiresText?: string,
 *   footerNote?: string,
 *   referenceId?: string|number|null,
 * }} input
 */
export function buildApprovalEmail({
  subject,
  title = 'Approval Request',
  approverName = '',
  memberName = '',
  summaryLines = [],
  detailsRows = [],
  approveUrl,
  rejectUrl,
  approveLabel = 'Approve',
  rejectLabel = 'Reject',
  extraHtmlBeforeButtons = '',
  extraHtmlAfterButtons = '',
  extraTextLines = [],
  expiresText = 'This approval link expires in 24 hours.',
  footerNote = 'If you were not expecting this request, you can ignore this email.',
  referenceId = null,
} = {}) {
  const safeSubject = cleanApprovalLine(subject || `Wellness Valley - ${title}`);
  const safeTitle = cleanApprovalLine(title, 'Approval Request');
  const cleanApprover = cleanApprovalLine(approverName);
  const cleanMember = cleanApprovalLine(memberName);
  const cleanSummary = (Array.isArray(summaryLines) ? summaryLines : [summaryLines])
    .map((line) => cleanApprovalLine(line))
    .filter(Boolean);
  const cleanDetails = (Array.isArray(detailsRows) ? detailsRows : [])
    .map((row) => ({
      label: cleanApprovalLine(row?.label),
      value: cleanApprovalLine(row?.value),
    }))
    .filter((row) => row.label && row.value);
  const cleanExtraText = (Array.isArray(extraTextLines) ? extraTextLines : [])
    .map((line) => cleanApprovalLine(line))
    .filter(Boolean);

  const refSuffix = referenceId != null && String(referenceId).trim() !== ''
    ? ` (Ref: #${cleanApprovalLine(referenceId)})`
    : '';

  const textLines = [
    'Wellness Valley',
    safeTitle,
    '',
    ...(cleanApprover ? [`Hello ${cleanApprover},`, ''] : []),
    ...cleanSummary,
    ...(cleanDetails.length
      ? ['', ...cleanDetails.map((d) => `${d.label}: ${d.value}`)]
      : []),
    ...(cleanExtraText.length ? ['', ...cleanExtraText] : []),
    '',
    ...buildApprovalButtonsText({ approveUrl, rejectUrl, approveLabel, rejectLabel }),
    ...(expiresText ? ['', cleanApprovalLine(expiresText)] : []),
    ...(footerNote ? ['', `${cleanApprovalLine(footerNote)}${refSuffix}`] : refSuffix ? ['', refSuffix.trim()] : []),
  ];

  const detailsHtml = cleanDetails.length
    ? `<table role="presentation" cellpadding="6" cellspacing="0" border="0" style="width:100%;margin:12px 0;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;border-collapse:collapse">${
      cleanDetails.map((row) => (
        `<tr>`
        + `<td style="font-size:13px;font-weight:700;color:#475569;padding:8px 12px;border-bottom:1px solid #e2e8f0;width:36%">${escapeApprovalHtml(row.label)}</td>`
        + `<td style="font-size:14px;color:#0f172a;padding:8px 12px;border-bottom:1px solid #e2e8f0">${escapeApprovalHtml(row.value)}</td>`
        + `</tr>`
      )).join('')
    }</table>`
    : '';

  const summaryHtml = cleanSummary
    .map((line) => `<p style="margin:0 0 10px;font-size:15px;color:#1e293b">${escapeApprovalHtml(line)}</p>`)
    .join('');

  const buttonsHtml = buildApprovalButtonsHtml({
    approveUrl,
    rejectUrl,
    approveLabel,
    rejectLabel,
  });

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#0f172a;line-height:1.55;margin:0;padding:16px;background-color:#f8fafc">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:22px">
    <p style="margin:0 0 4px;font-size:13px;font-weight:700;color:#047857;letter-spacing:0.4px">WELLNESS VALLEY</p>
    <h2 style="margin:0 0 14px;font-size:19px;color:#0f172a">${escapeApprovalHtml(safeTitle)}${cleanMember ? ` - ${escapeApprovalHtml(cleanMember)}` : ''}</h2>
    ${cleanApprover ? `<p style="margin:0 0 10px;font-size:15px;color:#334155">Hello ${escapeApprovalHtml(cleanApprover)},</p>` : ''}
    ${summaryHtml}
    ${detailsHtml}
    ${extraHtmlBeforeButtons || ''}
    ${buttonsHtml}
    <p style="margin:6px 0 14px;font-size:13px;color:#475569">Tap <strong>${escapeApprovalHtml(approveLabel)}</strong> to confirm or <strong>${escapeApprovalHtml(rejectLabel)}</strong> to decline directly from this email.</p>
    ${extraHtmlAfterButtons || ''}
    ${expiresText ? `<p style="margin:12px 0 0;font-size:13px;color:#475569">${escapeApprovalHtml(cleanApprovalLine(expiresText))}</p>` : ''}
    ${(footerNote || refSuffix) ? `<p style="margin:8px 0 0;font-size:12px;color:#64748b">${escapeApprovalHtml(cleanApprovalLine(footerNote))}${escapeApprovalHtml(refSuffix)}</p>` : ''}
  </div>
</body>
</html>`;

  return {
    subject: safeSubject,
    text: textLines.join('\n'),
    html,
  };
}

/**
 * Branded server-rendered confirmation page displayed to the approver after
 * clicking Approve or Reject from email.
 */
export function renderApprovalResultHtml({
  resultStatus,
  workflowLabel = 'Request',
  memberName = '',
  detail = '',
} = {}) {
  const who = cleanApprovalLine(memberName, 'the member');
  const label = cleanApprovalLine(workflowLabel, 'Request');
  const views = {
    approved: {
      accent: '#059669',
      badge: 'APPROVED',
      heading: `${label} Approved`,
      body: `You approved ${who}'s ${label.toLowerCase()}. No OTP is needed — the update has been applied automatically.`,
    },
    rejected: {
      accent: '#dc2626',
      badge: 'REJECTED',
      heading: `${label} Rejected`,
      body: `This ${label.toLowerCase()} for ${who} was not accepted by coach and will not take effect.`,
    },
    already_approved: {
      accent: '#0284c7',
      badge: 'ALREADY APPROVED',
      heading: 'Already approved',
      body: `This ${label.toLowerCase()} for ${who} was already approved earlier. No duplicate action was taken.`,
    },
    already_rejected: {
      accent: '#64748b',
      badge: 'ALREADY REJECTED',
      heading: 'Already rejected',
      body: `This ${label.toLowerCase()} for ${who} was already rejected earlier. No duplicate action was taken.`,
    },
    cancelled: {
      accent: '#64748b',
      badge: 'CANCELLED',
      heading: 'Request superseded or cancelled',
      body: 'This request was cancelled or replaced by a newer request.',
    },
    expired: {
      accent: '#d97706',
      badge: 'EXPIRED',
      heading: 'Approval link expired',
      body: 'This approval link has expired. Ask the member to send a fresh request.',
    },
    unauthorized: {
      accent: '#dc2626',
      badge: 'UNAUTHORIZED',
      heading: 'Action not authorized',
      body: 'This approval could not be verified for your approver account.',
    },
    not_found: {
      accent: '#dc2626',
      badge: 'NOT FOUND',
      heading: 'Approval request not found',
      body: 'We could not find a matching approval request for this link.',
    },
    invalid: {
      accent: '#dc2626',
      badge: 'INVALID LINK',
      heading: 'Invalid approval link',
      body: 'This approval link is invalid or corrupted.',
    },
    error: {
      accent: '#dc2626',
      badge: 'UNAVAILABLE',
      heading: 'Could not complete approval',
      body: 'We hit a temporary error processing your decision. Please try again.',
    },
  };

  const view = views[resultStatus] || views.invalid;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex" />
  <title>${escapeApprovalHtml(view.heading)} - Wellness Valley</title>
</head>
<body style="margin:0;padding:24px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;background:#f8fafc;color:#0f172a">
  <main style="max-width:460px;margin:32px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:28px 24px;box-shadow:0 6px 20px rgba(15,23,42,0.06)">
    <p style="margin:0 0 12px;font-size:12px;font-weight:700;letter-spacing:0.8px;color:#047857;text-transform:uppercase">Wellness Valley</p>
    <span style="display:inline-block;padding:4px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:0.6px;color:#ffffff;background:${view.accent}">${view.badge}</span>
    <h1 style="margin:14px 0 8px;font-size:22px;line-height:1.25;color:#0f172a">${escapeApprovalHtml(view.heading)}</h1>
    <p style="margin:0 0 10px;font-size:15px;line-height:1.5;color:#334155">${escapeApprovalHtml(view.body)}</p>
    ${detail ? `<p style="margin:8px 0 0;font-size:13px;line-height:1.45;color:#64748b">${escapeApprovalHtml(detail)}</p>` : ''}
    <p style="margin:20px 0 0;font-size:12px;color:#94a3b8">You can close this window and return to Wellness Valley or your inbox.</p>
  </main>
</body>
</html>`;
}
