/**
 * Map centralized-approval dispatch failures to user-facing ValidationErrors.
 * Call sites previously swallowed every failure as a generic 502.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';

/**
 * @param {unknown} error
 * @param {{
 *   fallbackMessage?: string,
 *   selfApproverMessage?: string,
 * }} [options]
 * @returns {never}
 */
export function throwApprovalDispatchError(error, {
  fallbackMessage = 'Could not email the approval request. Please try again.',
  selfApproverMessage = 'Your coach link points to your own account, so this approval cannot be completed that way. Ask your centre to link a different coach.',
} = {}) {
  if (error instanceof ValidationError) {
    throw error;
  }

  const message = String(error?.message || error || '').trim();

  if (/Requester cannot be their own approver/i.test(message)) {
    throw new ValidationError(400, selfApproverMessage);
  }
  if (/Valid approverEmail is required/i.test(message)) {
    throw new ValidationError(400, 'Your coach has no email on file, so we cannot send the approval request.');
  }
  if (/doesn'?t exist|ER_NO_SUCH_TABLE|1146/i.test(message)) {
    throw new ValidationError(
      503,
      'Approval storage is not ready yet. Please try again in a moment.',
    );
  }

  throw new ValidationError(502, fallbackMessage);
}
