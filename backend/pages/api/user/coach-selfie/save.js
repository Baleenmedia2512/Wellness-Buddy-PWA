/**
 * POST /api/user/coach-selfie/save
 * Stores the uploaded path on the team row and returns a short playback URL.
 */
import { applyCors, methodNotAllowed, runService } from '../../../../shared/lib/handler.js';
import { saveCoachSelfieVideo } from '../../../../features/user/coach-selfie-video.service.js';
import { rejectIfAppVersionTooOld } from '../../../../features/app-version/api/enforce-api.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (rejectIfAppVersionTooOld(req, res)) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  return runService(res, () => saveCoachSelfieVideo(req.body));
}
