/**
 * Live-date wrapper around appendMarathonWhatsAppNotice.
 * Uses the same timezone as the Home banner (profile, else device).
 * Honours `marathon.testDate` when no explicit YYYY-MM-DD is passed.
 */
import {
  todayBusinessDate,
  resolveBusinessTimezone,
} from '../../shared/utils/datetimeUtils';
import { getDeviceTimezoneIana } from '../../shared/utils/deviceTimezone';
import storage from '../../shared/lib/storage';
import { isFlagEnabled } from '../../config/featureFlags';
import {
  parseNumericDbUserId,
  readNumericDbUserId,
} from '../../shared/services/numericDbUserId';
import {
  getMarathonCalendarState,
  resolveMarathonToday,
  MARATHON_TEST_DATE_STORAGE_KEY,
} from './domain/marathonCalendar';
import { appendMarathonWhatsAppNotice } from './domain/marathonShareCaption';
import {
  formatMarathonWeightWhatsAppNoticeLines,
  isValidMarathonWeightKg,
  mergeMarathonWeightComparisonForShare,
} from './domain/marathonWeightComparison';
import { getMarathonWeightComparisonFromCache } from './marathonWeightComparisonCache';
import { getCachedProfile } from '../user/services/user.api';
import { refreshMarathonWeightComparisonCache } from '../weight/services/weight.api';
import { getDailyWellnessScoreCached } from '../wellness-score-sheet/services/dailyWellnessScoreCache';
import { formatWellnessScoreWhatsAppNoticeLines } from '../wellness-score-sheet/domain/wellnessScoreShareCaption';
import {
  resolveWellnessScoreShareDelta,
  seedWellnessScoreShareBaseline,
} from '../wellness-score-sheet/services/wellnessScoreShareBaseline';

/**
 * Profile IANA when set; otherwise the device timezone (same as DetoxDayReminder).
 * @param {unknown} timezoneSource User object, IANA string, or null
 * @returns {string}
 */
export function resolveMarathonTimezoneSource(timezoneSource) {
  if (typeof timezoneSource === 'string' && timezoneSource.trim()) {
    return timezoneSource.trim();
  }
  if (
    timezoneSource
    && typeof timezoneSource === 'object'
    && (timezoneSource.timezone || timezoneSource.timezoneIana || timezoneSource.Timezone)
  ) {
    return resolveBusinessTimezone(timezoneSource);
  }
  return resolveBusinessTimezone(getDeviceTimezoneIana());
}

/**
 * Client business date for marathon UI (profile + share), honouring test override.
 * @param {unknown} timezoneSource
 * @returns {string}
 */
export function getClientMarathonBusinessYmd(timezoneSource) {
  const tz = resolveMarathonTimezoneSource(timezoneSource);
  const liveToday = todayBusinessDate(tz, new Date());
  const stored = storage.get(MARATHON_TEST_DATE_STORAGE_KEY);
  return resolveMarathonToday(liveToday, stored);
}

/**
 * Load marathon Day 0 comparison for profile using the same calendar as share.
 * @param {object} [options]
 * @param {string|number|null} [options.userId]
 * @param {unknown} [options.timezoneSource]
 * @param {object|null} [options.fromProfile]
 * @returns {Promise<object|null>}
 */
export async function loadProfileMarathonWeightComparison({
  userId = null,
  timezoneSource,
  fromProfile = null,
} = {}) {
  const ymd = getClientMarathonBusinessYmd(timezoneSource);
  const state = getMarathonCalendarState(ymd);
  const inMarathonWindow = state.inMarathon && state.marathonDay != null;

  if (fromProfile) {
    return fromProfile;
  }

  if (userId && (inMarathonWindow || !state.inMarathon)) {
    try {
      const fetched = await refreshMarathonWeightComparisonCache(userId, { todayYmd: ymd });
      if (fetched) return fetched;
    } catch {
      /* profile must stay usable */
    }
  }

  if (inMarathonWindow) {
    return { mode: 'running', partial: true, days: [] };
  }

  return { mode: 'gap', partial: true };
}

/**
 * @param {unknown} user
 * @returns {object|null}
 */
function resolveMarathonWeightComparisonFromProfileCache(user) {
  if (!user || typeof user !== 'object') return null;
  const email = user.email || user.Email;
  if (!email) return null;
  const profile = getCachedProfile(email);
  return profile?.data?.marathonWeightComparison ?? null;
}

/**
 * @param {unknown} user
 * @param {unknown} userId
 * @returns {string|null}
 */
function resolveShareUserId(user, userId) {
  if (userId != null && userId !== '') return String(userId);
  if (!user || typeof user !== 'object') return null;
  const id = user.id ?? user.userId ?? user.UserId;
  return id != null && id !== '' ? String(id) : null;
}

/**
 * Sync marathon comparison for share (cache / profile only — no network).
 * Use on mobile web before navigator.share so the user-gesture window is not lost.
 *
 * @param {object} [options]
 * @param {object|null} [options.user]
 * @param {unknown} [options.timezoneSource]
 * @param {unknown} [options.currentMarathonDay0Weight]
 * @param {object|null|undefined} [options.marathonWeightComparison]
 * @returns {object|null}
 */
export function peekMarathonWeightComparisonForShare({
  user = null,
  timezoneSource,
  currentMarathonDay0Weight,
  marathonWeightComparison,
} = {}) {
  let comparison = marathonWeightComparison ?? null;
  if (comparison == null) {
    comparison = getMarathonWeightComparisonFromCache()
      ?? resolveMarathonWeightComparisonFromProfileCache(user);
  }

  const ymd = getClientMarathonBusinessYmd(timezoneSource ?? user);
  const state = getMarathonCalendarState(ymd);

  if (currentMarathonDay0Weight !== undefined) {
    return mergeMarathonWeightComparisonForShare(
      comparison,
      currentMarathonDay0Weight,
      state.marathonDay,
    );
  }
  return comparison;
}

/**
 * Load marathon Day 0 comparison for share when cache is empty or partial.
 * Uses the same business date as the Day 0 caption (profile/device tz + test override).
 *
 * @param {object} [options]
 * @param {object|null} [options.user]
 * @param {string|number|null} [options.userId]
 * @param {unknown} [options.timezoneSource]
 * @param {unknown} [options.currentMarathonDay0Weight]
 * @param {object|null|undefined} [options.marathonWeightComparison]
 * @returns {Promise<object|null>}
 */
export async function ensureMarathonWeightComparisonForShare({
  user = null,
  userId = null,
  timezoneSource,
  currentMarathonDay0Weight,
  marathonWeightComparison,
} = {}) {
  let comparison = marathonWeightComparison ?? null;
  if (comparison == null) {
    comparison = getMarathonWeightComparisonFromCache()
      ?? resolveMarathonWeightComparisonFromProfileCache(user);
  }

  const tz = resolveMarathonTimezoneSource(timezoneSource ?? user);
  const liveToday = todayBusinessDate(tz, new Date());
  const stored = storage.get(MARATHON_TEST_DATE_STORAGE_KEY);
  const ymd = resolveMarathonToday(liveToday, stored);
  const state = getMarathonCalendarState(ymd);

  if (currentMarathonDay0Weight !== undefined) {
    const merged = mergeMarathonWeightComparisonForShare(
      comparison,
      currentMarathonDay0Weight,
      state.marathonDay,
    );
    if (formatMarathonWeightWhatsAppNoticeLines(merged, state).length > 0) {
      return merged;
    }
  } else if (formatMarathonWeightWhatsAppNoticeLines(comparison, state).length > 0) {
    return comparison;
  }

  const resolvedUserId = resolveShareUserId(user, userId);
  if (!resolvedUserId) return comparison;

  if (!comparison) {
    comparison = state.inMarathon
      ? { mode: 'running', partial: true, days: [] }
      : { mode: 'gap', partial: true };
  }

  try {
    const fetched = await refreshMarathonWeightComparisonCache(resolvedUserId, {
      todayYmd: ymd,
      currentDay0Weight: currentMarathonDay0Weight,
    });
    if (fetched) comparison = fetched;
  } catch {
    /* share must stay non-blocking */
  }

  if (currentMarathonDay0Weight !== undefined) {
    return mergeMarathonWeightComparisonForShare(
      comparison,
      currentMarathonDay0Weight,
      state.marathonDay,
    ) ?? { mode: 'gap', partial: true, previousMarathonEndWeight: null, currentWeight: null };
  }
  return comparison ?? { mode: 'gap', partial: true };
}

/**
 * Weight comparison lines (Previous Marathon End / Current Weight, or Day 0 vs today)
 * belong only on weight shares. Food, water, education, and other captions still get
 * the Marathon Day N / Tomorrow marathon sequence.
 *
 * @param {string|{ includeWeightComparison?: boolean, currentMarathonDay0Weight?: unknown }|null|undefined} ymdOrOptions
 * @param {unknown} currentMarathonDay0Weight
 * @returns {boolean}
 */
function resolveIncludeWeightComparison(ymdOrOptions, currentMarathonDay0Weight) {
  if (ymdOrOptions && typeof ymdOrOptions === 'object' && typeof ymdOrOptions.includeWeightComparison === 'boolean') {
    return ymdOrOptions.includeWeightComparison;
  }
  return isValidMarathonWeightKg(currentMarathonDay0Weight);
}

/**
 * @param {unknown} user
 * @returns {number|null}
 */
function resolveInitialWeightFromProfileCache(user) {
  if (!user || typeof user !== 'object') return null;
  const direct = user.initialWeight ?? user.InitialWeight;
  if (isValidMarathonWeightKg(direct)) return Number(direct);
  const email = user.email || user.Email;
  if (!email) return null;
  const profile = getCachedProfile(email);
  const fromProfile = profile?.data?.initialWeight;
  return isValidMarathonWeightKg(fromProfile) ? Number(fromProfile) : null;
}

/**
 * @param {unknown} caption
 * @param {string|{ ymd?: string, user?: object, timezoneSource?: unknown, timezoneIana?: string, now?: Date, marathonWeightComparison?: object|null, currentMarathonDay0Weight?: unknown, includeWeightComparison?: boolean, initialWeight?: unknown, wellnessScore?: object|null, includeWellnessScore?: boolean }} [ymdOrOptions]
 * @returns {string}
 */
export function withMarathonWhatsAppNotice(caption, ymdOrOptions) {
  let ymdOverride = null;
  let timezoneSource;
  let now;
  let marathonWeightComparison = null;
  let currentMarathonDay0Weight;
  let initialWeight;
  let user;
  let wellnessScore;
  let includeWellnessScore = true;

  if (typeof ymdOrOptions === 'string') {
    ymdOverride = ymdOrOptions;
  } else if (ymdOrOptions && typeof ymdOrOptions === 'object') {
    ymdOverride = ymdOrOptions.ymd || ymdOrOptions.ymdOverride || null;
    timezoneSource = ymdOrOptions.timezoneSource
      ?? ymdOrOptions.timezoneIana
      ?? ymdOrOptions.user;
    now = ymdOrOptions.now;
    user = ymdOrOptions.user;
    if (ymdOrOptions.marathonWeightComparison !== undefined) {
      marathonWeightComparison = ymdOrOptions.marathonWeightComparison;
    }
    if (ymdOrOptions.currentMarathonDay0Weight !== undefined) {
      currentMarathonDay0Weight = ymdOrOptions.currentMarathonDay0Weight;
    }
    if (ymdOrOptions.initialWeight !== undefined) {
      initialWeight = ymdOrOptions.initialWeight;
    }
    if (ymdOrOptions.wellnessScore !== undefined) {
      wellnessScore = ymdOrOptions.wellnessScore;
    }
    if (ymdOrOptions.includeWellnessScore === false) {
      includeWellnessScore = false;
    }
  }

  const includeWeightComparison = resolveIncludeWeightComparison(
    ymdOrOptions,
    currentMarathonDay0Weight,
  );

  if (!includeWeightComparison) {
    marathonWeightComparison = null;
  } else if (marathonWeightComparison === null) {
    marathonWeightComparison = getMarathonWeightComparisonFromCache()
      ?? resolveMarathonWeightComparisonFromProfileCache(user);
  }

  const tz = resolveMarathonTimezoneSource(timezoneSource);
  const live = ymdOverride || todayBusinessDate(
    tz,
    now instanceof Date ? now : new Date(),
  );
  const stored = ymdOverride ? null : storage.get(MARATHON_TEST_DATE_STORAGE_KEY);
  const ymd = resolveMarathonToday(live, stored);
  const state = getMarathonCalendarState(ymd);

  if (includeWeightComparison && marathonWeightComparison == null) {
    marathonWeightComparison = state.inMarathon
      ? { mode: 'running', partial: true, days: [] }
      : { mode: 'gap', partial: true };
  }

  if (includeWeightComparison && isValidMarathonWeightKg(currentMarathonDay0Weight)) {
    marathonWeightComparison = mergeMarathonWeightComparisonForShare(
      marathonWeightComparison,
      currentMarathonDay0Weight,
      state.marathonDay,
    ) ?? { mode: 'gap', partial: true, previousMarathonEndWeight: null, currentWeight: null };
  }

  if (includeWeightComparison && !isValidMarathonWeightKg(initialWeight)) {
    initialWeight = resolveInitialWeightFromProfileCache(user);
  }

  // Current wellness score on every share (food / water / edu / weight / …).
  // Prefer an explicit freshly-fetched score from ensureDailyWellnessScoreForShare;
  // otherwise fall back to today's cache (may be briefly stale right after a log).
  let wellnessScoreLines = [];
  if (includeWellnessScore && isFlagEnabled('ff.wellness-score-sheet')) {
    const explicitUserId = (ymdOrOptions && typeof ymdOrOptions === 'object')
      ? parseNumericDbUserId(ymdOrOptions.userId)
      : null;
    const fallbackScoreDate = todayBusinessDate(
      tz,
      now instanceof Date ? now : new Date(),
    );
    let scoreUserId = readNumericDbUserId(user)
      || explicitUserId
      || parseNumericDbUserId(wellnessScore?.userId);
    const score = wellnessScore
      || getDailyWellnessScoreCached(scoreUserId, fallbackScoreDate);
    scoreUserId = scoreUserId || parseNumericDbUserId(score?.userId);
    const rawScoreDate = score?.date ? String(score.date) : '';
    const scoreDate = /^\d{4}-\d{2}-\d{2}$/.test(rawScoreDate)
      ? rawScoreDate
      : fallbackScoreDate;
    if (score?.shareBaseline && scoreUserId != null) {
      seedWellnessScoreShareBaseline(scoreUserId, score.shareBaseline);
    }
    // Arrow + points vs the member's previous post (same business day).
    const scoreDelta = resolveWellnessScoreShareDelta(
      scoreUserId,
      scoreDate,
      score?.totalEarned,
    );
    wellnessScoreLines = formatWellnessScoreWhatsAppNoticeLines(
      score?.totalEarned,
      score?.totalPossible,
      scoreDelta,
    );
  }

  return appendMarathonWhatsAppNotice(
    caption,
    ymd,
    includeWeightComparison ? marathonWeightComparison : null,
    {
      includeWeightComparison,
      initialWeight: includeWeightComparison ? initialWeight : null,
      currentWeight: includeWeightComparison ? currentMarathonDay0Weight : null,
      wellnessScoreLines,
    },
  );
}
