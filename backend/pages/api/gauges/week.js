import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { getGaugesWeek } from '../../../features/gauges/gauges.service.js';
import { GAUGES_FLAG } from '../../../features/gauges/domain/gauges.rules.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (!isEnabled(GAUGES_FLAG)) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'GET') return methodNotAllowed(res);

  return runService(res, async () => getGaugesWeek({
    userId: req.query.userId,
    weekStart: req.query.weekStart,
  }));
}
