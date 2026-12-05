/**
 * POST /api/user/coach-selfie/chunk
 * One base64 chunk of the selfie video. Assembles on the last chunk.
 */
import { applyCors, methodNotAllowed, runService } from '../../../../shared/lib/handler.js';
import { uploadCoachSelfieChunk } from '../../../../features/user/coach-selfie-video.service.js';
import { rejectIfAppVersionTooOld } from '../../../../features/app-version/api/enforce-api.handler.js';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (rejectIfAppVersionTooOld(req, res)) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  return runService(res, () => uploadCoachSelfieChunk(req.body));
}
