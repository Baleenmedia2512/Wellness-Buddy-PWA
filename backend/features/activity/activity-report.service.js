/**
 * Activity Report Service
 * Orchestrates activity report generation for downline members
 */
import { ValidationError } from '../../shared/lib/ValidationError.js';
import * as repo from './activity-report.repository.js';
import * as qrRepo from './qr-attendance.repository.js';
import {
  buildOwnedClubNameSet,
  buildQrDirectSponsorSet,
  filterQrAttendanceRowsForScope,
  isQrRowAtOwnedClub,
} from './domain/qr-attendance.rules.js';
import { findActiveCentersByOwnerIds } from '../nutrition-centers/centers.repository.js';
import { resolveActivityReportUserIds } from './domain/activity-report.scope.js';
import {
  ACTIVITY_REPORT_ATTENDANCE,
  buildNotPostedSummaryCounts,
  collectAttendanceFirstPostsPerMemberPerDay,
  isNotAttendedActivityReport,
  resolveActivityReportTableUserIds,
} from './domain/activity-report.attendance.js';
import { lookupActivityReportMemberMeta } from './domain/activity-report.hierarchy.js';
import {
  approxJsonBytes,
  createActivityReportPerf,
} from './domain/activity-report.perf.js';
import {
  ACTIVITY_REPORT_DEFAULT_PAGE_SIZE,
  activityReportColumnFiltersCacheToken,
  buildActivityReportPaginationMeta,
  collectActivityReportClubNames,
  collectActivityReportFilterOptions,
  emptyActivityReportFilterOptions,
  activityReportSortUsesSponsor,
  paginateActivityReportRecords,
  slicePreparedActivityReportRows,
} from './domain/activity-report.pagination.js';
import { getUserTimezoneIana, getUserTimezonesIanaMap, resolveTimezoneFromMap } from '../user/domain/userTimezone.js';
import {
  IANA_IST,
  parseRelativeDateRangeYmd,
  timestampToCalendarYmd,
  timeOfDayInTimezone,
} from '../../shared/lib/datetime/index.js';
import {
  ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS,
  collectActivityReportPostedDatesByUser,
  resolveActivityReportDayCount,
  resolveActivityReportDayCountLookbackStart,
} from './domain/activity-report.day-count.js';
import {
  normalizeActivityCreatedAt,
  resolveFoodTimestamp,
} from '../../shared/lib/datetime/foodTimestamp.js';
import { resolveSponsorAndIdealCoachForMembers } from '../../utils/sponsorCoachResolution.js';
import { filterPublicAggregateUsers } from '../user/domain/aggregate-eligibility.rules.js';
import { parseWatchKcalFromTopic } from './domain/watch-calories.helpers.js';
import {
  buildUserWeightRowsAsc,
  collectUserIdsMissingPreviousWeight,
  mergePriorWeightRows,
  resolvePreviousWeightKg,
} from './domain/activity-report.weight.js';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import * as hiddenRepo from './activity-report-hidden.repository.js';
import {
  activityReportHiddenCacheToken,
  excludeHiddenActivityReportUserIds,
} from './domain/activity-report.hidden-users.js';
import {
  applyActivityReportLabelFilter,
  resolveActivityReportLabelMemberIdsForViewer,
} from './activity-report-labels.service.js';

function emptyPagination(page = 1, limit = ACTIVITY_REPORT_DEFAULT_PAGE_SIZE) {
  return buildActivityReportPaginationMeta(0, page, limit);
}

/**
 * Attach sponsor + ideal-coach fields onto a member info object (ADR-0007).
 * coachName stays as sponsor alias for older clients.
 */
function applySponsorFields(info, resolved) {
  const sponsorName = resolved?.sponsorName || null;
  info.coachName = sponsorName || 'N/A';
  info.sponsorName = sponsorName || 'N/A';
  info.idealCoachId = resolved?.idealCoachId || null;
  info.idealCoachName = resolved?.idealCoachName || null;
  return info;
}

/**
 * Fields to attach on every activity report row for Sponsor / Ideal Coach.
 */
function sponsorCoachRowFields(member) {
  return {
    coachName: member.coachName || 'N/A',
    sponsorName: member.sponsorName || member.coachName || 'N/A',
    idealCoachId: member.idealCoachId || null,
    idealCoachName: member.idealCoachName || null,
    level: Number.isFinite(Number(member.level)) ? Number(member.level) : null,
    memberType: member.memberType === 'sponsor' ? 'sponsor' : 'member',
  };
}

function applyHierarchyFields(info, userId, memberMeta) {
  const { level, memberType } = lookupActivityReportMemberMeta(userId, memberMeta);
  info.level = level;
  info.memberType = memberType;
  return info;
}

/**
 * Resolve date range using the requesting user's timezone (coach calendar for
 * relative presets). Per-member wall clocks / meal windows use owner TZ maps.
 */
async function resolveReportDateRange(userId, dateRange, customStart, customEnd) {
  const timezoneIana = await getUserTimezoneIana(userId);
  return {
    timezoneIana,
    ...parseRelativeDateRangeYmd(dateRange, customStart, customEnd, timezoneIana),
  };
}

/**
 * Extract date and time from a stored timestamp in the record owner's timezone.
 * Weight/education (and other non-food activity) CreatedAt is IST wall-clock;
 * strip driver-added `Z` via normalizeActivityCreatedAt so Reg. Time matches Diary.
 */
export function extractDateTime(timestamp, timezoneIana, { food = false } = {}) {
  if (food) {
    const { calendarYmd, timeOfDay } = resolveFoodTimestamp(timestamp, timezoneIana);
    return { date: calendarYmd, time: timeOfDay };
  }
  const utcIso = normalizeActivityCreatedAt(timestamp);
  return {
    date: timestampToCalendarYmd(utcIso, timezoneIana),
    time: timeOfDayInTimezone(utcIso, timezoneIana),
  };
}

function ownerTz(timezoneByUserId, userId, fallback) {
  return resolveTimezoneFromMap(timezoneByUserId, userId, fallback);
}

async function loadViewerOwnedClubNames(viewerUserId) {
  const ownerId = Number(viewerUserId);
  if (!Number.isFinite(ownerId) || ownerId <= 0) return [];
  try {
    const centers = await findActiveCentersByOwnerIds([ownerId]);
    return [...new Set(
      (centers || [])
        .map((center) => String(center?.center_name || '').trim())
        .filter(Boolean),
    )];
  } catch {
    return [];
  }
}

async function loadScopedQrAttendanceRecords({
  userIds,
  scopeUserIds,
  viewerUserId,
  teamScope,
  labelId = null,
  hiddenIds = [],
  sharedSponsorIds = [],
  ownedClubNames = null,
  startDate,
  endDate,
  timezoneIana,
}) {
  const baseIds = Array.isArray(userIds)
    ? userIds
    : (Array.isArray(scopeUserIds) ? scopeUserIds : []);
  const viewerNum = Number(viewerUserId);
  const scopeIds = [...new Set([
    ...baseIds.map(Number).filter(Number.isFinite),
    ...(Number.isFinite(viewerNum) ? [viewerNum] : []),
  ])];
  const ownedClubs = Array.isArray(ownedClubNames)
    ? ownedClubNames
    : (teamScope === 'mine' ? [] : await loadViewerOwnedClubNames(viewerUserId));
  if (scopeIds.length === 0 && ownedClubs.length === 0) return [];
  const sharedIds = (Array.isArray(sharedSponsorIds) ? sharedSponsorIds : [])
    .map(Number)
    .filter(Number.isFinite);
  const raw = await qrRepo.fetchQrAttendanceRecords({
    sponsorUserIds: teamScope === 'mine' ? [] : [...new Set([...scopeIds, ...sharedIds])],
    matchedUserIds: teamScope === 'mine' ? [viewerUserId] : [],
    clubNames: teamScope === 'mine' ? [] : ownedClubs,
    startDate,
    endDate,
    timezoneIana,
  });
  const scoped = filterQrAttendanceRowsForScope(raw, {
    teamScope,
    viewerUserId,
    scopeUserIds: scopeIds,
    sharedSponsorIds: sharedIds,
    ownedClubNames: ownedClubs,
  });
  const hiddenSet = new Set((hiddenIds || []).map(Number).filter(Number.isFinite));
  const scopeSet = new Set(scopeIds.map(Number).filter(Number.isFinite));
  return scoped.filter((row) => {
    const matchedId = row?.MatchedUserId != null ? Number(row.MatchedUserId) : null;
    if (matchedId != null && hiddenSet.has(matchedId)) return false;
    if (labelId && (matchedId == null || !scopeSet.has(matchedId))) return false;
    return true;
  });
}

function buildSummaryCounts({
  weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, qrAttendanceRecords = [], timeWindows, timezoneIana, timezoneByUserId,
}) {
  const breakfast = new Set();
  const lunch = new Set();
  const dinner = new Set();

  const breakfastWindow = timeWindows?.breakfast;
  const lunchWindow = timeWindows?.lunch;
  const dinnerWindow = timeWindows?.dinner;

  for (const record of foodRecords || []) {
    const uid = parseInt(record.UserID, 10);
    if (!Number.isFinite(uid)) continue;

    if (repo.isReportNonMealRecord(record)) continue;

    try {
      const tz = resolveTimezoneFromMap(
        timezoneByUserId,
        record.UserID ?? record.UserId,
        timezoneIana,
      );
      const { timeOfDay } = resolveFoodTimestamp(record.CreatedAt, tz);
      if (breakfastWindow && timeOfDay >= breakfastWindow.start && timeOfDay <= breakfastWindow.end) {
        breakfast.add(uid);
      }
      if (lunchWindow && timeOfDay >= lunchWindow.start && timeOfDay <= lunchWindow.end) {
        lunch.add(uid);
      }
      if (dinnerWindow && timeOfDay >= dinnerWindow.start && timeOfDay <= dinnerWindow.end) {
        dinner.add(uid);
      }
    } catch {
      /* skip malformed timestamps */
    }
  }

  const waterUsers = new Set(
    repo.filterWaterRecords(foodRecords || [])
      .map((record) => parseInt(record.UserID, 10))
      .filter((id) => Number.isFinite(id)),
  );

  const exerciseUsers = new Set();
  for (const record of stepRecords || []) {
    const uid = parseInt(record.UserId, 10);
    if (Number.isFinite(uid)) exerciseUsers.add(uid);
  }
  for (const record of watchRecords || []) {
    const uid = parseInt(record.UserId, 10);
    if (Number.isFinite(uid) && parseWatchKcalFromTopic(record.Topic) > 0) {
      exerciseUsers.add(uid);
    }
  }

  const weightUsers = new Set(
    (weightRecords || [])
      .map((r) => parseInt(r.UserId, 10))
      .filter(Number.isFinite),
  );
  const educationUsers = new Set(
    (educationRecords || [])
      .map((r) => parseInt(r.UserId, 10))
      .filter(Number.isFinite),
  );
  const attendanceUsers = new Set([
    ...weightUsers,
    ...educationUsers,
    ...breakfast,
    ...lunch,
    ...dinner,
    ...waterUsers,
    ...exerciseUsers,
  ]);
  const qrGuestKeys = new Set();
  for (const r of qrAttendanceRecords || []) {
    const matchedId = parseInt(r?.MatchedUserId, 10);
    if (Number.isFinite(matchedId) && matchedId > 0) {
      attendanceUsers.add(matchedId);
    } else {
      const guestKey = String(r?.NormalizedPhone || r?.Phone || r?.Id || '').trim();
      if (guestKey) qrGuestKeys.add(guestKey);
    }
  }

  return {
    attendance: attendanceUsers.size + qrGuestKeys.size,
    weight: weightUsers.size,
    education: educationUsers.size + qrGuestKeys.size,
    breakfast: breakfast.size,
    lunch: lunch.size,
    dinner: dinner.size,
    water: waterUsers.size,
    calories: exerciseUsers.size,
    _attendanceExistingUsers: attendanceUsers,
  };
}

function buildSummaryAndNotPosted(summaryInput, scopeUserIds) {
  const raw = buildSummaryCounts(summaryInput);
  const { _attendanceExistingUsers, ...summary } = raw;
  const scopeSet = new Set((scopeUserIds || []).map(Number).filter(Number.isFinite));
  let postedInScopeCount = 0;
  for (const uid of _attendanceExistingUsers || []) {
    if (scopeSet.has(Number(uid))) postedInScopeCount += 1;
  }
  const notPostedSummary = buildNotPostedSummaryCounts(
    { ...summary, attendance: postedInScopeCount },
    scopeUserIds,
  );
  return { summary, notPostedSummary };
}

function buildMemberSummaryList(userIds, memberMap, educationRecords, timezoneIana, timezoneByUserId) {
  const dedupedEducation = repo.dedupeFirstLogPerMemberPerDay(
    educationRecords,
    timezoneIana,
    { timezoneByUserId },
  );
  const countMap = {};
  dedupedEducation.forEach((record) => {
    const key = String(record.UserId);
    countMap[key] = (countMap[key] || 0) + 1;
  });

  const memberList = userIds.map((uid) => {
    const info = memberMap[uid] || memberMap[String(uid)] || {};
    return {
      userId: uid,
      memberName: info.name || 'N/A',
      ...sponsorCoachRowFields(info),
      educationCount: countMap[String(uid)] || 0,
    };
  }).sort((a, b) => b.educationCount - a.educationCount);

  const attended = memberList.filter((m) => m.educationCount > 0).length;
  const notAttended = memberList.length - attended;
  const totalCount = memberList.reduce((sum, m) => sum + m.educationCount, 0);
  const topMember = memberList[0]?.educationCount > 0 ? memberList[0] : null;
  const avgAttendance = memberList.length > 0
    ? Math.round((totalCount / memberList.length) * 10) / 10
    : 0;

  return {
    members: memberList,
    stats: {
      totalMembers: memberList.length,
      attended,
      notAttended,
      topMember: topMember ? { name: topMember.memberName, count: topMember.educationCount } : null,
      avgAttendance,
    },
  };
}

function buildSimpleMemberMap(members, sponsorByUser) {
  const memberMap = {};
  members.forEach((member) => {
    const resolved = sponsorByUser?.get(String(member.UserId));
    const info = applySponsorFields({
      name: member.UserName || 'N/A',
      phone: member.PhoneNumber || 'N/A',
    }, resolved);
    memberMap[member.UserId] = info;
    memberMap[String(member.UserId)] = info;
  });
  return memberMap;
}

function buildDetailMemberMap(members, sponsorByUser, memberMeta) {
  const memberMap = {};
  members.forEach((member) => {
    const resolved = sponsorByUser?.get(String(member.UserId));
    const info = applyHierarchyFields(applySponsorFields({
      name: member.UserName || 'N/A',
      phone: member.PhoneNumber || 'N/A',
      email: member.Email || '',
      city: 'N/A',
      village: 'N/A',
      role: member.Role || 'member',
    }, resolved), member.UserId, memberMeta);
    memberMap[member.UserId] = info;
    memberMap[String(member.UserId)] = info;
  });
  return memberMap;
}

/** AnalysisData is large — only water volume needs it. Meals use ProcessedBy + time windows. */
function needsFoodAnalysisData(activityType) {
  return activityType === 'water';
}

function collectTimezoneUserIds(weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, qrAttendanceRecords = []) {
  return [...new Set([
    ...(weightRecords || []).map((r) => r.UserId).filter(Boolean),
    ...(educationRecords || []).map((r) => r.UserId).filter(Boolean),
    ...(foodRecords || []).map((r) => r.UserID || r.UserId).filter(Boolean),
    ...(stepRecords || []).map((r) => r.UserId).filter(Boolean),
    ...(watchRecords || []).map((r) => r.UserId).filter(Boolean),
    ...(qrAttendanceRecords || []).map((r) => r.MatchedUserId || r.SponsorUserId).filter(Boolean),
  ].map(String))];
}

/**
 * Attach sponsor / ideal-coach labels onto an already-built page of rows.
 * Avoids walking the full hierarchy for every member in the filtered set.
 */
async function attachSponsorsToRecords(records, { viewerUserId, membersById }) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return list;

  const pageMembers = [];
  const seen = new Set();
  for (const row of list) {
    const uid = row?.userId;
    if (uid == null || seen.has(String(uid))) continue;
    seen.add(String(uid));
    const member = membersById.get(String(uid));
    if (member) {
      pageMembers.push({
        userId: member.UserId,
        coachId: member.CoachId,
        role: member.Role,
      });
    } else {
      pageMembers.push({ userId: uid, coachId: undefined, role: 'member' });
    }
  }

  const sponsorByUser = await resolveSponsorAndIdealCoachForMembers(pageMembers, {
    viewerUserId,
    // Invited By / Sponsor column: skip inactive CoachId parents (rollup parent).
    preferActiveSponsor: true,
  });

  return list.map((row) => {
    const resolved = sponsorByUser.get(String(row.userId));
    if (!resolved) return row;
    return {
      ...row,
      coachName: resolved.sponsorName || row.coachName || 'N/A',
      sponsorName: resolved.sponsorName || row.sponsorName || 'N/A',
      idealCoachId: resolved.idealCoachId || null,
      idealCoachName: resolved.idealCoachName || null,
    };
  });
}

/**
 * Build → (optional full sponsor enrich for coach search) → paginate →
 * page-only sponsor enrich when search is empty.
 */
function buildNotAttendedDetailRecords(members, memberMap) {
  return (members || []).map((member) => {
    const info = memberMap?.[member.UserId] || memberMap?.[String(member.UserId)] || {};
    return {
      userId: member.UserId,
      memberName: info.name || member.UserName || 'N/A',
      city: info.city || 'N/A',
      village: info.village || 'N/A',
      phone: info.phone || member.PhoneNumber || 'N/A',
      ...sponsorCoachRowFields(info),
      date: null,
      time: null,
      clubName: 'N/A',
      attendanceStatus: ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED,
    };
  });
}

async function buildPagedActivityRecords({
  activityType,
  members,
  viewerUserId,
  memberMeta,
  timezoneIana,
  timezoneByUserId,
  weightRecords,
  educationRecords,
  foodRecords,
  stepRecords,
  watchRecords,
  qrAttendanceRecords = [],
  timeWindows,
  paginationOpts,
  attendanceStatus = ACTIVITY_REPORT_ATTENDANCE.POSTED,
  startDateYmd = null,
  endDateYmd = null,
  hiddenUserIds = [],
  teamScope = 'full',
  scopeUserIds = [],
  qrSharedSponsorIds = [],
  ownedClubNames = null,
  labelId = null,
}) {
  const search = String(paginationOpts.search || '').trim();
  // Sponsor/coach search, export, and sponsor-column sort need names on every
  // row before the full set is ordered. Other sorts enrich only the page.
  const needsFullSponsorPass = Boolean(search)
    || Boolean(paginationOpts.exportAll)
    || activityReportSortUsesSponsor(paginationOpts.sort);

  let sponsorByUser = null;
  if (needsFullSponsorPass) {
    sponsorByUser = await resolveSponsorAndIdealCoachForMembers(
      members.map((m) => ({ userId: m.UserId, coachId: m.CoachId, role: m.Role })),
      { viewerUserId, preferActiveSponsor: true },
    );
  }

  const memberMap = buildDetailMemberMap(members, sponsorByUser, memberMeta);
  const notAttended = isNotAttendedActivityReport(attendanceStatus);
  const allRecords = notAttended
    ? buildNotAttendedDetailRecords(members, memberMap)
    : (await buildDetailRecordsFromBundle({
      activityType,
      viewerUserId,
      memberMap,
      memberMeta,
      timezoneIana,
      timezoneByUserId,
      weightRecords,
      educationRecords,
      foodRecords,
      stepRecords,
      watchRecords,
      qrAttendanceRecords,
      timeWindows,
      startDateYmd,
    })).map((row) => ({
      ...row,
      attendanceStatus: ACTIVITY_REPORT_ATTENDANCE.POSTED,
    }));

  // Posted rows come straight from activity logs — drop globally hidden members.
  const hiddenSet = new Set(
    (Array.isArray(hiddenUserIds) ? hiddenUserIds : [])
      .map(Number)
      .filter((id) => Number.isFinite(id)),
  );
  const visibleRecords = hiddenSet.size === 0
    ? allRecords
    : allRecords.filter((row) => row.userId == null || !hiddenSet.has(Number(row.userId)));

  const recordsWithDayCounts = await enrichActivityReportDayCounts(visibleRecords, {
    activityType,
    attendanceStatus,
    startDateYmd,
    endDateYmd,
    timezoneIana,
    timezoneByUserId,
    timeWindows,
    viewerUserId,
    teamScope,
    scopeUserIds,
    hiddenUserIds,
    qrSharedSponsorIds,
    ownedClubNames,
    labelId,
  });

  const paged = paginateActivityReportRecords(recordsWithDayCounts, paginationOpts);
  const availableClubs = collectActivityReportClubNames(recordsWithDayCounts);
  const availableFilters = collectActivityReportFilterOptions(recordsWithDayCounts);

  if (needsFullSponsorPass) {
    return { ...paged, availableClubs, availableFilters };
  }

  const membersById = new Map(members.map((m) => [String(m.UserId), m]));
  const enrichedPage = await attachSponsorsToRecords(paged.records, {
    viewerUserId,
    membersById,
  });
  return {
    ...paged,
    records: enrichedPage,
    availableClubs,
    availableFilters,
  };
}

function mergeTimezoneMaps(left, right) {
  const map = new Map();
  const add = (src) => {
    if (!src) return;
    if (src instanceof Map) {
      for (const [key, value] of src.entries()) map.set(String(key), value);
      return;
    }
    for (const [key, value] of Object.entries(src)) map.set(String(key), value);
  };
  add(left);
  add(right);
  return map;
}

/**
 * Attach consecutive posted / not-posted day counts onto detail rows.
 * Additive field: older clients ignore `dayCount`.
 */
async function enrichActivityReportDayCounts(records, {
  activityType,
  attendanceStatus,
  startDateYmd,
  endDateYmd,
  timezoneIana,
  timezoneByUserId,
  timeWindows,
  viewerUserId,
  teamScope,
  scopeUserIds,
  hiddenUserIds,
  qrSharedSponsorIds,
  ownedClubNames,
  labelId,
}) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return list;

  const notPosted = isNotAttendedActivityReport(attendanceStatus);
  const userIds = [...new Set(
    list.map((row) => Number(row?.userId)).filter((id) => Number.isFinite(id)),
  )];

  try {
    const lookbackStart = resolveActivityReportDayCountLookbackStart({
      records: list,
      startDateYmd,
      endDateYmd,
      lookbackDays: ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS,
      timezoneIana,
    });
    const lookbackEnd = endDateYmd || startDateYmd;
    const mergedTz = userIds.length > 0
      ? mergeTimezoneMaps(timezoneByUserId, await getUserTimezonesIanaMap(userIds))
      : mergeTimezoneMaps(timezoneByUserId, null);

    let postedDatesByUser = new Map();
    if (userIds.length > 0 && lookbackStart && lookbackEnd) {
      const isAttendance = activityType === 'attendance';
      const needsFood = isAttendance || ['breakfast', 'lunch', 'dinner', 'water'].includes(activityType);
      const [
        weightRecords,
        educationRecords,
        foodRecords,
        stepRecords,
        watchRecords,
        qrAttendanceRecords,
      ] = await Promise.all([
        isAttendance || activityType === 'weight'
          ? repo.fetchWeightRecords(userIds, lookbackStart, lookbackEnd, timezoneIana)
          : Promise.resolve([]),
        isAttendance || activityType === 'education'
          ? repo.fetchEducationRecords(userIds, lookbackStart, lookbackEnd, timezoneIana)
          : Promise.resolve([]),
        needsFood
          ? repo.fetchFoodRecords(userIds, lookbackStart, lookbackEnd, timezoneIana, {
            includeAnalysisData: isAttendance || activityType === 'water',
          })
          : Promise.resolve([]),
        isAttendance || activityType === 'calories'
          ? repo.fetchStepRecords(userIds, lookbackStart, lookbackEnd, timezoneIana)
          : Promise.resolve([]),
        isAttendance || activityType === 'calories'
          ? repo.fetchWatchCalorieRecords(userIds, lookbackStart, lookbackEnd, timezoneIana)
          : Promise.resolve([]),
        isAttendance
          ? loadScopedQrAttendanceRecords({
            startDate: lookbackStart,
            endDate: lookbackEnd,
            timezoneIana,
            teamScope,
            viewerUserId,
            scopeUserIds,
            hiddenIds: hiddenUserIds,
            sharedSponsorIds: qrSharedSponsorIds,
            ownedClubNames,
            labelId,
          })
          : Promise.resolve([]),
      ]);

      postedDatesByUser = collectActivityReportPostedDatesByUser({
        activityType,
        weightRecords,
        educationRecords,
        foodRecords,
        stepRecords,
        watchRecords,
        qrAttendanceRecords,
        timeWindows,
        timezoneIana,
        timezoneByUserId: mergedTz,
        filterFoodByMealTime: repo.filterFoodByMealTime,
        filterWaterRecords: repo.filterWaterRecords,
      });
    }

    return list.map((record) => {
      const uid = Number(record?.userId);
      if (!Number.isFinite(uid)) {
        return { ...record, dayCount: notPosted ? null : 1 };
      }
      const tz = resolveTimezoneFromMap(mergedTz, uid, timezoneIana);
      const asOfYmd = notPosted
        ? (endDateYmd || startDateYmd || record?.date)
        : (record?.date || endDateYmd || startDateYmd);
      return {
        ...record,
        dayCount: resolveActivityReportDayCount({
          postedDates: postedDatesByUser.get(String(uid)) || new Set(),
          asOfYmd,
          posted: !notPosted,
          lookbackDays: ACTIVITY_REPORT_DAY_COUNT_LOOKBACK_DAYS,
          timezoneIana: tz,
        }),
      };
    });
  } catch (err) {
    console.error('Activity report day count failed:', err?.message || err);
    return list.map((record) => ({ ...record, dayCount: record?.dayCount ?? null }));
  }
}

function buildAttendanceFirstPosts({
  weightRecords,
  educationRecords,
  foodRecords,
  stepRecords,
  watchRecords,
  qrAttendanceRecords = [],
  timeWindows,
  timezoneIana,
  timezoneByUserId,
}) {
  return collectAttendanceFirstPostsPerMemberPerDay({
    weightRecords,
    educationRecords,
    breakfastRecords: repo.filterFoodByMealTime(foodRecords, 'breakfast', timeWindows, timezoneIana, timezoneByUserId),
    lunchRecords: repo.filterFoodByMealTime(foodRecords, 'lunch', timeWindows, timezoneIana, timezoneByUserId),
    dinnerRecords: repo.filterFoodByMealTime(foodRecords, 'dinner', timeWindows, timezoneIana, timezoneByUserId),
    waterRecords: repo.filterWaterRecords(foodRecords),
    stepRecords,
    watchRecords: (watchRecords || []).filter((r) => parseWatchKcalFromTopic(r.Topic) > 0),
    qrAttendanceRecords,
    timezoneIana,
    timezoneByUserId,
  });
}

async function resolveQrSponsorMeta(sponsorIds, viewerUserId) {
  const uniqueSponsors = [...new Set((sponsorIds || []).map(Number).filter(Number.isFinite))];
  if (uniqueSponsors.length === 0) return new Map();
  const synthetic = uniqueSponsors.map((sid) => ({
    userId: `qr:${sid}`,
    coachId: sid,
    role: 'member',
  }));
  // QR Invited By is the check-in sponsor themselves (not rolled-up parent).
  const resolvedMap = await resolveSponsorAndIdealCoachForMembers(synthetic, {
    viewerUserId,
  });
  const bySponsorId = new Map();
  for (const sid of uniqueSponsors) {
    const resolved = resolvedMap.get(`qr:${sid}`);
    if (resolved) bySponsorId.set(sid, resolved);
  }
  return bySponsorId;
}

async function resolveOutOfTreeExistingUserMeta(userIds) {
  const uniqueIds = [...new Set((userIds || []).map(Number).filter(Number.isFinite))];
  if (uniqueIds.length === 0) return new Map();
  const details = await repo.fetchMemberDetails(uniqueIds);
  const byId = new Map();
  await Promise.all((details || []).map(async (member) => {
    const uid = Number(member.UserId);
    if (!Number.isFinite(uid)) return;
    const directChildren = await repo.fetchDirectMemberIds(uid).catch(() => []);
    byId.set(uid, {
      name: member.UserName || 'N/A',
      phone: member.PhoneNumber || 'N/A',
      memberType: (directChildren || []).length > 0 ? 'sponsor' : 'member',
    });
  }));
  return byId;
}

async function buildDetailRecordsFromBundle({
  activityType,
  viewerUserId = null,
  memberMap,
  memberMeta = null,
  timezoneIana,
  timezoneByUserId,
  weightRecords,
  educationRecords,
  foodRecords,
  stepRecords,
  watchRecords,
  qrAttendanceRecords = [],
  timeWindows,
  startDateYmd = null,
}) {
  switch (activityType) {
    case 'attendance': {
      const firstPosts = buildAttendanceFirstPosts({
        weightRecords,
        educationRecords,
        foodRecords,
        stepRecords,
        watchRecords,
        qrAttendanceRecords,
        timeWindows,
        timezoneIana,
        timezoneByUserId,
      });
      const centerIds = [...new Set(
        firstPosts.filter((r) => !r.clubName && r.nutritionCenterId).map((r) => r.nutritionCenterId),
      )];
      const qrSponsorIds = firstPosts
        .filter((r) => r.isQr && r.sponsorUserId != null)
        .map((r) => r.sponsorUserId);
      const outOfTreeUserIds = firstPosts
        .filter((r) => r.userId != null && !memberMap[r.userId] && !memberMap[String(r.userId)])
        .map((r) => r.userId);

      const [centerMap, qrSponsorMeta, outOfTreeMeta] = await Promise.all([
        centerIds.length > 0 ? repo.fetchNutritionCenters(centerIds) : Promise.resolve({}),
        resolveQrSponsorMeta(qrSponsorIds, viewerUserId),
        resolveOutOfTreeExistingUserMeta(outOfTreeUserIds),
      ]);

      return firstPosts.map((record) => {
        if (record.isQr) {
          const sponsorResolved = record.sponsorUserId != null
            ? qrSponsorMeta.get(Number(record.sponsorUserId))
            : null;
          const sponsorMeta = record.sponsorUserId != null
            ? lookupActivityReportMemberMeta(record.sponsorUserId, memberMeta)
            : { level: null };
          const fallbackLevel = sponsorMeta.level != null ? sponsorMeta.level + 1 : 1;

          if (record.userId == null) {
            return {
              userId: null,
              memberName: record.qrName || 'N/A',
              city: record.city || 'N/A',
              village: 'N/A',
              phone: formatReportPhone(record.qrPhone),
              coachName: sponsorResolved?.sponsorName || 'N/A',
              sponsorName: sponsorResolved?.sponsorName || 'N/A',
              idealCoachId: sponsorResolved?.idealCoachId || null,
              idealCoachName: sponsorResolved?.idealCoachName || null,
              level: fallbackLevel,
              memberType: 'member',
              date: record.date,
              time: record.time,
              clubName: record.clubName || 'N/A',
            };
          }

          const inTree = memberMap[record.userId] || memberMap[String(record.userId)] || null;
          const outTree = outOfTreeMeta.get(Number(record.userId)) || null;
          const existingMeta = inTree
            ? sponsorCoachRowFields(inTree)
            : {
              coachName: sponsorResolved?.sponsorName || 'N/A',
              sponsorName: sponsorResolved?.sponsorName || 'N/A',
              idealCoachId: sponsorResolved?.idealCoachId || null,
              idealCoachName: sponsorResolved?.idealCoachName || null,
              level: fallbackLevel,
              memberType: outTree?.memberType || 'member',
            };
          return {
            userId: record.userId,
            memberName: inTree?.name || outTree?.name || record.qrName || 'N/A',
            city: record.city || inTree?.city || 'N/A',
            village: record.village || inTree?.village || 'N/A',
            phone: inTree?.phone || outTree?.phone || record.qrPhone || 'N/A',
            ...existingMeta,
            ...(sponsorResolved ? {
              coachName: sponsorResolved.sponsorName || existingMeta.coachName,
              sponsorName: sponsorResolved.sponsorName || existingMeta.sponsorName,
              idealCoachId: sponsorResolved.idealCoachId || existingMeta.idealCoachId,
              idealCoachName: sponsorResolved.idealCoachName || existingMeta.idealCoachName,
            } : {}),
            date: record.date,
            time: record.time,
            clubName: record.clubName || 'N/A',
          };
        }

        const member = memberMap[record.userId] || memberMap[String(record.userId)] || {};
        return {
          userId: record.userId,
          memberName: member.name || 'N/A',
          city: record.city || member.city || 'N/A',
          village: record.village || member.village || 'N/A',
          phone: member.phone || 'N/A',
          ...sponsorCoachRowFields(member),
          date: record.date,
          time: record.time,
          clubName: record.clubName || centerMap[record.nutritionCenterId] || 'N/A',
        };
      });
    }
    case 'weight': {
      const dedupedWeight = repo.dedupeFirstLogPerMemberPerDay(
        weightRecords,
        timezoneIana,
        { timezoneByUserId },
      );
      const weightRowsByUser = buildUserWeightRowsAsc(weightRecords);
      const missingPriorIds = collectUserIdsMissingPreviousWeight(dedupedWeight, weightRowsByUser);
      if (missingPriorIds.length > 0 && startDateYmd) {
        const priorRows = await repo.fetchLatestWeightsBeforeDate(missingPriorIds, startDateYmd);
        mergePriorWeightRows(weightRowsByUser, priorRows);
      }
      const centerIds = [...new Set(
        dedupedWeight.filter((r) => !r.CenterName && r.NutritionCenterId).map((r) => r.NutritionCenterId),
      )];
      const centerMap = centerIds.length > 0 ? await repo.fetchNutritionCenters(centerIds) : {};
      return dedupedWeight.map((record) => {
        const member = memberMap[record.UserId] || {};
        const tz = ownerTz(timezoneByUserId, record.UserId, timezoneIana);
        const { date, time } = extractDateTime(record.CreatedAt, tz);
        const previousWeight = resolvePreviousWeightKg(
          record.CreatedAt,
          weightRowsByUser.get(String(record.UserId)),
        );
        return {
          userId: record.UserId,
          memberName: member.name,
          city: record.City || member.city || 'N/A',
          village: record.Village || member.village || 'N/A',
          phone: member.phone,
          ...sponsorCoachRowFields(member),
          date,
          time,
          clubName: record.CenterName || centerMap[record.NutritionCenterId] || 'N/A',
          weight: record.Weight || 'N/A',
          previousWeight,
        };
      });
    }
    case 'education': {
      const dedupedEducation = repo.dedupeFirstLogPerMemberPerDay(
        educationRecords,
        timezoneIana,
        { timezoneByUserId },
      );
      const centerIds = [...new Set(
        dedupedEducation.filter((r) => !r.center_name && r.nutrition_center_id).map((r) => r.nutrition_center_id),
      )];
      const qrGuests = (qrAttendanceRecords || []).filter((r) => r?.MatchedUserId == null);
      const qrSponsorIds = qrGuests.map((r) => r.SponsorUserId).filter(Boolean);
      const [centerMap, qrSponsorMeta] = await Promise.all([
        centerIds.length > 0 ? repo.fetchNutritionCenters(centerIds) : Promise.resolve({}),
        resolveQrSponsorMeta(qrSponsorIds, viewerUserId),
      ]);
      const eduRows = dedupedEducation.map((record) => {
        const uidKey = String(record.UserId);
        const member = memberMap[uidKey] || {};
        const tz = ownerTz(timezoneByUserId, record.UserId, timezoneIana);
        const { date, time } = extractDateTime(record.CreatedAt, tz);
        return {
          userId: uidKey,
          memberName: member.name || 'N/A',
          city: record.City || member.city || 'N/A',
          village: record.Village || member.village || 'N/A',
          phone: member.phone || 'N/A',
          ...sponsorCoachRowFields(member),
          date,
          time,
          clubName: record.center_name || centerMap[record.nutrition_center_id] || 'N/A',
          attendanceType: record.attendance_type || 'N/A',
          topic: record.Topic || 'N/A',
        };
      });
      const qrEduPosts = qrGuests.length > 0
        ? collectAttendanceFirstPostsPerMemberPerDay({
          qrAttendanceRecords: qrGuests,
          timezoneIana,
          timezoneByUserId,
        })
        : [];
      const qrEduRows = qrEduPosts.map((record) => {
        const sponsorResolved = record.sponsorUserId != null
          ? qrSponsorMeta.get(Number(record.sponsorUserId))
          : null;
        const sponsorMeta = record.sponsorUserId != null
          ? lookupActivityReportMemberMeta(record.sponsorUserId, memberMeta)
          : { level: null };
        const fallbackLevel = sponsorMeta.level != null ? sponsorMeta.level + 1 : 1;
        return {
          userId: null,
          memberName: record.qrName || 'N/A',
          city: record.city || 'N/A',
          village: 'N/A',
          phone: formatReportPhone(record.qrPhone),
          coachName: sponsorResolved?.sponsorName || 'N/A',
          sponsorName: sponsorResolved?.sponsorName || 'N/A',
          idealCoachId: sponsorResolved?.idealCoachId || null,
          idealCoachName: sponsorResolved?.idealCoachName || null,
          level: fallbackLevel,
          memberType: 'member',
          date: record.date,
          time: record.time,
          clubName: record.clubName || 'N/A',
          attendanceType: 'club',
          topic: 'QR Attendance',
        };
      });
      return [...eduRows, ...qrEduRows];
    }
    case 'breakfast':
    case 'lunch':
    case 'dinner': {
      const mealRecords = repo.filterFoodByMealTime(
        foodRecords, activityType, timeWindows, timezoneIana, timezoneByUserId,
      );
      const dedupedMeals = repo.dedupeFirstLogPerMemberPerDay(
        mealRecords,
        timezoneIana,
        { foodTimestamp: true, timezoneByUserId },
      );
      const centerIds = [...new Set(
        dedupedMeals.filter((r) => !r.CenterName && r.NutritionCenterId).map((r) => r.NutritionCenterId),
      )];
      const centerMap = centerIds.length > 0 ? await repo.fetchNutritionCenters(centerIds) : {};
      return dedupedMeals.map((record) => {
        const memberUserId = parseInt(record.UserID, 10);
        const member = memberMap[memberUserId] || {};
        const tz = ownerTz(timezoneByUserId, memberUserId, timezoneIana);
        const { date, time } = extractDateTime(record.CreatedAt, tz, { food: true });
        return {
          userId: memberUserId,
          memberName: member.name,
          city: record.City || member.city || 'N/A',
          village: record.Village || member.village || 'N/A',
          phone: member.phone,
          ...sponsorCoachRowFields(member),
          date,
          time,
          clubName: record.CenterName || centerMap[record.NutritionCenterId] || 'N/A',
          calories: record.TotalCalories || 0,
          mealType: activityType,
        };
      });
    }
    case 'water': {
      const waterRecords = repo.filterWaterRecords(foodRecords);
      const centerIds = [...new Set(
        waterRecords.filter((r) => !r.CenterName && r.NutritionCenterId).map((r) => r.NutritionCenterId),
      )];
      const centerMap = centerIds.length > 0 ? await repo.fetchNutritionCenters(centerIds) : {};
      return waterRecords.map((record) => {
        const memberUserId = parseInt(record.UserID, 10);
        const member = memberMap[memberUserId] || {};
        const tz = ownerTz(timezoneByUserId, memberUserId, timezoneIana);
        const { date, time } = extractDateTime(record.CreatedAt, tz, { food: true });
        return {
          userId: memberUserId,
          memberName: member.name,
          city: record.City || member.city || 'N/A',
          village: record.Village || member.village || 'N/A',
          phone: member.phone,
          ...sponsorCoachRowFields(member),
          date,
          time,
          clubName: record.CenterName || centerMap[record.NutritionCenterId] || 'N/A',
          waterLiters: repo.calculateWaterVolume(record),
        };
      });
    }
    case 'calories': {
      const stepRows = (stepRecords || []).map((record) => {
        const member = memberMap[record.UserId] || {};
        const tz = ownerTz(timezoneByUserId, record.UserId, timezoneIana);
        const { date, time } = extractDateTime(record.CreatedAt, tz);
        return {
          userId: record.UserId,
          memberName: member.name,
          city: member.city,
          village: member.village,
          phone: member.phone,
          ...sponsorCoachRowFields(member),
          date,
          time,
          clubName: 'N/A',
          caloriesBurned: record.CaloriesBurned || 0,
          steps: record.Steps || 0,
        };
      });
      const watchRows = (watchRecords || [])
        .filter((record) => parseWatchKcalFromTopic(record.Topic) > 0)
        .map((record) => {
          const memberUserId = parseInt(record.UserId, 10);
          const member = memberMap[memberUserId] || {};
          const tz = ownerTz(timezoneByUserId, memberUserId, timezoneIana);
          const { date, time } = extractDateTime(record.CreatedAt, tz);
          return {
            userId: memberUserId,
            memberName: member.name,
            city: record.City || member.city || 'N/A',
            village: record.Village || member.village || 'N/A',
            phone: member.phone,
            ...sponsorCoachRowFields(member),
            date,
            time,
            clubName: record.center_name || 'N/A',
            caloriesBurned: parseWatchKcalFromTopic(record.Topic),
            steps: 0,
          };
        });
      return [...stepRows, ...watchRows];
    }
    default:
      throw new ValidationError(400, `Invalid activityType: ${activityType}`);
  }
}

const EMPTY_SUMMARY = {
  attendance: 0, weight: 0, education: 0, breakfast: 0, lunch: 0, dinner: 0, water: 0, calories: 0,
};
const EMPTY_STATS = {
  totalMembers: 0, attended: 0, notAttended: 0, topMember: null, avgAttendance: 0,
};

function formatReportPhone(rawPhone) {
  const s = String(rawPhone || '').trim();
  return s ? s.replace(/^\+91(?=\d{10}$)/, '') : 'N/A';
}

function adjustTeamScopeCountsForAttendance(
  teamScopeCounts,
  qrAttendanceRecords,
  viewerUserId,
  sharedSponsorIds = [],
  ownedClubNames = [],
) {
  if (!teamScopeCounts || !Array.isArray(qrAttendanceRecords) || qrAttendanceRecords.length === 0) {
    return teamScopeCounts;
  }
  const directGuests = new Set();
  const fullGuests = new Set();
  const directSponsorSet = buildQrDirectSponsorSet(viewerUserId, sharedSponsorIds);
  const ownedClubs = buildOwnedClubNameSet(ownedClubNames);

  for (const r of qrAttendanceRecords) {
    if (r?.MatchedUserId != null) continue;
    const key = String(r?.NormalizedPhone || r?.Phone || r?.Id || '').trim();
    if (!key) continue;
    fullGuests.add(key);
    if (
      directSponsorSet.has(Number(r?.SponsorUserId))
      || isQrRowAtOwnedClub(r, ownedClubs)
    ) {
      directGuests.add(key);
    }
  }
  if (fullGuests.size === 0) return teamScopeCounts;
  return {
    ...teamScopeCounts,
    direct: (Number(teamScopeCounts.direct) || 0) + directGuests.size,
    full: (Number(teamScopeCounts.full) || 0) + fullGuests.size,
  };
}

function hasAttendanceQrRows(activityType, attendanceStatus, qrAttendanceRecords) {
  if (isNotAttendedActivityReport(attendanceStatus) || !Array.isArray(qrAttendanceRecords)) {
    return false;
  }
  if (activityType === 'attendance') {
    return qrAttendanceRecords.length > 0;
  }
  if (activityType === 'education') {
    return qrAttendanceRecords.some((r) => r?.MatchedUserId == null);
  }
  return false;
}

/**
 * User IDs that would appear in the selected detail tab — used to skip
 * member/sponsor enrichment when the table would be empty.
 */
function collectDetailRecordUserIds({
  activityType,
  weightRecords,
  educationRecords,
  foodRecords,
  stepRecords,
  watchRecords,
  qrAttendanceRecords = [],
  timeWindows,
  timezoneIana,
  timezoneByUserId,
}) {
  switch (activityType) {
    case 'attendance':
      return [...new Set(
        buildAttendanceFirstPosts({
          weightRecords,
          educationRecords,
          foodRecords,
          stepRecords,
          watchRecords,
          qrAttendanceRecords,
          timeWindows,
          timezoneIana,
          timezoneByUserId,
        })
          .map((r) => r.userId)
          .filter((id) => id != null),
      )];
    case 'weight':
      return [...new Set(
        repo.dedupeFirstLogPerMemberPerDay(weightRecords, timezoneIana, { timezoneByUserId })
          .map((r) => r.UserId)
          .filter(Boolean),
      )];
    case 'education':
      return [...new Set(
        repo.dedupeFirstLogPerMemberPerDay(educationRecords, timezoneIana, { timezoneByUserId })
          .map((r) => parseInt(r.UserId, 10))
          .filter((id) => Number.isFinite(id)),
      )];
    case 'breakfast':
    case 'lunch':
    case 'dinner': {
      const meals = repo.filterFoodByMealTime(
        foodRecords, activityType, timeWindows, timezoneIana, timezoneByUserId,
      );
      return [...new Set(
        repo.dedupeFirstLogPerMemberPerDay(meals, timezoneIana, { foodTimestamp: true, timezoneByUserId })
          .map((r) => parseInt(r.UserID, 10))
          .filter((id) => Number.isFinite(id)),
      )];
    }
    case 'water':
      return [...new Set(
        repo.filterWaterRecords(foodRecords)
          .map((r) => parseInt(r.UserID, 10))
          .filter((id) => Number.isFinite(id)),
      )];
    case 'calories': {
      const stepUsers = stepRecords.map((r) => r.UserId).filter(Boolean);
      const watchUsers = (watchRecords || [])
        .filter((r) => parseWatchKcalFromTopic(r.Topic) > 0)
        .map((r) => parseInt(r.UserId, 10))
        .filter((id) => Number.isFinite(id));
      return [...new Set([...stepUsers, ...watchUsers])];
    }
    default:
      return [];
  }
}

/**
 * Absorb Strict Mode / double-mount duplicate bootstraps on a warm lambda.
 */
const bootstrapResultCache = new Map();
const BOOTSTRAP_CACHE_TTL_MS = 20_000;

/**
 * Cache fully built+filtered detail rows so page flips avoid re-querying.
 * Key excludes page/limit; value is the post-search/sort list.
 */
const detailRowsCache = new Map();
const DETAIL_ROWS_CACHE_TTL_MS = 30_000;

function detailRowsCacheKey(input) {
  return [
    input.userId,
    input.role,
    input.teamScope,
    input.labelId || 'none',
    input.dateRange,
    input.startDate || '',
    input.endDate || '',
    input.activityType,
    input.search || '',
    input.clubFilter || '',
    activityReportColumnFiltersCacheToken(input.columnFilters),
    input.sort || 'date',
    input.sortDir || 'desc',
    input.attendanceStatus || ACTIVITY_REPORT_ATTENDANCE.POSTED,
    input.hiddenCacheToken || 'none',
  ].join('|');
}

function detailClubsCacheKey(input) {
  return [
    'clubs',
    input.userId,
    input.role,
    input.teamScope,
    input.labelId || 'none',
    input.dateRange,
    input.startDate || '',
    input.endDate || '',
    input.activityType,
    input.attendanceStatus || ACTIVITY_REPORT_ATTENDANCE.POSTED,
    input.hiddenCacheToken || 'none',
  ].join('|');
}

const detailClubsCache = new Map();

function getCachedDetailClubs(key) {
  const hit = detailClubsCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    detailClubsCache.delete(key);
    return null;
  }
  return {
    clubs: hit.clubs || [],
    filters: hit.filters || emptyActivityReportFilterOptions(),
  };
}

function setCachedDetailClubs(key, clubs, filters) {
  detailClubsCache.set(key, {
    clubs: clubs || [],
    filters: filters || emptyActivityReportFilterOptions(),
    expiresAt: Date.now() + DETAIL_ROWS_CACHE_TTL_MS,
  });
  if (detailClubsCache.size > 40) {
    const oldest = detailClubsCache.keys().next().value;
    detailClubsCache.delete(oldest);
  }
}

function getCachedDetailRows(key) {
  const hit = detailRowsCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    detailRowsCache.delete(key);
    return null;
  }
  return hit.rows;
}

function setCachedDetailRows(key, rows) {
  detailRowsCache.set(key, {
    rows,
    expiresAt: Date.now() + DETAIL_ROWS_CACHE_TTL_MS,
  });
  // Bound cache size for warm lambdas with many coaches
  if (detailRowsCache.size > 40) {
    const oldest = detailRowsCache.keys().next().value;
    detailRowsCache.delete(oldest);
  }
}

function bootstrapCacheKey(input) {
  return [
    input.userId,
    input.role,
    input.teamScope,
    input.labelId || 'none',
    input.dateRange,
    input.startDate || '',
    input.endDate || '',
    input.detailActivity || 'education',
    input.includeRecords ? '1' : '0',
    input.page || 1,
    input.limit || ACTIVITY_REPORT_DEFAULT_PAGE_SIZE,
    input.search || '',
    input.clubFilter || '',
    activityReportColumnFiltersCacheToken(input.columnFilters),
    input.sort || 'date',
    input.sortDir || 'desc',
    input.exportAll ? 'export' : 'page',
    input.attendanceStatus || ACTIVITY_REPORT_ATTENDANCE.POSTED,
    input.hiddenCacheToken || 'none',
  ].join('|');
}

/**
 * Drop warm-lambda report caches after a global hide/unhide.
 * Clears all viewers because visibility is shared.
 */
export function invalidateActivityReportCachesForViewer(_viewerUserId) {
  bootstrapResultCache.clear();
  detailRowsCache.clear();
  detailClubsCache.clear();
}

/**
 * Team scope for the report, optional label ∩ filter, and (legacy) hidden members.
 * When ff.activity-report-labels is ON, global hide filtering is skipped — labels replace that model.
 * Counts still reflect the team scope size; detail rows use the intersected userIds.
 */
async function resolveVisibleActivityReportUserIds({ userId, role, teamScope, labelId = null }) {
  const labelsEnabled = isEnabled('ff.activity-report-labels');
  const [scope, labelMemberIds, hiddenIds] = await Promise.all([
    resolveActivityReportUserIds({ userId, role, teamScope }),
    resolveActivityReportLabelMemberIdsForViewer({ viewerUserId: userId, labelId }),
    labelsEnabled ? Promise.resolve([]) : hiddenRepo.fetchHiddenUserIds(),
  ]);
  const userIds = applyActivityReportLabelFilter(scope.userIds, labelMemberIds);
  return {
    ...scope,
    userIds,
    labelId: labelId || null,
    hiddenIds,
    hiddenCacheToken: activityReportHiddenCacheToken(hiddenIds),
  };
}

/**
 * Single round-trip bootstrap: team scope + summary + member summary + one detail tab.
 * Resolves hierarchy once and fetches all activity tables in parallel.
 */
export async function getActivityReportBootstrap(params) {
  const labelsEnabled = isEnabled('ff.activity-report-labels');
  const hiddenIds = labelsEnabled ? [] : await hiddenRepo.fetchHiddenUserIds();
  const hiddenCacheToken = activityReportHiddenCacheToken(hiddenIds);
  const cacheKey = bootstrapCacheKey({ ...params, hiddenCacheToken });
  const cached = bootstrapResultCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    const perf = createActivityReportPerf('bootstrap');
    perf.done({
      cache: 'hit',
      payloadBytes: approxJsonBytes(cached.value?.body),
      recordCount: Array.isArray(cached.value?.body?.records)
        ? cached.value.body.records.length
        : 0,
    });
    return cached.value;
  }

  const result = await getActivityReportBootstrapUncached({
    ...params,
    hiddenIds,
    hiddenCacheToken,
  });
  if (result?.httpStatus === 200) {
    bootstrapResultCache.set(cacheKey, {
      value: result,
      expiresAt: Date.now() + BOOTSTRAP_CACHE_TTL_MS,
    });
  }
  return result;
}

async function getActivityReportBootstrapUncached({
  userId,
  role,
  teamScope,
  labelId = null,
  dateRange,
  startDate: customStart,
  endDate: customEnd,
  detailActivity = 'education',
  includeRecords = true,
  page = 1,
  limit = ACTIVITY_REPORT_DEFAULT_PAGE_SIZE,
  search = '',
  sort = 'date',
  sortDir = 'desc',
  exportAll = false,
  clubFilter = '',
  filterColumn = '',
  filterValue = '',
  columnFilters = {},
  attendanceStatus = ACTIVITY_REPORT_ATTENDANCE.POSTED,
  hiddenIds = null,
  hiddenCacheToken = 'none',
}) {
  const paginationOpts = {
    page, limit, search, sort, sortDir, exportAll, clubFilter, filterColumn, filterValue, columnFilters,
  };
  const perf = createActivityReportPerf('bootstrap');
  const [{ timezoneIana, startDate: startStr, endDate: endStr }, scope, ownedClubNames] = await Promise.all([
    resolveReportDateRange(userId, dateRange, customStart, customEnd),
    resolveVisibleActivityReportUserIds({ userId, role, teamScope, labelId }),
    loadViewerOwnedClubNames(userId),
  ]);
  perf.mark('scope_and_dates');

  const resolvedHiddenIds = Array.isArray(hiddenIds)
    ? hiddenIds
    : await hiddenRepo.fetchHiddenUserIds();
  const resolvedHiddenToken = hiddenCacheToken && hiddenCacheToken !== 'none'
    ? hiddenCacheToken
    : activityReportHiddenCacheToken(resolvedHiddenIds);
  const { teamScope: resolvedScope, teamScopeCounts, memberMeta } = scope;
  const userIds = scope.userIds || [];
  const baseBody = {
    success: true,
    dateRange,
    startDate: startStr,
    endDate: endStr,
    teamScope: resolvedScope,
    teamScopeCounts,
    activityType: detailActivity,
  };

  if (userIds.length === 0 && labelId) {
    const empty = {
      httpStatus: 200,
      body: {
        ...baseBody,
        summary: EMPTY_SUMMARY,
        notPostedSummary: EMPTY_SUMMARY,
        members: [],
        stats: EMPTY_STATS,
        records: [],
        pagination: emptyPagination(page, limit),
      },
    };
    perf.done({
      userCount: 0,
      recordCount: 0,
      payloadBytes: approxJsonBytes(empty.body),
      cache: 'miss',
    });
    return empty;
  }

  // Activity tables in one wave. Summary beverage pills need AnalysisData for legacy
  // water rows whose ProcessedBy column was saved as manual_app.
  const hasScopeUsers = userIds.length > 0;
  const [
    weightRecords,
    educationRecords,
    stepRecords,
    watchRecords,
    timeWindows,
    foodRecords,
    qrAttendanceRecords,
  ] = await Promise.all([
    hasScopeUsers ? repo.fetchWeightRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchEducationRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchStepRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchWatchCalorieRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    repo.fetchTimeWindows(),
    hasScopeUsers
      ? repo.fetchFoodRecords(userIds, startStr, endStr, timezoneIana, {
        includeAnalysisData: true,
      })
      : Promise.resolve([]),
    loadScopedQrAttendanceRecords({
      startDate: startStr,
      endDate: endStr,
      timezoneIana,
      teamScope: resolvedScope,
      viewerUserId: userId,
      scopeUserIds: userIds,
      hiddenIds: resolvedHiddenIds,
      sharedSponsorIds: scope.qrSharedSponsorIds,
      ownedClubNames,
      labelId,
    }),
  ]);
  if (!hasScopeUsers && qrAttendanceRecords.length === 0) {
    const empty = {
      httpStatus: 200,
      body: {
        ...baseBody,
        summary: EMPTY_SUMMARY,
        notPostedSummary: EMPTY_SUMMARY,
        members: [],
        stats: EMPTY_STATS,
        records: [],
        pagination: emptyPagination(page, limit),
      },
    };
    perf.done({
      userCount: 0,
      recordCount: 0,
      payloadBytes: approxJsonBytes(empty.body),
      cache: 'miss',
    });
    return empty;
  }
  // Timezones only for users who actually logged — not the entire full-scope tree.
  const tzUserIds = collectTimezoneUserIds(
    weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, qrAttendanceRecords,
  );
  const timezoneByUserId = tzUserIds.length > 0
    ? await getUserTimezonesIanaMap(tzUserIds)
    : {};
  perf.mark('activity_tables');

  const { summary, notPostedSummary } = buildSummaryAndNotPosted({
    weightRecords,
    educationRecords,
    foodRecords,
    stepRecords,
    watchRecords,
    qrAttendanceRecords,
    timeWindows,
    timezoneIana,
    timezoneByUserId,
  }, userIds);
  perf.mark('summary_counts');

  let records = [];
  let pagination = emptyPagination(page, limit);
  if (includeRecords) {
    const attendedUserIds = collectDetailRecordUserIds({
      activityType: detailActivity,
      weightRecords,
      educationRecords,
      foodRecords,
      stepRecords,
      watchRecords,
      qrAttendanceRecords,
      timeWindows,
      timezoneIana,
      timezoneByUserId,
    });
    const tableUserIds = resolveActivityReportTableUserIds(
      attendanceStatus,
      userIds,
      attendedUserIds,
      resolvedHiddenIds,
    );
    const hasQrRows = hasAttendanceQrRows(detailActivity, attendanceStatus, qrAttendanceRecords);

    // Empty detail tab → skip member fetch + sponsor/ideal-coach chain walks.
    if (tableUserIds.length > 0 || hasQrRows) {
      const members = tableUserIds.length > 0
        ? filterPublicAggregateUsers(
          await repo.fetchMemberDetails(tableUserIds),
          { viewerUserId: userId },
        )
        : [];
      const paged = await buildPagedActivityRecords({
        activityType: detailActivity,
        members,
        viewerUserId: userId,
        memberMeta,
        timezoneIana,
        timezoneByUserId,
        weightRecords,
        educationRecords,
        foodRecords,
        stepRecords,
        watchRecords,
        qrAttendanceRecords,
        timeWindows,
        paginationOpts,
        attendanceStatus,
        startDateYmd: startStr,
        endDateYmd: endStr,
        hiddenUserIds: resolvedHiddenIds,
        teamScope: resolvedScope,
        scopeUserIds: userIds,
        qrSharedSponsorIds: scope.qrSharedSponsorIds,
        ownedClubNames,
        labelId,
      });
      records = paged.records;
      pagination = paged.pagination;
      const clubsCacheInput = {
        userId,
        role,
        teamScope: resolvedScope,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        activityType: detailActivity,
        attendanceStatus,
        hiddenCacheToken: resolvedHiddenToken,
      };
      setCachedDetailClubs(
        detailClubsCacheKey(clubsCacheInput),
        paged.availableClubs || [],
        paged.availableFilters,
      );
      setCachedDetailRows(detailRowsCacheKey({
        userId,
        role,
        teamScope: resolvedScope,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        activityType: detailActivity,
        search,
        clubFilter,
        columnFilters,
        sort,
        sortDir,
        attendanceStatus,
        hiddenCacheToken: resolvedHiddenToken,
      }), paged.preparedRows);
    }
    perf.mark('detail_enrichment');
  }

  const effectiveTeamScopeCounts = detailActivity === 'attendance'
    ? adjustTeamScopeCountsForAttendance(
      teamScopeCounts,
      qrAttendanceRecords,
      userId,
      scope.qrSharedSponsorIds,
      ownedClubNames,
    )
    : teamScopeCounts;

  const body = {
    ...baseBody,
    teamScopeCounts: effectiveTeamScopeCounts,
    summary,
    notPostedSummary,
    members: [],
    stats: EMPTY_STATS,
    records,
    pagination,
  };
  perf.done({
    userCount: userIds.length,
    recordCount: records.length,
    totalRecords: pagination.totalRecords,
    foodRows: foodRecords.length,
    detailActivity,
    payloadBytes: approxJsonBytes(body),
    cache: 'miss',
  });
  return { httpStatus: 200, body };
}

/**
 * Get activity counts summary for all activity types
 */
export async function getActivitySummary({
  userId, role, teamScope, labelId = null, dateRange, startDate: customStart, endDate: customEnd,
}) {
  const { timezoneIana, startDate: startStr, endDate: endStr } = await resolveReportDateRange(
    userId, dateRange, customStart, customEnd,
  );

  const {
    userIds, teamScope: resolvedScope, teamScopeCounts, qrSharedSponsorIds,
  } = await resolveVisibleActivityReportUserIds({
    userId, role, teamScope, labelId,
  });

  if (userIds.length === 0 && labelId) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        teamScope: resolvedScope,
        teamScopeCounts,
        summary: EMPTY_SUMMARY,
        notPostedSummary: EMPTY_SUMMARY,
      },
    };
  }

  const hasScopeUsers = userIds.length > 0;
  const [weightRecords, educationRecords, stepRecords, watchRecords, foodRecords, timeWindows, qrAttendanceRecords] = await Promise.all([
    hasScopeUsers ? repo.fetchWeightRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchEducationRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchStepRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers ? repo.fetchWatchCalorieRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers
      ? repo.fetchFoodRecords(userIds, startStr, endStr, timezoneIana, {
        includeAnalysisData: true,
      })
      : Promise.resolve([]),
    repo.fetchTimeWindows(),
    loadScopedQrAttendanceRecords({
      startDate: startStr,
      endDate: endStr,
      timezoneIana,
      teamScope: resolvedScope,
      viewerUserId: userId,
      scopeUserIds: userIds,
      sharedSponsorIds: qrSharedSponsorIds,
      labelId,
    }),
  ]);
  if (!hasScopeUsers && qrAttendanceRecords.length === 0) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        teamScope: resolvedScope,
        teamScopeCounts,
        summary: EMPTY_SUMMARY,
        notPostedSummary: EMPTY_SUMMARY,
      },
    };
  }
  const tzUserIds = collectTimezoneUserIds(
    weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, qrAttendanceRecords,
  );
  const timezoneByUserId = tzUserIds.length > 0
    ? await getUserTimezonesIanaMap(tzUserIds)
    : {};

  const { summary: counts, notPostedSummary } = buildSummaryAndNotPosted({
    weightRecords,
    educationRecords,
    foodRecords,
    stepRecords,
    watchRecords,
    qrAttendanceRecords,
    timeWindows,
    timezoneIana,
    timezoneByUserId,
  }, userIds);

  return {
    httpStatus: 200,
    body: {
      success: true,
      dateRange,
      startDate: startStr,
      endDate: endStr,
      teamScope: resolvedScope,
      teamScopeCounts,
      summary: counts,
      notPostedSummary,
    },
  };
}

/**
 * Get per-member education attendance summary for all downline members.
 * Includes members with 0 attendance so coaches can spot who hasn't attended.
 */
export async function getActivityMemberSummary({
  userId, role, teamScope, labelId = null, dateRange, startDate: customStart, endDate: customEnd,
}) {
  const { timezoneIana, startDate: startStr, endDate: endStr } = await resolveReportDateRange(
    userId, dateRange, customStart, customEnd,
  );

  const { userIds, teamScope: resolvedScope, teamScopeCounts, memberMeta } = await resolveVisibleActivityReportUserIds({
    userId, role, teamScope, labelId,
  });

  if (userIds.length === 0) {
    return {
      httpStatus: 200,
      body: {
        success: true,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        teamScope: resolvedScope,
        teamScopeCounts,
        members: [],
        stats: { totalMembers: 0, attended: 0, notAttended: 0, topMember: null, avgAttendance: 0 },
      },
    };
  }

  // Fetch member details + sponsor / ideal coach (ADR-0007)
  const members = filterPublicAggregateUsers(
    await repo.fetchMemberDetails(userIds),
    { viewerUserId: userId },
  );
  const sponsorByUser = await resolveSponsorAndIdealCoachForMembers(
    members.map((m) => ({ userId: m.UserId, coachId: m.CoachId, role: m.Role })),
    { viewerUserId: userId, preferActiveSponsor: true },
  );

  // Build member info map (keyed by both numeric and string UserId)
  const memberMap = {};
  members.forEach(member => {
    const info = applyHierarchyFields(applySponsorFields({
      name: member.UserName || 'N/A',
      phone: member.PhoneNumber || 'N/A',
    }, sponsorByUser.get(String(member.UserId))), member.UserId, memberMeta);
    memberMap[member.UserId] = info;
    memberMap[String(member.UserId)] = info;
  });

  // Fetch education records ? count first log per member per day only
  const [educationRecords, timezoneByUserId] = await Promise.all([
    repo.fetchEducationRecords(userIds, startStr, endStr, timezoneIana),
    getUserTimezonesIanaMap(userIds),
  ]);
  const dedupedEducation = repo.dedupeFirstLogPerMemberPerDay(
    educationRecords,
    timezoneIana,
    { timezoneByUserId },
  );
  const countMap = {};
  dedupedEducation.forEach(record => {
    const key = String(record.UserId);
    countMap[key] = (countMap[key] || 0) + 1;
  });

  // Build member list with counts G?? include ALL downline members (even 0 attendance)
  const memberList = userIds.map(uid => {
    const info = memberMap[uid] || memberMap[String(uid)] || {};
    return {
      userId: uid,
      memberName: info.name || 'N/A',
      ...sponsorCoachRowFields(info),
      educationCount: countMap[String(uid)] || 0,
    };
  }).sort((a, b) => b.educationCount - a.educationCount);

  // Compute summary stats
  const attended = memberList.filter(m => m.educationCount > 0).length;
  const notAttended = memberList.length - attended;
  const totalCount = memberList.reduce((sum, m) => sum + m.educationCount, 0);
  const topMember = memberList[0]?.educationCount > 0 ? memberList[0] : null;
  const avgAttendance = memberList.length > 0
    ? Math.round((totalCount / memberList.length) * 10) / 10
    : 0;

  return {
    httpStatus: 200,
    body: {
      success: true,
      dateRange,
      startDate: startStr,
      endDate: endStr,
      teamScope: resolvedScope,
      teamScopeCounts,
      members: memberList,
      stats: {
        totalMembers: memberList.length,
        attended,
        notAttended,
        topMember: topMember ? { name: topMember.memberName, count: topMember.educationCount } : null,
        avgAttendance,
      },
    },
  };
}

/**
 * Get detailed activity records for a specific activity type
 */
export async function getActivityDetails({
  userId,
  role,
  teamScope,
  labelId = null,
  activityType,
  dateRange,
  startDate: customStart,
  endDate: customEnd,
  page = 1,
  limit = ACTIVITY_REPORT_DEFAULT_PAGE_SIZE,
  search = '',
  sort = 'date',
  sortDir = 'desc',
  exportAll = false,
  clubFilter = '',
  filterColumn = '',
  filterValue = '',
  columnFilters = {},
  attendanceStatus = ACTIVITY_REPORT_ATTENDANCE.POSTED,
}) {
  const paginationOpts = {
    page, limit, search, sort, sortDir, exportAll, clubFilter, filterColumn, filterValue, columnFilters,
  };
  const perf = createActivityReportPerf('details');
  const [{ timezoneIana, startDate: startStr, endDate: endStr }, scope, ownedClubNames] = await Promise.all([
    resolveReportDateRange(userId, dateRange, customStart, customEnd),
    resolveVisibleActivityReportUserIds({ userId, role, teamScope, labelId }),
    loadViewerOwnedClubNames(userId),
  ]);
  perf.mark('scope_and_dates');

  const { userIds, teamScope: resolvedScope, teamScopeCounts, memberMeta, hiddenCacheToken } = scope;
  const rowsCacheKey = detailRowsCacheKey({
    userId,
    role,
    teamScope: resolvedScope,
    labelId,
    dateRange,
    startDate: startStr,
    endDate: endStr,
    activityType,
    search,
    clubFilter,
    columnFilters,
    sort,
    sortDir,
    attendanceStatus,
    hiddenCacheToken,
  });
  const clubsCacheKey = detailClubsCacheKey({
    userId,
    role,
    labelId,
    teamScope: resolvedScope,
    dateRange,
    startDate: startStr,
    endDate: endStr,
    activityType,
    attendanceStatus,
    hiddenCacheToken,
  });

  if (userIds.length === 0 && (labelId || activityType !== 'attendance' || isNotAttendedActivityReport(attendanceStatus))) {
    const empty = {
      httpStatus: 200,
      body: {
        success: true,
        activityType,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        teamScope: resolvedScope,
        teamScopeCounts,
        attendanceStatus,
        records: [],
        availableClubs: [],
        availableFilters: emptyActivityReportFilterOptions(),
        pagination: emptyPagination(page, limit),
      },
    };
    perf.done({ userCount: 0, recordCount: 0, payloadBytes: approxJsonBytes(empty.body) });
    return empty;
  }

  const cachedPrepared = getCachedDetailRows(rowsCacheKey);
  if (cachedPrepared) {
    const paged = slicePreparedActivityReportRows(cachedPrepared, paginationOpts);
    // Prepared cache may omit sponsors (page-only enrich path) — attach for this page.
    const records = await attachSponsorsToRecords(paged.records, {
      viewerUserId: userId,
      membersById: new Map(),
    });
    const facets = getCachedDetailClubs(clubsCacheKey) || {
      clubs: [],
      filters: emptyActivityReportFilterOptions(),
    };
    const body = {
      success: true,
      activityType,
      dateRange,
      startDate: startStr,
      endDate: endStr,
      teamScope: resolvedScope,
      teamScopeCounts,
      attendanceStatus,
      records,
      availableClubs: facets.clubs,
      availableFilters: facets.filters,
      pagination: paged.pagination,
    };
    perf.done({
      userCount: userIds.length,
      recordCount: records.length,
      totalRecords: paged.pagination.totalRecords,
      payloadBytes: approxJsonBytes(body),
      cache: 'rows-hit',
    });
    return { httpStatus: 200, body };
  }

  // Fetch only the activity table(s) needed for this tab (+ time windows) before member enrichment.
  const isAttendance = activityType === 'attendance';
  const hasScopeUsers = userIds.length > 0;
  const needsFood = isAttendance || ['breakfast', 'lunch', 'dinner', 'water'].includes(activityType);
  const [weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, timeWindows, qrAttendanceRecords] = await Promise.all([
    hasScopeUsers && (isAttendance || activityType === 'weight') ? repo.fetchWeightRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers && (isAttendance || activityType === 'education') ? repo.fetchEducationRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers && needsFood
      ? repo.fetchFoodRecords(userIds, startStr, endStr, timezoneIana, {
        includeAnalysisData: isAttendance || needsFoodAnalysisData(activityType),
      })
      : Promise.resolve([]),
    hasScopeUsers && (isAttendance || activityType === 'calories') ? repo.fetchStepRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    hasScopeUsers && (isAttendance || activityType === 'calories') ? repo.fetchWatchCalorieRecords(userIds, startStr, endStr, timezoneIana) : Promise.resolve([]),
    repo.fetchTimeWindows(),
    (isAttendance || activityType === 'education')
      ? loadScopedQrAttendanceRecords({
        startDate: startStr,
        endDate: endStr,
        timezoneIana,
        teamScope: resolvedScope,
        viewerUserId: userId,
        scopeUserIds: userIds,
        hiddenIds: scope.hiddenIds,
        sharedSponsorIds: scope.qrSharedSponsorIds,
        ownedClubNames,
        labelId,
      })
      : Promise.resolve([]),
  ]);
  perf.mark('activity_table');

  // Timezones only for users appearing in fetched activity rows (smaller map).
  const tzUserIds = collectTimezoneUserIds(
    weightRecords, educationRecords, foodRecords, stepRecords, watchRecords, qrAttendanceRecords,
  );
  const timezoneByUserId = tzUserIds.length > 0
    ? await getUserTimezonesIanaMap(tzUserIds)
    : {};
  perf.mark('timezones');

  const attendedUserIds = collectDetailRecordUserIds({
    activityType,
    weightRecords,
    educationRecords,
    foodRecords,
    stepRecords,
    watchRecords,
    qrAttendanceRecords,
    timeWindows,
    timezoneIana,
    timezoneByUserId,
  });
  const tableUserIds = resolveActivityReportTableUserIds(
    attendanceStatus,
    userIds,
    attendedUserIds,
    scope.hiddenIds,
  );
  const hasQrRows = hasAttendanceQrRows(activityType, attendanceStatus, qrAttendanceRecords);

  if (tableUserIds.length === 0 && !hasQrRows) {
    const empty = {
      httpStatus: 200,
      body: {
        success: true,
        activityType,
        dateRange,
        startDate: startStr,
        endDate: endStr,
        teamScope: resolvedScope,
        teamScopeCounts,
        attendanceStatus,
        records: [],
        availableClubs: [],
        availableFilters: emptyActivityReportFilterOptions(),
        pagination: emptyPagination(page, limit),
      },
    };
    setCachedDetailRows(rowsCacheKey, []);
    setCachedDetailClubs(clubsCacheKey, [], emptyActivityReportFilterOptions());
    perf.done({
      userCount: userIds.length,
      recordCount: 0,
      detailUserCount: 0,
      payloadBytes: approxJsonBytes(empty.body),
    });
    return empty;
  }

  // Enrich only members who appear in this tab — not the full team.
  const members = tableUserIds.length > 0
    ? filterPublicAggregateUsers(
      await repo.fetchMemberDetails(tableUserIds),
      { viewerUserId: userId },
    )
    : [];
  perf.mark('member_fetch');

  const {
    records,
    pagination,
    preparedRows,
    availableClubs,
    availableFilters,
  } = await buildPagedActivityRecords({
    activityType,
    members,
    viewerUserId: userId,
    memberMeta,
    timezoneIana,
    timezoneByUserId,
    weightRecords,
    educationRecords,
    foodRecords,
    stepRecords,
    watchRecords,
    qrAttendanceRecords,
    timeWindows,
    paginationOpts,
    attendanceStatus,
    startDateYmd: startStr,
    endDateYmd: endStr,
    hiddenUserIds: scope.hiddenIds,
    teamScope: resolvedScope,
    scopeUserIds: userIds,
    qrSharedSponsorIds: scope.qrSharedSponsorIds,
    ownedClubNames,
    labelId,
  });
  setCachedDetailRows(rowsCacheKey, preparedRows);
  setCachedDetailClubs(clubsCacheKey, availableClubs || [], availableFilters);
  perf.mark('build_and_paginate');

  const effectiveTeamScopeCounts = activityType === 'attendance'
    ? adjustTeamScopeCountsForAttendance(
      teamScopeCounts,
      qrAttendanceRecords,
      userId,
      scope.qrSharedSponsorIds,
      ownedClubNames,
    )
    : teamScopeCounts;

  const body = {
    success: true,
    activityType,
    dateRange,
    startDate: startStr,
    endDate: endStr,
    teamScope: resolvedScope,
    teamScopeCounts: effectiveTeamScopeCounts,
    attendanceStatus,
    records,
    availableClubs: availableClubs || [],
    availableFilters: availableFilters || emptyActivityReportFilterOptions(),
    pagination,
  };
  perf.done({
    userCount: userIds.length,
    detailUserCount: tableUserIds.length,
    recordCount: records.length,
    totalRecords: pagination.totalRecords,
    payloadBytes: approxJsonBytes(body),
    cache: 'miss',
  });
  return { httpStatus: 200, body };
}
