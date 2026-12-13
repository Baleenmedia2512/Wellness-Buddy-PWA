import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { submitQrAttendance } from '../../../features/activity/qr-attendance.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return methodNotAllowed(res);

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  return runService(res, () => submitQrAttendance(req.body || {}));
}
