/**
 * POST /api/testimonials/portfolio-like
 * Coach: toggle heart/like on a Team Testimony member card to include/exclude
 * them from the coach's Digital Portfolio public website.
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { togglePortfolioTestimonialLike } from '../../../features/testimonials/testimonials.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (req.method !== 'POST') return methodNotAllowed(res);
  return runService(res, () => togglePortfolioTestimonialLike(req.body));
}
