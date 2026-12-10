/**
 * Activity Report Labels collection.
 *
 * GET  ?userId=                         — list labels for coach/co-coach seat
 * GET  ?userId=&eligible=1              — eligible members for picker
 * POST { userId, name, memberIds[] }    — create label
 */
import { applyCors, methodNotAllowed, runService } from '../../../../../shared/lib/handler.js';
import {
  createActivityReportLabel,
  listActivityReportLabels,
  listEligibleActivityReportLabelMembers,
} from '../../../../../features/activity/activity-report-labels.service.js';
import {
  parseActivityReportLabelViewerUserId,
  validateCreateActivityReportLabel,
} from '../../../../../features/activity/activity-report-labels.validators.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, POST, OPTIONS')) return;

  if (req.method === 'GET') {
    const userId = parseActivityReportLabelViewerUserId(req.query);
    const wantEligible = req.query?.eligible === '1'
      || req.query?.eligible === 'true'
      || String(req.query?.view || '').toLowerCase() === 'eligible';

    if (wantEligible) {
      return runService(res, () => listEligibleActivityReportLabelMembers({ userId }));
    }
    return runService(res, () => listActivityReportLabels({ userId }));
  }

  if (req.method === 'POST') {
    return runService(res, () => {
      const userId = parseActivityReportLabelViewerUserId(req.body);
      const { name, memberIds } = validateCreateActivityReportLabel(req.body || {});
      return createActivityReportLabel({ userId, name, memberIds });
    });
  }

  return methodNotAllowed(res);
}
