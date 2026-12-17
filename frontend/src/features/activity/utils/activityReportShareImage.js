import { resolveSponsorCoachNames } from '../../../shared/utils/sponsorCoachLabels.js';
import { formatActivityReportTime } from './activityReportShareText.js';

export const ACTIVITY_REPORT_SHARE_CARD_WIDTH = 768;
export const ACTIVITY_REPORT_SHARE_IMAGE_MAX_ROWS = 80;

const SHARE_CARD_HEADER = 176;
const SHARE_CARD_META = 44;
const SHARE_CARD_COLUMN_HEAD = 40;
const SHARE_CARD_ROW = 76;
const SHARE_CARD_FOOTER = 52;

function displayOrDash(value) {
  const text = String(value ?? '').trim();
  if (!text || /^n\/?a$/i.test(text)) return '—';
  return text;
}

/** Active + Education use Invited By; every other category uses Sponsor. */
export function activityReportInvitedByColumnLabel(activityId) {
  const id = String(activityId || '').trim().toLowerCase();
  return id === 'attendance' || id === 'education'
    ? 'Invited By'
    : 'Sponsor';
}

/**
 * Invited-by (or sponsor) plus Ideal Coach when present.
 * @param {object} record
 * @param {string} activityId
 * @returns {string}
 */
export function formatActivityReportShareInvitedByLine(record, activityId) {
  const { sponsorName, idealCoachName } = resolveSponsorCoachNames(record || {});
  const label = activityReportInvitedByColumnLabel(activityId);
  const parts = [`${label}: ${sponsorName || '—'}`];
  if (idealCoachName) parts.push(`Coach: ${idealCoachName}`);
  return parts.join(' · ');
}

export function getActivityReportShareCardHeight(rowCount, remainingCount = 0) {
  const rows = Math.max(0, Number(rowCount) || 0);
  const footer = remainingCount > 0 ? SHARE_CARD_FOOTER : 28;
  return Math.round(
    SHARE_CARD_HEADER
    + SHARE_CARD_META
    + SHARE_CARD_COLUMN_HEAD
    + (rows * SHARE_CARD_ROW)
    + footer,
  );
}

/**
 * Map Activity Report records onto the graphical share card rows.
 */
export function buildActivityReportShareImageModel({
  activityId = 'education',
  activityLabel = 'Activity',
  dateLabel = '',
  scopeLabel = '',
  attendanceLabel = '',
  totalRecords = 0,
  records = [],
} = {}) {
  const list = Array.isArray(records) ? records : [];
  const slice = list.slice(0, ACTIVITY_REPORT_SHARE_IMAGE_MAX_ROWS);
  const total = Number(totalRecords) || list.length;
  const remainingCount = Math.max(0, total - slice.length);

  return {
    activityId,
    activityLabel,
    dateLabel,
    scopeLabel,
    attendanceLabel,
    invitedByLabel: activityReportInvitedByColumnLabel(activityId),
    totalRecords: total,
    remainingCount,
    rows: slice.map((record, index) => {
      const { sponsorName } = resolveSponsorCoachNames(record || {});
      return {
        rank: index + 1,
        name: displayOrDash(record?.memberName),
        invitedByName: sponsorName || '—',
        invitedByLine: formatActivityReportShareInvitedByLine(record, activityId),
        date: displayOrDash(record?.date),
        time: displayOrDash(formatActivityReportTime(record?.time) || record?.time),
      };
    }),
  };
}

export function waitForActivityReportShareCard(getElement, { maxFrames = 24 } = {}) {
  return new Promise((resolve) => {
    let frames = 0;
    const tick = () => {
      frames += 1;
      const el = typeof getElement === 'function' ? getElement() : null;
      if (el && el.offsetHeight > 80 && el.offsetWidth > 80 && frames >= 4) {
        resolve(el);
        return;
      }
      if (frames >= maxFrames) {
        resolve(el || null);
        return;
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(tick);
      } else {
        setTimeout(tick, 16);
      }
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(tick);
    } else {
      setTimeout(tick, 16);
    }
  });
}
