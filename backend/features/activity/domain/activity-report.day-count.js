/**
 * Activity Report day counts for share tables.
 * Posted rows: consecutive posted days ending on that entry date.
 * Not Posted rows: consecutive days without a post, ending on the period end date.
 */

import { IANA_IST, shiftDateYmd, timestampToCalendarYmd } from '../../../shared/lib/datetime/index.js';
import {
  normalizeActivityCreatedAt,
  resolveFoodTimestamp,
} from '../../../shared/lib/datetime/foodTimestamp.js';
import { resolveTimezoneFromMap } from '../../user/domain/userTimezone.js';
import { collectAttendanceFirstPostsPerMemberPerDay } from './activity-report.attendance.js';
import { parseWatchKcalFromTopic } from './watch-calories.helpers.js';

export const ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS = 90;

function isYmd(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function addPostedDate(map, userId, dateYmd) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || !isYmd(dateYmd)) return;
  const key = String(uid);
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(dateYmd);
}

function recordDateYmd(record, {
  foodTimestamp = false,
  timezoneIana = IANA_IST,
  timezoneByUserId = null,
} = {}) {
  try {
    const uid = record?.UserID ?? record?.UserId;
    const tz = resolveTimezoneFromMap(timezoneByUserId, uid, timezoneIana);
    if (foodTimestamp) {
      return resolveFoodTimestamp(record?.CreatedAt, tz).calendarYmd;
    }
    return timestampToCalendarYmd(normalizeActivityCreatedAt(record?.CreatedAt), tz);
  } catch {
    return '';
  }
}

/**
 * @param {object} input
 * @returns {Map<string, Set<string>>}
 */
export function collectActivityReportPostedDatesByUser({
  activityType,
  weightRecords = [],
  educationRecords = [],
  foodRecords = [],
  stepRecords = [],
  watchRecords = [],
  qrAttendanceRecords = [],
  timeWindows = {},
  timezoneIana = IANA_IST,
  timezoneByUserId = null,
  filterFoodByMealTime,
  filterWaterRecords,
} = {}) {
  const posted = new Map();
  const type = String(activityType || '').trim().toLowerCase();

  const addLogs = (records, foodTimestamp = false) => {
    for (const record of records || []) {
      addPostedDate(
        posted,
        record?.UserID ?? record?.UserId,
        recordDateYmd(record, { foodTimestamp, timezoneIana, timezoneByUserId }),
      );
    }
  };

  switch (type) {
    case 'attendance': {
      const breakfastRecords = typeof filterFoodByMealTime === 'function'
        ? filterFoodByMealTime(foodRecords, 'breakfast', timeWindows, timezoneIana, timezoneByUserId)
        : [];
      const lunchRecords = typeof filterFoodByMealTime === 'function'
        ? filterFoodByMealTime(foodRecords, 'lunch', timeWindows, timezoneIana, timezoneByUserId)
        : [];
      const dinnerRecords = typeof filterFoodByMealTime === 'function'
        ? filterFoodByMealTime(foodRecords, 'dinner', timeWindows, timezoneIana, timezoneByUserId)
        : [];
      const waterRecords = typeof filterWaterRecords === 'function'
        ? filterWaterRecords(foodRecords)
        : [];
      const firstPosts = collectAttendanceFirstPostsPerMemberPerDay({
        weightRecords,
        educationRecords,
        breakfastRecords,
        lunchRecords,
        dinnerRecords,
        waterRecords,
        stepRecords,
        watchRecords: (watchRecords || []).filter((row) => parseWatchKcalFromTopic(row.Topic) > 0),
        qrAttendanceRecords,
        timezoneIana,
        timezoneByUserId,
      });
      firstPosts.forEach((row) => addPostedDate(posted, row.userId, row.date));
      break;
    }
    case 'weight':
      addLogs(weightRecords, false);
      break;
    case 'education':
      addLogs(educationRecords, false);
      break;
    case 'breakfast':
    case 'lunch':
    case 'dinner': {
      const meals = typeof filterFoodByMealTime === 'function'
        ? filterFoodByMealTime(foodRecords, type, timeWindows, timezoneIana, timezoneByUserId)
        : [];
      addLogs(meals, true);
      break;
    }
    case 'water': {
      const waterRecords = typeof filterWaterRecords === 'function'
        ? filterWaterRecords(foodRecords)
        : [];
      addLogs(waterRecords, true);
      break;
    }
    case 'calories':
      addLogs(stepRecords, false);
      addLogs(
        (watchRecords || []).filter((row) => parseWatchKcalFromTopic(row.Topic) > 0),
        false,
      );
      break;
    default:
      break;
  }

  return posted;
}

/**
 * Count consecutive matching days walking back from `asOfYmd`.
 * Posted: keep going while that day has a post.
 * Not posted: keep going while that day has no post.
 */
export function resolveActivityReportDayCount({
  postedDates,
  asOfYmd,
  posted = true,
  lookbackDays = ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS,
  timezoneIana = IANA_IST,
} = {}) {
  if (!isYmd(asOfYmd)) return null;
  const dates = postedDates instanceof Set ? postedDates : new Set(postedDates || []);
  const lookback = Math.max(1, Number(lookbackDays) || ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS);
  let count = 0;
  let cursor = asOfYmd;

  for (let i = 0; i < lookback; i += 1) {
    const didPost = dates.has(cursor);
    if (posted) {
      if (!didPost) break;
    } else if (didPost) {
      break;
    }
    count += 1;
    cursor = shiftDateYmd(cursor, -1, timezoneIana);
  }

  if (posted && count === 0) return 1;
  return count;
}

export function resolveActivityReportDayCountLookbackStart({
  records = [],
  startDateYmd,
  endDateYmd,
  lookbackDays = ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS,
  timezoneIana = IANA_IST,
} = {}) {
  let anchor = isYmd(endDateYmd) ? endDateYmd : '';
  if (isYmd(startDateYmd) && (!anchor || startDateYmd < anchor)) anchor = startDateYmd;
  for (const record of records || []) {
    const date = String(record?.date || '').trim();
    if (isYmd(date) && (!anchor || date < anchor)) anchor = date;
  }
  if (!anchor) return '';
  const lookback = Math.max(1, Number(lookbackDays) || ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS);
  return shiftDateYmd(anchor, -(lookback - 1), timezoneIana);
}
