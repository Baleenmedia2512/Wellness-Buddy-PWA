/**
 * Public coach Approve / Reject link handler for testimonial submissions.
 * GET or POST with signed `token` query/body param — no login required.
 */
import { applyCors } from '../../../shared/lib/handler.js';
import { handleCoachDecisionRequest } from '../../../features/testimonials/testimonials.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;

  try {
    const result = await handleCoachDecisionRequest(req);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(result.httpStatus || 200).send(result.html || '');
  } catch (err) {
    console.error('[testimonials/coach-decision]', err?.message || err);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(500).send(
      '<!DOCTYPE html><html><body><p>Something went wrong. Please try again later.</p></body></html>',
    );
  }
}
