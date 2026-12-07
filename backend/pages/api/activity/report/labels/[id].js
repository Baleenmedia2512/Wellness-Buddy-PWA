/**
 * Activity Report Label by id.
 *
 * GET    ?userId= — label detail + members
 * PATCH  { userId, name?, memberIds? }
 * DELETE ?userId= / body { userId }
 */
import { applyCors, methodNotAllowed, runService } from '../../../../../shared/lib/handler.js';
import {
  deleteActivityReportLabel,
  getActivityReportLabel,
  updateActivityReportLabel,
} from '../../../../../features/activity/activity-report-labels.service.js';
import {
  parseActivityReportLabelId,
  parseActivityReportLabelViewerUserId,
  validateUpdateActivityReportLabel,
} from '../../../../../features/activity/activity-report-labels.validators.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, PATCH, DELETE, OPTIONS')) return;

  const labelId = parseActivityReportLabelId({ id: req.query?.id });

  if (req.method === 'GET') {
    return runService(res, () => getActivityReportLabel({
      userId: parseActivityReportLabelViewerUserId(req.query),
      labelId,
    }));
  }

  if (req.method === 'PATCH') {
    return runService(res, () => {
      const userId = parseActivityReportLabelViewerUserId(req.body);
      const patch = validateUpdateActivityReportLabel(req.body || {});
      return updateActivityReportLabel({
        userId,
        labelId,
        name: patch.name,
        memberIds: patch.memberIds,
      });
    });
  }

  if (req.method === 'DELETE') {
    return runService(res, () => {
      const source = { ...(req.query || {}), ...(req.body || {}) };
      return deleteActivityReportLabel({
        userId: parseActivityReportLabelViewerUserId(source),
        labelId,
      });
    });
  }

  return methodNotAllowed(res);
}
