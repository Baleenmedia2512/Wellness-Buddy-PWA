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

/** Active + Education use Invited By; every other category uses Sponsor. */
export function activityReportInvitedByColumnLabel(activityId) {
  const id = String(activityId || '').trim().toLowerCase();
  return id === 'attendance' || id === 'education'
    ? 'Invited By'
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

export const ACTIVITY_REPORT_SHARE_NAME_WIDTH = 10;
export const ACTIVITY_REPORT_SHARE_INVITED_WIDTH = 10;

function padShareColumn(value, width) {
  const text = String(value ?? '');
  if (text.length >= width) return text.slice(0, width);
  return `${text}${' '.repeat(width - text.length)}`;
}

/** Keep the first 10 characters. "mohamed yasheer" becomes "mohamed ya". */
export function truncateActivityReportShareColumn(value, width = ACTIVITY_REPORT_SHARE_NAME_WIDTH) {
  return String(value ?? '').slice(0, width);
}

/**
 * Structured WhatsApp table: NAME and Invited By/Sponsor are 10 characters wide.
 * Triple backticks keep Courier-style type.
 */
export function buildActivityReportShareTableText(model, { whatsappMonospace = true } = {}) {
  const invitedLabel = model?.invitedByLabel || 'Invited By';
  const groups = Array.isArray(model?.groups) ? model.groups : [];
  const tableLines = [];
  const nameWidth = ACTIVITY_REPORT_SHARE_NAME_WIDTH;
  const invitedWidth = ACTIVITY_REPORT_SHARE_INVITED_WIDTH;

  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) tableLines.push('');
    tableLines.push(`Date : ${group.date || '—'}`);
    tableLines.push(
      `#   ${padShareColumn('NAME', nameWidth)}  ${padShareColumn(invitedLabel, invitedWidth)}  Entry Time`,
    );
    const rows = Array.isArray(group.rows) ? group.rows : [];
    rows.forEach((row) => {
      const name = padShareColumn(truncateActivityReportShareColumn(row.name, nameWidth), nameWidth);
      const invited = padShareColumn(
        truncateActivityReportShareColumn(row.invitedByName, invitedWidth),
        invitedWidth,
      );
      tableLines.push(
        `${padShareColumn(row.rankLabel, 2)}  ${name}  ${invited}  ${row.time || '—'}`.trimEnd(),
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
  if (!whatsappMonospace) return `${title}\n\n${table}`;
  return `${title}\n\n\`\`\`\n${table}\n\`\`\``;
}

export function buildActivityReportShareImageModel({
  activityId = 'education',
  activityLabel = 'Activity',
  dateLabel = '',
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
