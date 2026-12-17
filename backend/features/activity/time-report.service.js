import {
  IANA_IST,
  normalizeStoredTimestampToUtcIso,
  parseRelativeDateRangeYmd,
  timestampToCalendarYmd,
} from '../../shared/lib/datetime/index.js';
import { resolveFoodTimestamp } from '../../shared/lib/datetime/foodTimestamp.js';
import { enumerateScoreDates } from '../wellness-score/domain/date-range.js';
import { getUserTimezoneIana, getUserTimezonesIanaMap, resolveTimezoneFromMap } from '../user/domain/userTimezone.js';
import * as repo from './time-report.repository.js';
import { resolveCalorieTargetFromProfile } from '../../utils/tdeeCalculations.js';
import {
  computeAverageTime, extractLocalDateString,
  groupRecordsByDate, pickEarliestRecordPerActivity,
} from '../../utils/timeReportHelpers.js';
import { getDualCoachingTeamHierarchy } from '../../utils/disciplineCalculationsQuery.js';
import { isExemptedBeverageOnly, isNonMealNutritionOnly, isExemptedFood, extractFoodItemsFromAnalysis, getFoodItemName } from '../../utils/foodTypeDetection.js';
import { isHalaEducationTopic } from '../wellness-score/domain/education-log.helpers.js';

const DEFAULT_WINDOWS = {
  weight:    { start: '03:00:00', end: '06:30:00' },
  breakfast: { start: '05:30:00', end: '08:30:00' },
  lunch:     { start: '12:00:00', end: '16:00:00' },
  dinner:    { start: '17:30:00', end: '20:30:00' },
  education: { start: '05:00:00', end: '23:00:00' },
  hala: { start: '05:15:00', end: '06:00:00' },
};
const DEFAULT_WATER_REQUIRED_ML = 2500;

async function resolveUsers(role, userIdInt) {
  if (role === 'admin') return repo.fetchAdminUsers();
  if (role === 'coach') {
    const hierarchy = await getDualCoachingTeamHierarchy(userIdInt, false);
    const seen = new Set();
    return (hierarchy || []).reduce((acc, m) => {
      if (!seen.has(m.UserId)) {
        seen.add(m.UserId);
        acc.push({
          UserId: m.UserId, UserName: m.UserName, Email: m.Email, Role: m.Role,
          Bmr: m.Bmr ?? null, PhysicalActivityLevel: m.PhysicalActivityLevel ?? null,
        });
      }
      return acc;
    }, []);
  }
  const me = await repo.fetchSelfUser(userIdInt);
  if (!me) return null;
  return [me];
}

function buildWindowMap(twData) {
  const windowMap = {};
  for (const tw of (twData || [])) {
    const key = String(tw.ActivityType || '').toLowerCase();
    windowMap[key] = { start: tw.WindowStartTime, end: tw.WindowEndTime };
  }
  return {
    weight:    windowMap.weight    || DEFAULT_WINDOWS.weight,
    breakfast: windowMap.breakfast || DEFAULT_WINDOWS.breakfast,
    lunch:     windowMap.lunch     || DEFAULT_WINDOWS.lunch,
    dinner:    windowMap.dinner    || DEFAULT_WINDOWS.dinner,
    education: windowMap.education || DEFAULT_WINDOWS.education,
    hala:      windowMap.hala      || DEFAULT_WINDOWS.hala,
  };
}

function indexRecords(results, usersInfo) {
  const [twR, wR, eR, foodR, sR, bmrR] = results;
  const weightByUser = new Map(), educationByUser = new Map(), foodByUser = new Map();
  const waterFoodByUser = new Map(), stepByUser = new Map();
  const userBmrMap = {}, userBodyWeightMap = {};

  for (const r of (wR.data || [])) {
    if (!weightByUser.has(r.UserId)) weightByUser.set(r.UserId, []);
    weightByUser.get(r.UserId).push(r);
  }
  for (const r of (eR.data || [])) {
    if (r.Topic && String(r.Topic).startsWith('Calories Burned:')) continue;
    const uid = parseInt(r.UserId, 10);
    if (!educationByUser.has(uid)) educationByUser.set(uid, []);
    educationByUser.get(uid).push({ CreatedAt: r.CreatedAt, Topic: r.Topic });
  }
  // Split one food payload into meal vs beverage-only buckets (same filters as before)
  for (const r of (foodR.data || [])) {
    const uid = parseInt(r.UserID, 10);
    if (isExemptedBeverageOnly(r.AnalysisData)) {
      if (!waterFoodByUser.has(uid)) waterFoodByUser.set(uid, []);
      waterFoodByUser.get(uid).push(r);
    } else if (!isNonMealNutritionOnly(r.AnalysisData)) {
      if (!foodByUser.has(uid)) foodByUser.set(uid, []);
      foodByUser.get(uid).push({
        CreatedAt: r.CreatedAt,
        TotalCalories: r.TotalCalories,
        AnalysisData: r.AnalysisData,
      });
    }
    // Target Nutrition / supplements: neither meal nor water
  }
  for (const r of (sR.data || [])) {
    if (!stepByUser.has(r.UserId)) stepByUser.set(r.UserId, []);
    stepByUser.get(r.UserId).push(r);
  }
  for (const u of usersInfo) {
    const target = resolveCalorieTargetFromProfile({
      bmr: u.Bmr,
      physicalActivityLevel: u.PhysicalActivityLevel,
    });
    userBmrMap[u.UserId] = target;
  }
  for (const r of (bmrR.data || [])) {
    if (!(r.UserId in userBodyWeightMap)) {
      const w = parseFloat(r.Weight);
      userBodyWeightMap[r.UserId] = (!isNaN(w) && w > 0) ? w : null;
    }
  }
  return { twData: twR.data, weightByUser, educationByUser, foodByUser, waterFoodByUser, stepByUser, userBmrMap, userBodyWeightMap };
}

function buildWaterAndCalorieMaps(uid, indexed, timezoneIana) {
  const { waterFoodByUser, foodByUser, stepByUser, userBmrMap, userBodyWeightMap } = indexed;
  const bodyWeight = userBodyWeightMap[uid] || null;
  const requiredWaterMl = bodyWeight ? Math.round((bodyWeight / 20) * 1000) : DEFAULT_WATER_REQUIRED_ML;
  const waterVolumeByDate = {}, waterLastTimeByDate = {};
  for (const r of (waterFoodByUser.get(uid) || [])) {
    // Food/beverage CreatedAt: IST storage → owner calendar day
    let dateStr;
    let timeOnly;
    try {
      ({ calendarYmd: dateStr, timeOfDay: timeOnly } = resolveFoodTimestamp(r.CreatedAt, timezoneIana));
    } catch {
      continue;
    }
    if (!waterVolumeByDate[dateStr]) waterVolumeByDate[dateStr] = 0;
    const hhmm = timeOnly.slice(0, 5);
    if (!waterLastTimeByDate[dateStr] || hhmm > waterLastTimeByDate[dateStr]) waterLastTimeByDate[dateStr] = hhmm;
    try {
      const analysisData = typeof r.AnalysisData === 'string' ? JSON.parse(r.AnalysisData) : r.AnalysisData;
      extractFoodItemsFromAnalysis(analysisData).forEach((food) => {
        if (isExemptedFood(getFoodItemName(food))) {
          const ml = parseFloat(food.volume_ml) || parseFloat(food.weight_g) || parseFloat(food.estimatedWeight) || 0;
          waterVolumeByDate[dateStr] += ml;
        }
      });
    } catch (_) { /* skip */ }
  }
  const waterDoneSet = new Set(
    Object.entries(waterVolumeByDate).filter(([, ml]) => ml >= requiredWaterMl).map(([d]) => d)
  );

  const bmrTarget = userBmrMap[uid] || null;
  const calDoneSet = new Set();
  const calLastTimeByDate = {};
  const calBurnedByDate = {};
  for (const r of (stepByUser.get(uid) || [])) {
    if ((r.Steps || 0) > 0 || (r.CaloriesBurned || 0) > 0) {
      let dateStr;
      try {
        const utcIso = normalizeStoredTimestampToUtcIso(r.CreatedAt, IANA_IST);
        dateStr = timestampToCalendarYmd(utcIso, timezoneIana);
      } catch {
        continue;
      }
      if (!dateStr) continue;
      const burned = parseFloat(r.CaloriesBurned) || 0;
      if ((calBurnedByDate[dateStr] || 0) < burned) calBurnedByDate[dateStr] = burned;
    }
  }
  if (bmrTarget && bmrTarget > 0) {
    const calConsumedByDate = {};
    for (const r of (foodByUser.get(uid) || [])) {
      if (isExemptedBeverageOnly(r.AnalysisData)) continue;
      let dateStr;
      try {
        dateStr = resolveFoodTimestamp(r.CreatedAt, timezoneIana).calendarYmd;
      } catch {
        continue;
      }
      if (!dateStr) continue;
      const cal = parseFloat(r.TotalCalories) || 0;
      calConsumedByDate[dateStr] = (calConsumedByDate[dateStr] || 0) + cal;
    }
    for (const dateStr of Object.keys(calConsumedByDate)) {
      const net = calConsumedByDate[dateStr] - (calBurnedByDate[dateStr] || 0);
      if (net <= bmrTarget) calDoneSet.add(dateStr);
    }
  }
  return { waterDoneSet, waterLastTimeByDate, waterVolumeByDate, calDoneSet, calLastTimeByDate, calBurnedByDate };
}

function pickEducationAttendance(dayRecords, windows) {
  const halaRecords = [];
  const educationRecords = [];
  for (const record of (dayRecords || [])) {
    if (isHalaEducationTopic(record.Topic)) halaRecords.push(record);
    else educationRecords.push(record);
  }
  const hala = pickEarliestRecordPerActivity(halaRecords, windows.hala);
  const education = pickEarliestRecordPerActivity(educationRecords, windows.education);

  const onTime = [hala, education].filter((row) => row.status === 'on-time' && row.timeHHMM);
  if (onTime.length) {
    onTime.sort((a, b) => String(a.timeHHMM).localeCompare(String(b.timeHHMM)));
    return onTime[0];
  }
  const late = [hala, education].filter((row) => row.status === 'late' && row.timeHHMM);
  if (late.length) {
    late.sort((a, b) => String(a.timeHHMM).localeCompare(String(b.timeHHMM)));
    return late[0];
  }
  return { timeHHMM: null, status: 'missed' };
}

function buildUserReport(uid, info, dateList, windows, indexed, timezoneIana) {
  const weightDateMap    = groupRecordsByDate(indexed.weightByUser.get(uid)    || [], timezoneIana);
  const educationDateMap = groupRecordsByDate(indexed.educationByUser.get(uid) || [], timezoneIana);
  const foodDateMap      = groupRecordsByDate(indexed.foodByUser.get(uid)      || [], timezoneIana);
  const wcMaps = buildWaterAndCalorieMaps(uid, indexed, timezoneIana);

  const collected = { weight: [], breakfast: [], lunch: [], dinner: [], education: [] };
  const lateCounts = { weight: 0, breakfast: 0, lunch: 0, dinner: 0, education: 0 };

  const dailyReports = dateList.map((date) => {
    const w = pickEarliestRecordPerActivity(weightDateMap.get(date)    || [], windows.weight);
    const b = pickEarliestRecordPerActivity(foodDateMap.get(date)      || [], windows.breakfast, windows.lunch.start);
    const l = pickEarliestRecordPerActivity(foodDateMap.get(date)      || [], windows.lunch, windows.dinner.start);
    const d = pickEarliestRecordPerActivity(foodDateMap.get(date)      || [], windows.dinner);
    const e = pickEducationAttendance(educationDateMap.get(date) || [], windows);
    if (w.timeHHMM) { collected.weight.push(w.timeHHMM);    if (w.status === 'late') lateCounts.weight++; }
    if (b.timeHHMM) { collected.breakfast.push(b.timeHHMM); if (b.status === 'late') lateCounts.breakfast++; }
    if (l.timeHHMM) { collected.lunch.push(l.timeHHMM);     if (l.status === 'late') lateCounts.lunch++; }
    if (d.timeHHMM) { collected.dinner.push(d.timeHHMM);    if (d.status === 'late') lateCounts.dinner++; }
    if (e.timeHHMM) { collected.education.push(e.timeHHMM); if (e.status === 'late') lateCounts.education++; }

    const waterStatus = wcMaps.waterDoneSet.has(date) ? 'on-time' : 'missed';
    const calStatus   = wcMaps.calDoneSet.has(date)   ? 'on-time' : 'missed';
    return {
      date,
      activities: {
        weight:    { time: w.timeHHMM, status: w.status },
        breakfast: { time: b.timeHHMM, status: b.status },
        lunch:     { time: l.timeHHMM, status: l.status },
        dinner:    { time: d.timeHHMM, status: d.status },
        education: { time: e.timeHHMM, status: e.status },
        water:          { time: wcMaps.waterLastTimeByDate[date] || null, status: waterStatus, totalLiters: parseFloat(((wcMaps.waterVolumeByDate[date] || 0) / 1000).toFixed(2)) },
        caloriesBurned: { time: wcMaps.calLastTimeByDate[date] || null,   status: calStatus,   calories: Math.round(wcMaps.calBurnedByDate[date] || 0) },
      },
    };
  });

  const avg = (k) => computeAverageTime(collected[k]);
  const lateFlag = (k) => collected[k].length > 0 && (lateCounts[k] / collected[k].length) >= 0.5;
  return {
    userId: uid,
    name: info?.UserName || null,
    email: info?.Email || null,
    role: info?.Role || null,
    averageTimes: {
      weight: avg('weight'), breakfast: avg('breakfast'), lunch: avg('lunch'),
      dinner: avg('dinner'), education: avg('education'), water: null, caloriesBurned: null,
    },
    consistentlyLate: {
      weight: lateFlag('weight'), breakfast: lateFlag('breakfast'), lunch: lateFlag('lunch'),
      dinner: lateFlag('dinner'), education: lateFlag('education'), water: false, caloriesBurned: false,
    },
    days: dailyReports,
  };
}

export async function getTimeReport({ userId, role, dateRange, startDate, endDate }) {
  const timezoneIana = await getUserTimezoneIana(userId);
  const { startDate: startStr, endDate: endStr } = parseRelativeDateRangeYmd(
    dateRange,
    dateRange === 'custom' ? startDate : undefined,
    dateRange === 'custom' ? endDate : undefined,
    timezoneIana,
  );

  const usersInfo = await resolveUsers(role, userId);
  if (usersInfo === null) {
    return { httpStatus: 404, body: { success: false, message: 'User not found or inactive' } };
  }
  const targetUserIds = usersInfo.map((u) => u.UserId);
  if (targetUserIds.length === 0) {
    return {
      httpStatus: 200,
      body: { success: true, dateRange, startDate: startStr, endDate: endStr, totalUsers: 0, data: [] },
    };
  }

  const results = await repo.fetchTimeReportData(targetUserIds, startStr, endStr, timezoneIana);
  const windows = buildWindowMap(results[0].data);
  const dateList = enumerateScoreDates(startStr, endStr);
  const indexed = indexRecords(results, usersInfo);
  const userInfoMap = new Map(usersInfo.map((u) => [u.UserId, u]));
  const timezoneByUserId = await getUserTimezonesIanaMap(targetUserIds);

  const responseData = targetUserIds.map((uid) =>
    buildUserReport(
      uid,
      userInfoMap.get(uid),
      dateList,
      windows,
      indexed,
      resolveTimezoneFromMap(timezoneByUserId, uid, timezoneIana),
    )
  );

  return {
    httpStatus: 200,
    body: {
      success: true, dateRange, startDate: startStr, endDate: endStr,
      timeWindows: windows, totalUsers: responseData.length, data: responseData,
    },
  };
}
