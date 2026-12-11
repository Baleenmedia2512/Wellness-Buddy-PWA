import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { readJsonBody } from '../../../shared/lib/readJsonBody.js';
import {
  validateVerifyPinResetOtp,
  validateVerifyPinResetToken,
} from '../../../features/auth/auth.validators.js';
import {
  verifyPinResetEmailLink,
  verifyPinResetOtp,
} from '../../../features/auth/pin.service.js';
import { rejectIfAppVersionTooOld } from '../../../features/app-version/api/enforce-api.handler.js';

export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;

  if (req.method === 'POST') {
    if (rejectIfAppVersionTooOld(req, res)) return;
    const parsed = await readJsonBody(req);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, message: parsed.message });
    }
    req.body = parsed.body;
    if (rejectIfAppVersionTooOld(req, res)) return;
    return runService(res, () => verifyPinResetOtp(validateVerifyPinResetOtp(parsed.body)));
  }

  if (req.method === 'GET') {
    return runService(res, () => verifyPinResetEmailLink(validateVerifyPinResetToken(req.query)));
  }

  return methodNotAllowed(res);
}
