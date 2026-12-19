import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { saveGaugesDay } from '../../../features/gauges/gauges.service.js';
import { GAUGES_FLAG, GAUGE_FIELDS } from '../../../features/gauges/domain/gauges.rules.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (!isEnabled(GAUGES_FLAG)) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return methodNotAllowed(res);

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const values = Object.fromEntries(GAUGE_FIELDS.map((f) => [f, body[f]]));
  return runService(res, async () => saveGaugesDay({
    userId: body.userId,
    date: body.date,
    values,
  }));
}
