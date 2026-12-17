import { resolveSponsorCoachNames } from '../../../shared/utils/sponsorCoachLabels.js';

export const ACTIVITY_REPORT_SHARE_CARD_WIDTH = 768;
export const ACTIVITY_REPORT_SHARE_IMAGE_MAX_ROWS = 80;

const SHARE_CARD_HEADER = 120;
const SHARE_CARD_DATE = 36;
const SHARE_CARD_COLUMN_HEAD = 32;
const SHARE_CARD_ROW = 30;
const SHARE_CARD_FOOTER = 40;

function displayOrDash(value) {
  const text = String(value ?? '').trim();
  if (!text || /^n\/?a$/i.test(text)) return '—';
  return text;
}

function recordDateKey(record) {
  const date = String(record?.date || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

/** Active + Education use Invited; every other category uses Sponsor. */
export function activityReportInvitedByColumnLabel(activityId) {
  const id = String(activityId || '').trim().toLowerCase();
  return id === 'attendance' || id === 'education'
    ? 'Invited'
    : 'Sponsor';
}

/** Share image time is 24h HH:mm, e.g. 07:00. */
export function formatActivityReportShareEntryTime(time) {
  if (time == null || time === '' || time === 'N/A') return '—';
  const match = /^(\d{1,2}):(\d{2})/.exec(String(time).trim());
  if (!match) return displayOrDash(time);
  const hour = Number.parseInt(match[1], 10);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return displayOrDash(time);
  return `${String(hour).padStart(2, '0')}:${match[2]}`;
}

export function formatActivityReportShareRank(rank) {
  const n = Number(rank);
  if (!Number.isFinite(n) || n < 1) return '—';
  return String(Math.trunc(n)).padStart(2, '0');
}

/**
 * Keep report order, then split into one table per calendar date.
 */
export function groupActivityReportShareRecordsByDate(records, fallbackDate = '') {
  const list = Array.isArray(records) ? records : [];
  const fallback = recordDateKey({ date: fallbackDate }) || displayOrDash(fallbackDate);
  const groups = [];
  const indexByDate = new Map();

  list.forEach((record) => {
    const key = recordDateKey(record) || fallback || '—';
    if (!indexByDate.has(key)) {
      indexByDate.set(key, groups.length);
      groups.push({ date: key, records: [] });
    }
    groups[indexByDate.get(key)].records.push(record);
  });

  return groups.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

export function getActivityReportShareCardHeight(rowCount, remainingCount = 0, groupCount = 1) {
  const rows = Math.max(0, Number(rowCount) || 0);
  const groups = Math.max(1, Number(groupCount) || 1);
  const footer = remainingCount > 0 ? SHARE_CARD_FOOTER : 24;
  return Math.round(
    SHARE_CARD_HEADER
    + (groups * (SHARE_CARD_DATE + SHARE_CARD_COLUMN_HEAD))
    + (rows * SHARE_CARD_ROW)
    + footer,
  );
}

export const ACTIVITY_REPORT_SHARE_NAME_WIDTH = 8;
export const ACTIVITY_REPORT_SHARE_INVITED_WIDTH = 8;
/** Keep each table line short enough for narrow Android / iPhone WhatsApp bubbles. */
export const ACTIVITY_REPORT_SHARE_MOBILE_LINE_MAX = 30;

function padShareColumn(value, width) {
  const text = String(value ?? '');
  if (text.length >= width) return text.slice(0, width);
  return `${text}${' '.repeat(width - text.length)}`;
}

function shareColumnText(value, width) {
  return padShareColumn(truncateActivityReportShareColumn(value, width).trim() || '—', width);
}

export function formatActivityReportShareDayCount(dayCount) {
  if (dayCount == null || dayCount === '') return '—';
  const n = Number(dayCount);
  if (!Number.isFinite(n) || n < 0) return '—';
  return String(Math.trunc(n));
}

/** Keep the first 8 characters. "mohamed yasheer" becomes "mohamed ". */
export function truncateActivityReportShareColumn(value, width = ACTIVITY_REPORT_SHARE_NAME_WIDTH) {
  return String(value ?? '').slice(0, width);
}

/**
 * Structured one-line WhatsApp table.
 * NAME and Invited/Sponsor are 8 characters wide and columns stay aligned.
 * Single spaces keep each line within the mobile bubble width.
 * Triple backticks keep Courier-style type when WhatsApp honors them.
 */
export function buildActivityReportShareTableText(model, { whatsappMonospace = true } = {}) {
  const invitedLabel = model?.invitedByLabel || 'Invited';
  const groups = Array.isArray(model?.groups) ? model.groups : [];
  const tableLines = [];
  const nameWidth = ACTIVITY_REPORT_SHARE_NAME_WIDTH;
  const invitedWidth = ACTIVITY_REPORT_SHARE_INVITED_WIDTH;

  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) tableLines.push('');
    tableLines.push(`Date : ${group.date || '—'}`);
    tableLines.push(
      `${padShareColumn('#', 2)} ${padShareColumn('NAME', nameWidth)} ${padShareColumn(invitedLabel, invitedWidth)} ${padShareColumn('Time', 5)} day`,
    );
    const rows = Array.isArray(group.rows) ? group.rows : [];
    rows.forEach((row) => {
      const name = shareColumnText(row.name, nameWidth);
      const invited = shareColumnText(row.invitedByName, invitedWidth);
      const time = padShareColumn(row.time || '—', 5);
      tableLines.push(
        `${padShareColumn(row.rankLabel, 2)} ${name} ${invited} ${time} ${row.dayCount || '—'}`.trimEnd(),
      );
    });
  });

  if ((model?.remainingCount || 0) > 0) {
    tableLines.push('');
    tableLines.push(
      `… and ${model.remainingCount} more record${model.remainingCount === 1 ? '' : 's'}`,
    );
  }

  const table = tableLines.join('\n');
  const title = `Activity Report — ${model?.activityLabel || 'Activity'}`;
  const headerLines = [title];
  if (model?.dateLabel) headerLines.push(`Period: ${model.dateLabel}`);
  if (model?.scopeLabel) headerLines.push(`Team: ${model.scopeLabel}`);
  if (model?.attendanceLabel) headerLines.push(model.attendanceLabel);
  headerLines.push(`Total records: ${Number(model?.totalRecords) || 0}`);
  const header = headerLines.join('\n');
  if (!whatsappMonospace) return `${header}\n\n${table}`;
  return `${header}\n\n\`\`\`\n${table}\n\`\`\``;
}

export function buildActivityReportShareImageModel({
  activityId = 'education',
  activityLabel = 'Activity',
  dateLabel = '',
  scopeLabel = '',
  attendanceLabel = '',
  fallbackDate = '',
  totalRecords = 0,
  records = [],
  maxRows = ACTIVITY_REPORT_SHARE_IMAGE_MAX_ROWS,
} = {}) {
  const list = Array.isArray(records) ? records : [];
  const limit = Number(maxRows);
  const slice = Number.isFinite(limit) && limit > 0 ? list.slice(0, limit) : list;
  const total = Number(totalRecords) || list.length;
  const remainingCount = Math.max(0, total - slice.length);
  const grouped = groupActivityReportShareRecordsByDate(slice, fallbackDate);

  return {
    activityId,
    activityLabel,
    dateLabel,
    scopeLabel,
    attendanceLabel,
    invitedByLabel: activityReportInvitedByColumnLabel(activityId),
    totalRecords: total,
    remainingCount,
    groups: grouped.map((group) => ({
      date: group.date,
      rows: group.records.map((record, index) => {
        const { sponsorName } = resolveSponsorCoachNames(record || {});
        return {
          rankLabel: formatActivityReportShareRank(index + 1),
          name: displayOrDash(record?.memberName),
          invitedByName: sponsorName || '—',
          time: formatActivityReportShareEntryTime(record?.time),
          dayCount: formatActivityReportShareDayCount(record?.dayCount),
        };
      }),
    })),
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
