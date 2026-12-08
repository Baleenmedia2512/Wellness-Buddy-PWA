/**
 * Validators for Activity Report Labels APIs.
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import {
  ACTIVITY_REPORT_LABEL_MAX_MEMBERS,
  normalizeActivityReportLabelMemberIds,
  validateActivityReportLabelName,
} from './domain/activity-report.labels.js';

/**
 * @param {object} source
 * @returns {number}
 */
export function parseActivityReportLabelViewerUserId(source) {
  const raw = source?.userId ?? source?.viewerUserId;
  const userId = parseInt(raw, 10);
  if (!Number.isFinite(userId) || userId <= 0) {
    throw new ValidationError(400, 'userId is required');
  }
  return userId;
}

/**
 * @param {object} source
 * @returns {number}
 */
export function parseActivityReportLabelId(source) {
  const raw = source?.id ?? source?.labelId;
  const labelId = parseInt(raw, 10);
  if (!Number.isFinite(labelId) || labelId <= 0) {
    throw new ValidationError(400, 'labelId is required');
  }
  return labelId;
}

/**
 * @param {object} body
 * @returns {{ name: string, memberIds: number[] }}
 */
export function validateCreateActivityReportLabel(body) {
  const nameResult = validateActivityReportLabelName(body?.name);
  if (!nameResult.ok) {
    throw new ValidationError(400, nameResult.message);
  }

  const memberIds = normalizeActivityReportLabelMemberIds(body?.memberIds ?? body?.members);
  if (memberIds.length === 0) {
    throw new ValidationError(400, 'Select at least one member for the label');
  }
  if (memberIds.length > ACTIVITY_REPORT_LABEL_MAX_MEMBERS) {
    throw new ValidationError(
      400,
      `A label can include at most ${ACTIVITY_REPORT_LABEL_MAX_MEMBERS} members`,
    );
  }

  return { name: nameResult.name, memberIds };
}

/**
 * @param {object} body
 * @returns {{ name?: string, memberIds?: number[] }}
 */
export function validateUpdateActivityReportLabel(body) {
  const patch = {};
  const hasName = body?.name != null;
  const hasMembers = body?.memberIds != null || body?.members != null;

  if (!hasName && !hasMembers) {
    throw new ValidationError(400, 'Provide a name and/or memberIds to update');
  }

  if (hasName) {
    const nameResult = validateActivityReportLabelName(body.name);
    if (!nameResult.ok) {
      throw new ValidationError(400, nameResult.message);
    }
    patch.name = nameResult.name;
  }

  if (hasMembers) {
    const memberIds = normalizeActivityReportLabelMemberIds(body?.memberIds ?? body?.members);
    if (memberIds.length === 0) {
      throw new ValidationError(400, 'Select at least one member for the label');
    }
    if (memberIds.length > ACTIVITY_REPORT_LABEL_MAX_MEMBERS) {
      throw new ValidationError(
        400,
        `A label can include at most ${ACTIVITY_REPORT_LABEL_MAX_MEMBERS} members`,
      );
    }
    patch.memberIds = memberIds;
  }

  return patch;
}

/**
 * Optional labelId query param for Activity Report.
 * @param {unknown} raw
 * @returns {number|null}
 */
export function parseOptionalActivityReportLabelId(raw) {
  if (raw == null || raw === '') return null;
  const labelId = parseInt(String(raw), 10);
  if (!Number.isFinite(labelId) || labelId <= 0) {
    throw new ValidationError(400, 'labelId must be a positive number');
  }
  return labelId;
}
