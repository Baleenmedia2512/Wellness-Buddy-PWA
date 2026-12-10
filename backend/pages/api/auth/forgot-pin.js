import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { readJsonBody } from '../../../shared/lib/readJsonBody.js';
import { validateForgotPin } from '../../../features/auth/auth.validators.js';
import { requestPinReset } from '../../../features/auth/pin.service.js';
import { rejectIfAppVersionTooOld } from '../../../features/app-version/api/enforce-api.handler.js';

export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  if (rejectIfAppVersionTooOld(req, res)) return;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    return res.status(400).json({ success: false, message: parsed.message });
  }

  req.body = parsed.body;
  if (rejectIfAppVersionTooOld(req, res)) return;

  return runService(res, () => requestPinReset({
    ...validateForgotPin(parsed.body),
    req,
  }));
}
