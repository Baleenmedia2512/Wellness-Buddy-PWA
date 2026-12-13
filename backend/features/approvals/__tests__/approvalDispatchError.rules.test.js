import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { throwApprovalDispatchError } from '../domain/approvalDispatchError.rules.js';

describe('throwApprovalDispatchError', () => {
  it('rethrows ValidationError unchanged', () => {
    const original = new ValidationError(400, 'Already pending');
    assert.throws(
      () => throwApprovalDispatchError(original),
      (err) => err === original,
    );
  });

  it('maps self-approver failures to a 400', () => {
    assert.throws(
      () => throwApprovalDispatchError(new Error('Requester cannot be their own approver')),
      (err) => err instanceof ValidationError
        && err.status === 400
        && /own account/i.test(err.message),
    );
  });

  it('maps missing approval table to a 503', () => {
    assert.throws(
      () => throwApprovalDispatchError(new Error("Table 'db.approval_workflow_requests_table' doesn't exist")),
      (err) => err instanceof ValidationError && err.status === 503,
    );
  });

  it('falls back to the provided 502 message', () => {
    assert.throws(
      () => throwApprovalDispatchError(new Error('SMTP timeout'), {
        fallbackMessage: 'Could not email the approval request to your coach. Please try again.',
      }),
      (err) => err instanceof ValidationError
        && err.status === 502
        && /coach/i.test(err.message),
    );
  });
});
