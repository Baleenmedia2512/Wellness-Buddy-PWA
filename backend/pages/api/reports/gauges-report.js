/**
 * GET /api/reports/gauges-report
 *
 * Query: coachId (required), weekStart (YYYY-MM-DD, optional → current IST week),
 * scope (direct|full, default direct).
 *
 * Authorization: coachId is supplied by the client, same as the other report
 * endpoints; it should be re-derived from the session once session middleware
 * is wired here (claude.md §3).
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { GAUGES_FLAG } from '../../../features/gauges/domain/gauges.rules.js';
import { getGaugesTeamReport } from '../../../features/reports/gauges-report.service.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (!isEnabled(GAUGES_FLAG)) {
    return res.status(404).json({ success: false, message: 'Feature not enabled' });
  }
  if (req.method !== 'GET') return methodNotAllowed(res);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  return runService(res, async () => getGaugesTeamReport(req.query));
}
