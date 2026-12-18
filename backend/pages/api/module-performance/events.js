/**
 * POST /api/module-performance/events — record a latency sample
 * GET  /api/module-performance/events — list samples for a user
 */
import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import {
  listModulePerformanceEvents,
  recordModulePerformanceEvent,
} from '../../../features/module-performance/api/modulePerformance.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;
  if (!isEnabled('ff.module-performance')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method === 'POST') {
    return runService(res, async () => recordModulePerformanceEvent(req.body));
  }
  if (req.method === 'GET') {
    return runService(res, async () => listModulePerformanceEvents(req.query));
  }
  return methodNotAllowed(res);
}
