/**
 * POST /api/user/coach-selfie/prepare
 * Reserves a storage path for a 30-second selfie-with-coach video.
 */
import { applyCors, methodNotAllowed, runService } from '../../../../shared/lib/handler.js';
import { prepareCoachSelfieUpload } from '../../../../features/user/coach-selfie-video.service.js';
import { rejectIfAppVersionTooOld } from '../../../../features/app-version/api/enforce-api.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (rejectIfAppVersionTooOld(req, res)) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  return runService(res, () => prepareCoachSelfieUpload(req.body));
}
