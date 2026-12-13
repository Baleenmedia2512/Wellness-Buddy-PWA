/**
 * POST /api/coach-portfolio/book-consultation
 * Anonymous visitor consultation request → email published coach.
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { submitBookConsultation } from '../../../features/coach-portfolio/api/book-consultation.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  return runService(res, () => submitBookConsultation(req));
}
