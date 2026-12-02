import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { readJsonBody } from '../../../shared/lib/readJsonBody.js';
import { validateVerifyOnboardingEmail } from '../../../features/user/user.validators.js';
import { verifyOnboardingEmail } from '../../../features/user/onboarding-email.service.js';
import { getClientAppVersion } from '../../../shared/lib/client-app-version.js';

export const config = {
  api: { bodyParser: false },
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return methodNotAllowed(res);

  const parsed = await readJsonBody(req);
  if (!parsed.ok) {
    return res.status(400).json({ success: false, message: parsed.message });
  }

  return runService(res, () => verifyOnboardingEmail({
    ...validateVerifyOnboardingEmail(parsed.body),
    appVersion: getClientAppVersion(req),
  }));
}
