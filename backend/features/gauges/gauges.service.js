/**
 * Gauges use-cases — read a Mon–Sun week, save today's counts.
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import { IANA_IST, todayInTimezone } from '../../shared/lib/datetime/index.js';
import { findByUserId } from '../user/user.repository.js';
import * as repo from './data/gauges.repo.js';
import {
  addDaysYmd,
  buildGaugesWeekView,
  isEditableDate,
  isValidYmd,
  normalizeGaugeValues,
  resolveWeekStart,
  weekDatesYmd,
  weekStartYmd,
} from './domain/gauges.rules.js';

async function requireUserId(rawUserId) {
  const user = await findByUserId(rawUserId, '"UserId"');
  if (!user) throw new ValidationError(404, 'User not found');
  return Number(user.UserId);
}

/**
 * @param {{ userId: unknown, weekStart?: unknown }} args
 */
export async function getGaugesWeek({ userId, weekStart }) {
  const uid = await requireUserId(userId);
  const todayYmd = todayInTimezone(IANA_IST);
  const monday = resolveWeekStart(typeof weekStart === 'string' ? weekStart : null, todayYmd);
  const rows = await repo.findGaugesInRange(uid, monday, addDaysYmd(monday, 6));
  return {
    httpStatus: 200,
    body: { ok: true, data: buildGaugesWeekView({ weekStart: monday, todayYmd, rows }) },
  };
}

/**
 * Week bounds (Mon–Sun, IST) for Reports → Gauges. Same rules as the Gauges page.
 * @param {string|null} weekStart
 */
export function resolveGaugesReportWeek(weekStart) {
  const todayYmd = todayInTimezone(IANA_IST);
  const monday = resolveWeekStart(typeof weekStart === 'string' ? weekStart : null, todayYmd);
  return {
    weekStart: monday,
    weekEnd: addDaysYmd(monday, 6),
    today: todayYmd,
    hasNextWeek: monday < weekStartYmd(todayYmd),
    dates: weekDatesYmd(monday),
  };
}

/** Users (of these) who entered any number in the week. */
export function findUsersWithGaugesInWeek(userIds, week) {
  return repo.findUserIdsWithGaugesInRange(userIds, week.weekStart, week.weekEnd);
}

/** Each user's own rows for the week. Keep `userIds` to one page of members. */
export function findGaugesRowsInWeek(userIds, week) {
  return repo.findGaugesForUsersInRange(userIds, week.weekStart, week.weekEnd);
}

/**
 * Save today's counts. Earlier and later dates are rejected.
 * @param {{ userId: unknown, date: unknown, values: Record<string, unknown> }} args
 */
export async function saveGaugesDay({ userId, date, values }) {
  const uid = await requireUserId(userId);
  const dateYmd = String(date || '').trim();
  if (!isValidYmd(dateYmd)) throw new ValidationError(400, 'date must be YYYY-MM-DD');

  const todayYmd = todayInTimezone(IANA_IST);
  if (!isEditableDate(dateYmd, todayYmd)) {
    throw new ValidationError(403, "Only today's numbers can be changed.");
  }

  const normalized = normalizeGaugeValues(values);
  if (!normalized.ok) throw new ValidationError(400, normalized.message);

  await repo.upsertGaugesDay(uid, dateYmd, normalized.values);
  return {
    httpStatus: 200,
    body: { ok: true, data: { date: dateYmd, values: normalized.values } },
  };
}
