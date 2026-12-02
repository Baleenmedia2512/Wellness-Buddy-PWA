/**
 * Run: node --test backend/features/approvals/__tests__/approvalEmail.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildApprovalButtonsHtml,
  buildApprovalEmail,
  renderApprovalResultHtml,
} from '../domain/approvalEmail.rules.js';

describe('approvalEmail.rules', () => {
  it('builds standardized Approve & Reject email without OTP prompts', () => {
    const mail = buildApprovalEmail({
      subject: 'Kabilan - Community ID approval',
      title: 'Community ID Approval',
      approverName: 'Yasheer',
      memberName: 'Kabilan',
      summaryLines: ['Kabilan asked to claim Community ID WB9900.'],
      detailsRows: [
        { label: 'Member', value: 'Kabilan' },
        { label: 'Community ID', value: 'WB9900' },
      ],
      approveUrl: 'https://wellnessvalley.in/api/approvals/action?token=app123',
      rejectUrl: 'https://wellnessvalley.in/api/approvals/action?token=rej123',
      referenceId: 'req-42',
    });

    assert.equal(mail.subject, 'Kabilan - Community ID approval');
    assert.match(mail.html, /Approve/);
    assert.match(mail.html, /Reject/);
    assert.match(mail.html, /https:\/\/wellnessvalley\.in\/api\/approvals\/action\?token=app123/);
    assert.match(mail.html, /https:\/\/wellnessvalley\.in\/api\/approvals\/action\?token=rej123/);
    assert.match(mail.html, /WB9900/);
    assert.match(mail.text, /Approve: https:\/\/wellnessvalley\.in\/api\/approvals\/action\?token=app123/);
    assert.match(mail.text, /Reject: https:\/\/wellnessvalley\.in\/api\/approvals\/action\?token=rej123/);
    assert.equal(/\botp\b/i.test(mail.html), false);
    assert.equal(/\botp\b/i.test(mail.text), false);
  });

  it('omits buttons gracefully when URLs are empty', () => {
    assert.equal(buildApprovalButtonsHtml({ approveUrl: '', rejectUrl: '' }), '');
  });

  it('renders clear confirmation HTML pages for all decision outcomes', () => {
    const approved = renderApprovalResultHtml({
      resultStatus: 'approved',
      workflowLabel: 'Profile Change',
      memberName: 'Priya',
      detail: 'Updated Phone number.',
    });
    assert.match(approved, /Approved/);
    assert.match(approved, /Priya/);
    assert.match(approved, /No OTP is needed/);

    const rejected = renderApprovalResultHtml({
      resultStatus: 'rejected',
      workflowLabel: 'Transformation',
      memberName: 'Priya',
    });
    assert.match(rejected, /Rejected/);
    assert.match(rejected, /not accepted by coach/i);

    const duplicate = renderApprovalResultHtml({
      resultStatus: 'already_approved',
      workflowLabel: 'Wallet Cash',
      memberName: 'Priya',
    });
    assert.match(duplicate, /Already approved/i);
    assert.match(duplicate, /No duplicate action/);
  });
});
