import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { validateVerifyPinResetToken } from '../../../features/auth/auth.validators.js';
import { verifyPinResetEmailLink } from '../../../features/auth/pin.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') return methodNotAllowed(res);

  return runService(res, () => verifyPinResetEmailLink(validateVerifyPinResetToken(req.query)));
}
