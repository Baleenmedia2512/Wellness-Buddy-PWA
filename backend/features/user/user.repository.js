/**
 * User feature — repository layer. Owns team_table + cross-cutting deletes
 * needed for account removal.
 */
import { getMysqlClient } from '../../utils/mysqlClient.js';
import { getPrisma } from '../../shared/lib/prisma.js';
import { nowUtc, utcInstantToLegacyIstWallStorage, IANA_IST, shiftDateYmd } from '../../shared/lib/datetime/index.js';
import {
  applyBeforeDayFilter,
  applyDayFilterWidened,
  applySinceDayStartFilter,
} from '../../shared/lib/datetime/applyDayFilter.js';
import { resolveInitialWeightAtCommunityJoin } from './domain/initialWeight.rules.js';
import { buildCardPatchFromProfile } from '../body-parameters-card/domain/sync.rules.js';
import { findLatestCardForProfileSync } from '../body-parameters-card/data/card.repo.js';
import { buildAdoptProfileMetricsPatch } from './domain/onboardingEmail.rules.js';
import { herbalifeDateToSql, sqlDateToHerbalife } from './domain/profileIntro.rules.js';
import logger from '../../shared/lib/logger.js';

const TEAM = 'team_table';
const APPROVALS = 'approval_requests_table';

function legacyIstWallNow() {
  return utcInstantToLegacyIstWallStorage(nowUtc(), IANA_IST);
}

export async function findByEmail(email, columns = '"UserId", "UserName", "Email"') {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select(columns)
    .ilike('Email', email)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

export async function findByExactEmail(email, columns) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select(columns)
    .eq('"Email"', email)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * Find a team_table row with this email (case-insensitive), excluding one UserId.
 * Used to enforce unique email before first-time assignment on phone-OTP users.
 *
 * @param {string} email
 * @param {number} excludeUserId
 * @param {string} [columns]
 * @returns {Promise<object|null>}
 */
export async function findByEmailExcludingUserId(
  email,
  excludeUserId,
  columns = '"UserId"',
) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  const uid = Number(excludeUserId);
  if (!Number.isFinite(uid) || uid < 1) return null;

  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select(columns)
    .ilike('Email', normalized)
    .neq('UserId', uid)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * @param {string|number} userId
 * @param {string} [columns]
 */
export async function findByUserId(userId, columns = '"UserId", "Role"') {
  const uid = Number.parseInt(String(userId), 10);
  if (!Number.isFinite(uid) || uid <= 0) return null;
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select(columns)
    .eq('"UserId"', uid)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

export async function findByUsername(username) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserId"')
    .eq('"UserName"', username)
    .limit(1);
  if (error) throw error;
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

export async function getProfile(email) {
  // Consent / optional body-metric columns are optional until migrations are applied.
  // Fat % lives on team_table.BodyFat (independent) and is mirrored to weight rows when present.
  const withPhotos =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", recovered_health_issues, transformation_photos';
  const withKeyAndPhotos = `"ProfileImageKey", ${withPhotos}`;
  const fullCols =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", recovered_health_issues';
  const withMetricsNoHealth =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm"';
  const withConsentNoMetrics =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion"';
  const noConsentCols =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana';

  async function load(cols) {
    return findByEmail(email, cols);
  }

  try {
    return await load(withKeyAndPhotos);
  } catch (errKey) {
    const msgKey = String(errKey?.message || errKey || '');
    if (!/column/i.test(msgKey)) throw errKey;
    if (!/ProfileImageKey|transformation_photos/i.test(msgKey)) throw errKey;
  }

  try {
    return await load(withPhotos);
  } catch (errPhotos) {
    const msgPhotos = String(errPhotos?.message || errPhotos || '');
    if (!/column/i.test(msgPhotos)) throw errPhotos;
    if (!/transformation_photos/i.test(msgPhotos)) throw errPhotos;
  }

  try {
    return await load(fullCols);
  } catch (err) {
    let current = err;
    const msg = String(current?.message || current || '');
    if (!/column/i.test(msg)) throw current;
    if (/recovered_health_issues/i.test(msg)) {
      try {
        return await load(withMetricsNoHealth);
      } catch (errHealth) {
        const msgH = String(errHealth?.message || errHealth || '');
        if (!/column/i.test(msgH)) throw errHealth;
        current = errHealth;
      }
    }
    const msg2 = String(current?.message || current || '');
    const missingMetrics = /Age|BodyFat|VisceralFat|BodyAge|ChestCm|WaistCm|HipCm/i.test(msg2);
    if (missingMetrics) {
      try {
        return await load(withConsentNoMetrics);
      } catch (err2) {
        const msg3 = String(err2?.message || err2 || '');
        if (!/column/i.test(msg3)) throw err2;
        return load(noConsentCols);
      }
    }
    const missingConsent = /ConsentAcceptedAt|ConsentVersion/i.test(msg2);
    if (missingConsent) return load(noConsentCols);
    throw current;
  }
}

/** Same columns as getProfile, resolved by UserId (phone / pre-email onboarding). */
export async function getProfileByUserId(userId) {
  const withPhotos =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", recovered_health_issues, transformation_photos';
  const withKeyAndPhotos = `"ProfileImageKey", ${withPhotos}`;
  const fullCols =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", recovered_health_issues';
  const withMetricsNoHealth =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion", "Age", "BodyFat", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm"';
  const withConsentNoMetrics =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana, "ConsentAcceptedAt", "ConsentVersion"';
  const noConsentCols =
    '"UserId", "UserName", "Email", "Height", "DietType", "ProfileImage", "CoachId", "PhoneNumber", "Gender", "Bmr", profile_pic_snooze, "WeightGoalMode", "PhysicalActivityLevel", "CommunityId", timezone_iana';

  async function load(cols) {
    return findByUserId(userId, cols);
  }

  try {
    return await load(withKeyAndPhotos);
  } catch (errKey) {
    const msgKey = String(errKey?.message || errKey || '');
    if (!/column/i.test(msgKey)) throw errKey;
    if (!/ProfileImageKey|transformation_photos/i.test(msgKey)) throw errKey;
  }

  try {
    return await load(withPhotos);
  } catch (errPhotos) {
    const msgPhotos = String(errPhotos?.message || errPhotos || '');
    if (!/column/i.test(msgPhotos)) throw errPhotos;
    if (!/transformation_photos/i.test(msgPhotos)) throw errPhotos;
  }

  try {
    return await load(fullCols);
  } catch (err) {
    let current = err;
    const msg = String(current?.message || current || '');
    if (!/column/i.test(msg)) throw current;
    if (/recovered_health_issues/i.test(msg)) {
      try {
        return await load(withMetricsNoHealth);
      } catch (errHealth) {
        const msgH = String(errHealth?.message || errHealth || '');
        if (!/column/i.test(msgH)) throw errHealth;
        current = errHealth;
      }
    }
    const msg2 = String(current?.message || current || '');
    const missingMetrics = /Age|BodyFat|VisceralFat|BodyAge|ChestCm|WaistCm|HipCm/i.test(msg2);
    if (missingMetrics) {
      try {
        return await load(withConsentNoMetrics);
      } catch (err2) {
        const msg3 = String(err2?.message || err2 || '');
        if (!/column/i.test(msg3)) throw err2;
        return load(noConsentCols);
      }
    }
    const missingConsent = /ConsentAcceptedAt|ConsentVersion/i.test(msg2);
    if (missingConsent) return load(noConsentCols);
    throw current;
  }
}

/** Team Code / shared-team fields for profile Team Code card. */
export async function getTeamCodeFields(userId) {
  return findByUserId(userId, '"UserId", "TeamId", "CoachTeamId", "CoachId", "Role", "CommunityId"');
}

/**
 * Avatar route source — same fields My Profile uses for display:
 * ProfileImageKey / ProfileImage + centre transformation photo fallback.
 */
export async function getAvatarSource(userId) {
  const withKeyAndPhotos = '"UserId", "ProfileImageKey", "ProfileImage", transformation_photos';
  const withPhotos = '"UserId", "ProfileImage", transformation_photos';
  const withKey = '"UserId", "ProfileImageKey", "ProfileImage"';
  const basic = '"UserId", "ProfileImage"';

  try {
    return await findByUserId(userId, withKeyAndPhotos);
  } catch (errKeyPhotos) {
    if (!isMissingColumn(errKeyPhotos, 'ProfileImageKey')
      && !isMissingColumn(errKeyPhotos, 'transformation_photos')) {
      throw errKeyPhotos;
    }
  }

  try {
    const row = await findByUserId(userId, withPhotos);
    return row ? { ...row, ProfileImageKey: null } : null;
  } catch (errPhotos) {
    if (!isMissingColumn(errPhotos, 'transformation_photos')) throw errPhotos;
  }

  try {
    const row = await findByUserId(userId, withKey);
    return row ? { ...row, transformation_photos: null } : null;
  } catch (errKey) {
    if (!isMissingColumn(errKey, 'ProfileImageKey')) throw errKey;
  }

  const row = await findByUserId(userId, basic);
  return row ? { ...row, ProfileImageKey: null, transformation_photos: null } : null;
}

/**
 * Custom data-URI avatars that have not been copied to R2 yet.
 * @param {{ from: number, to: number }} range inclusive MySQL .range()
 */
export async function listPendingAvatarBackfill({ from = 0, to = 49 } = {}) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserId", "ProfileImage", "ProfileImageKey"')
    .is('ProfileImageKey', null)
    .like('ProfileImage', 'data:image%')
    .order('UserId', { ascending: true })
    .range(from, to);
  if (error) {
    if (isMissingColumn(error, 'ProfileImageKey')) {
      throw new Error('Run migration add_profile_image_key_to_team_table.sql before backfill');
    }
    throw error;
  }
  return data || [];
}

/**
 * Custom data-URI avatars already copied to R2 (recompress pass).
 * @param {{ from: number, to: number }} range inclusive MySQL .range()
 */
export async function listAvatarsForRecompress({ from = 0, to = 49 } = {}) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserId", "ProfileImage", "ProfileImageKey"')
    .not('ProfileImageKey', 'is', null)
    .like('ProfileImage', 'data:image%')
    .order('UserId', { ascending: true })
    .range(from, to);
  if (error) {
    if (isMissingColumn(error, 'ProfileImageKey')) {
      throw new Error('Run migration add_profile_image_key_to_team_table.sql before backfill');
    }
    throw error;
  }
  return data || [];
}

/**
 * Rows with transformation_photos JSONB (filter in script for pending R2 keys).
 * @param {{ from: number, to: number }} range inclusive MySQL .range()
 */
export async function listTransformationPhotosForBackfill({ from = 0, to = 49 } = {}) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserId", transformation_photos')
    .not('transformation_photos', 'is', null)
    .order('UserId', { ascending: true })
    .range(from, to);
  if (error) {
    if (isMissingColumn(error, 'transformation_photos')) {
      throw new Error('transformation_photos column missing — run its migration before backfill');
    }
    throw error;
  }
  return data || [];
}

/**
 * All persisted R2 keys (any ProfileImage type). Used to avoid deleting live avatars.
 * @param {{ from: number, to: number }} range inclusive MySQL .range()
 */
export async function listProfileImageKeysPage({ from = 0, to = 199 } = {}) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserId", "ProfileImageKey"')
    .not('ProfileImageKey', 'is', null)
    .order('UserId', { ascending: true })
    .range(from, to);
  if (error) {
    if (isMissingColumn(error, 'ProfileImageKey')) {
      throw new Error('Run migration add_profile_image_key_to_team_table.sql before backfill');
    }
    throw error;
  }
  return data || [];
}

function isMissingColumn(error, columnName) {
  const msg = String(error?.message || error || '');
  return /column/i.test(msg) && new RegExp(columnName, 'i').test(msg);
}

function isMissingIsDeletedColumn(error) {
  const msg = String(error?.message || error || '');
  return /IsDeleted/i.test(msg) && /column/i.test(msg) && /does not exist|not find|unknown/i.test(msg);
}

/**
 * Latest weight metrics for many users (one row each — most recent CreatedAt).
 * @param {Array<number|string>} userIds
 * @returns {Promise<Map<number, { weightKg: number|null, fatPercent: number|null, bmi: number|null, bmr: number|null }>>}
 */
export async function getLatestWeightMetricsByUserIds(userIds) {
  const out = new Map();
  const ids = [...new Set(
    (userIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0),
  )];
  if (ids.length === 0) return out;

  const db = getMysqlClient();
  const selectCols = 'UserId, Weight, BodyFat, Bmi, Bmr, CreatedAt';
  const chunkSize = 100;

  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const run = (withDeletedFilter) => {
      let q = db
        .from('weight_records_table')
        .select(selectCols)
        .in('UserId', chunk)
        .order('CreatedAt', { ascending: false });
      if (withDeletedFilter) {
        q = q.or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0');
      }
      return q;
    };

    let { data, error } = await run(true);
    if (error && isMissingIsDeletedColumn(error)) {
      ({ data, error } = await run(false));
    }
    if (error) {
      console.warn('[user.repo] getLatestWeightMetricsByUserIds failed:', error.message);
      continue;
    }

    const num = (v) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
    for (const row of data || []) {
      const uid = Number(row.UserId);
      if (!Number.isFinite(uid) || out.has(uid)) continue;
      out.set(uid, {
        weightKg: num(row.Weight),
        fatPercent: num(row.BodyFat),
        bmi: num(row.Bmi),
        bmr: num(row.Bmr),
      });
    }
  }

  return out;
}

export async function getLatestWeight(userId) {
  const uid = Number.parseInt(String(userId), 10);
  if (!Number.isFinite(uid) || uid < 1) return null;

  const db = getMysqlClient();
  const selectCols = 'ID, Weight, BodyFat, Bmi, Bmr, CreatedAt';

  let query = db
    .from('weight_records_table')
    .select(selectCols)
    .eq('UserId', uid)
    .or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0')
    .order('CreatedAt', { ascending: false })
    .limit(1);

  let { data, error } = await query;
  if (error && isMissingIsDeletedColumn(error)) {
    console.warn('[user.repo] getLatestWeight: IsDeleted missing — retrying without soft-delete filter');
    ({ data, error } = await db
      .from('weight_records_table')
      .select(selectCols)
      .eq('UserId', uid)
      .order('CreatedAt', { ascending: false })
      .limit(1));
  }
  if (error) {
    console.warn('[user.repo] getLatestWeight failed:', error.message);
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * First (oldest) weight record. Profile uses this only when the member has
 * no community join date. With a join date, Initial Weight comes from
 * {@link getWeightAtCommunityJoin}.
 * @param {number|string} userId
 * @returns {Promise<object|null>}
 */
export async function getInitialWeight(userId) {
  const uid = Number.parseInt(String(userId), 10);
  if (!Number.isFinite(uid) || uid < 1) return null;

  const db = getMysqlClient();
  const selectCols = 'ID, Weight, CreatedAt';

  let { data, error } = await db
    .from('weight_records_table')
    .select(selectCols)
    .eq('UserId', uid)
    .or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0')
    .order('CreatedAt', { ascending: true })
    .limit(1);

  if (error && isMissingIsDeletedColumn(error)) {
    console.warn('[user.repo] getInitialWeight: IsDeleted missing — retrying without soft-delete filter');
    ({ data, error } = await db
      .from('weight_records_table')
      .select(selectCols)
      .eq('UserId', uid)
      .order('CreatedAt', { ascending: true })
      .limit(1));
  }
  if (error) {
    console.warn('[user.repo] getInitialWeight failed:', error.message);
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

async function selectWeightsAroundJoin(userId, applyBounds) {
  const db = getMysqlClient();
  const selectCols = 'ID, Weight, CreatedAt';
  const run = (withDeletedFilter) => {
    let query = db
      .from('weight_records_table')
      .select(selectCols)
      .eq('UserId', userId);
    if (withDeletedFilter) {
      query = query.or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0');
    }
    return applyBounds(query);
  };

  let result = await run(true);
  if (result.error && isMissingIsDeletedColumn(result.error)) {
    console.warn('[user.repo] getWeightAtCommunityJoin: IsDeleted missing — retrying without soft-delete filter');
    result = await run(false);
  }
  if (result.error) {
    console.warn('[user.repo] getWeightAtCommunityJoin failed:', result.error.message);
    return [];
  }
  return Array.isArray(result.data) ? result.data : [];
}

function toJoinInitialWeight(picked) {
  if (!picked || !Number.isFinite(picked.weightKg)) return null;
  return { weightKg: picked.weightKg, date: picked.date };
}

/**
 * Weight that belongs to the member's community join date.
 * The returned date is the join date, including for members who already
 * logged weight on a different day.
 * @param {number|string} userId
 * @param {string} joinDateYmd `YYYY-MM-DD`
 * @returns {Promise<{ weightKg: number, date: string }|null>}
 */
export async function getWeightAtCommunityJoin(userId, joinDateYmd) {
  const uid = Number.parseInt(String(userId), 10);
  const joinDate = String(joinDateYmd || '').trim();
  if (!Number.isFinite(uid) || uid < 1 || !/^\d{4}-\d{2}-\d{2}$/.test(joinDate)) return null;

  const onDayRows = await selectWeightsAroundJoin(uid, (query) => (
    applyDayFilterWidened(query, 'CreatedAt', joinDate, IANA_IST)
      .order('CreatedAt', { ascending: true })
      .limit(100)
  ));
  const onDay = resolveInitialWeightAtCommunityJoin(joinDate, onDayRows);
  if (onDay?.matchedOn === 'day') return toJoinInitialWeight(onDay);

  const beforeUpper = shiftDateYmd(joinDate, 1, IANA_IST);
  const beforeRows = await selectWeightsAroundJoin(uid, (query) => (
    applyBeforeDayFilter(query, 'CreatedAt', beforeUpper, IANA_IST)
      .order('CreatedAt', { ascending: false })
      .limit(100)
  ));
  const before = resolveInitialWeightAtCommunityJoin(joinDate, beforeRows);
  if (before?.matchedOn === 'day' || before?.matchedOn === 'before') {
    return toJoinInitialWeight(before);
  }

  const afterRows = await selectWeightsAroundJoin(uid, (query) => (
    applySinceDayStartFilter(query, 'CreatedAt', joinDate, IANA_IST)
      .order('CreatedAt', { ascending: true })
      .limit(100)
  ));
  const after = resolveInitialWeightAtCommunityJoin(joinDate, afterRows);
  if (after?.matchedOn === 'day' || after?.matchedOn === 'after') {
    return toJoinInitialWeight(after);
  }
  return null;
}

/**
 * Latest non-null BodyFat % from any weight record (most recent first).
 * @param {number|string} userId
 * @returns {Promise<number|null>}
 */
export async function getLatestWeightBodyFat(userId) {
  const uid = Number.parseInt(String(userId), 10);
  if (!Number.isFinite(uid) || uid < 1) return null;

  const db = getMysqlClient();
  const run = (withDeletedFilter) => {
    let q = db
      .from('weight_records_table')
      .select('BodyFat')
      .eq('UserId', uid)
      .not('BodyFat', 'is', null);
    if (withDeletedFilter) {
      q = q.or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0');
    }
    return q.order('CreatedAt', { ascending: false }).limit(1).maybeSingle();
  };

  let { data, error } = await run(true);
  if (error && isMissingIsDeletedColumn(error)) {
    ({ data, error } = await run(false));
  }
  if (error || data?.BodyFat == null) return null;
  const bf = parseFloat(data.BodyFat);
  return Number.isFinite(bf) ? bf : null;
}

/**
 * Persist body fat % onto the user's latest weight record.
 * @param {number|string} userId
 * @param {number} bodyFat
 * @param {number|null} [bmr]
 * @returns {Promise<{ ID: number, Weight: *, BodyFat: *, Bmr: * }|null>}
 */
export async function updateLatestWeightBodyFat(userId, bodyFat, bmr = null) {
  const uid = Number.parseInt(String(userId), 10);
  if (!Number.isFinite(uid) || uid < 1) return null;

  const latest = await getLatestWeight(uid);
  if (!latest?.ID) return null;

  const updates = { BodyFat: bodyFat, UpdatedAt: legacyIstWallNow() };
  if (bmr != null) updates.Bmr = bmr;

  const db = getMysqlClient();
  const runUpdate = (withDeletedFilter) => {
    let q = db
      .from('weight_records_table')
      .update(updates)
      .eq('ID', latest.ID)
      .eq('UserId', uid);
    if (withDeletedFilter) {
      q = q.or('IsDeleted.is.null,IsDeleted.eq.false,IsDeleted.eq.0');
    }
    return q.select('ID, Weight, BodyFat, Bmr').maybeSingle();
  };

  let { data, error } = await runUpdate(true);
  if (error && isMissingIsDeletedColumn(error)) {
    ({ data, error } = await runUpdate(false));
  }
  if (error) throw error;
  // Some MySQL bridges return no row from UPDATE … RETURNING; verify via re-read.
  if (!data?.ID) {
    const refreshed = await getLatestWeight(uid);
    if (
      refreshed?.ID === latest.ID
      && refreshed.BodyFat != null
      && Number(refreshed.BodyFat) === Number(bodyFat)
    ) {
      return refreshed;
    }
    return null;
  }
  return data;
}

export async function updateUserByEmail(email, updateData) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .update(updateData)
    .eq('Email', email)
    .select('UserId');
  if (error) throw error;
  return data || [];
}

function isMissingCoachSelfieColumn(error) {
  return /CoachSelfieVideoPath|Unknown column|1054|column|Update payload is empty/i
    .test(String(error?.message || error || ''));
}

/**
 * Storage path for the 30s selfie-with-coach clip. Null when unset or the
 * column has not been migrated yet.
 * Raw SQL — table-client drops unknown fields when Prisma generate is stale
 * ("Update payload is empty"), even though the MySQL column already exists.
 * @param {string|number} userId
 * @returns {Promise<string|null>}
 */
export async function getCoachSelfieVideoPath(userId) {
  try {
    const prisma = getPrisma();
    const rows = await prisma.$queryRawUnsafe(
      'SELECT CoachSelfieVideoPath FROM team_table WHERE UserId = ? LIMIT 1',
      Number(userId),
    );
    const path = rows?.[0]?.CoachSelfieVideoPath;
    return typeof path === 'string' && path.trim() ? path.trim() : null;
  } catch (err) {
    if (isMissingCoachSelfieColumn(err)) return null;
    throw err;
  }
}

/**
 * @param {string|number} userId
 * @param {string|null} path
 */
export async function setCoachSelfieVideoPath(userId, path) {
  try {
    const prisma = getPrisma();
    const value = typeof path === 'string' && path.trim() ? path.trim() : null;
    await prisma.$executeRawUnsafe(
      'UPDATE team_table SET CoachSelfieVideoPath = ? WHERE UserId = ?',
      value,
      Number(userId),
    );
  } catch (err) {
    if (isMissingCoachSelfieColumn(err)) {
      const missing = new Error(
        'Profile video storage is not ready. Run backend/migrations/add_coach_selfie_video_path.sql',
      );
      missing.status = 503;
      throw missing;
    }
    throw err;
  }
}

export async function updateUserById(userId, updateData) {
  const db = getMysqlClient();
  const { error } = await db
    .from(TEAM)
    .update(updateData)
    .eq('UserId', userId);
  if (error) throw error;
}

/**
 * Soft-load EntryUser + BcmProfileReviewedAt (column may be missing pre-migration).
 * @returns {Promise<{ EntryUser?: string|null, BcmProfileReviewedAt?: string|null }|null>}
 */
export async function getBcmReviewFields(userId) {
  try {
    return await findByUserId(userId, '"EntryUser", "BcmProfileReviewedAt"');
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/BcmProfileReviewedAt/i.test(msg)) {
      try {
        return await findByUserId(userId, '"EntryUser"');
      } catch (err2) {
        const msg2 = String(err2?.message || err2 || '');
        if (/EntryUser|column/i.test(msg2)) return null;
        throw err2;
      }
    }
    if (/EntryUser|column/i.test(msg)) return null;
    throw err;
  }
}

/**
 * Set BcmProfileReviewedAt once (idempotent). No-ops if column missing.
 * @returns {Promise<boolean>} true when recorded (or already set)
 */
export async function markBcmProfileReviewedIfNeeded(userId, reviewedAt) {
  try {
    const row = await findByUserId(userId, '"BcmProfileReviewedAt"');
    if (row?.BcmProfileReviewedAt) return true;
    await updateUserById(userId, { BcmProfileReviewedAt: reviewedAt });
    return true;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/BcmProfileReviewedAt|column/i.test(msg)) return false;
    throw err;
  }
}

/**
 * Soft-load WorkingPhysicalCentreId (column may be missing pre-migration).
 * Uses raw SQL so it works even before `prisma generate` picks up the column.
 * @returns {Promise<number|null>}
 */
export async function getWorkingPhysicalCentrePreference(userId) {
  try {
    const prisma = getPrisma();
    const rows = await prisma.$queryRawUnsafe(
      'SELECT WorkingPhysicalCentreId FROM team_table WHERE UserId = ? LIMIT 1',
      Number(userId),
    );
    const id = Number(rows?.[0]?.WorkingPhysicalCentreId);
    return Number.isFinite(id) && id > 0 ? id : null;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/WorkingPhysicalCentreId|Unknown column|1054|column/i.test(msg)) return null;
    throw err;
  }
}

/**
 * Save / clear Working Physical Centre preference. Soft no-op if column missing.
 * Raw SQL — avoids table-client "Update payload is empty" when Prisma catalog
 * has not been regenerated yet after the migration.
 * @param {number|string} userId
 * @param {number|null} centreId — null clears preference
 * @returns {Promise<boolean>} true when write succeeded
 */
export async function setWorkingPhysicalCentrePreference(userId, centreId) {
  try {
    const next = centreId == null ? null : Number(centreId);
    const value = (Number.isFinite(next) && next > 0) ? next : null;
    const prisma = getPrisma();
    await prisma.$executeRawUnsafe(
      'UPDATE team_table SET WorkingPhysicalCentreId = ? WHERE UserId = ?',
      value,
      Number(userId),
    );
    return true;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/WorkingPhysicalCentreId|Unknown column|1054|column|Update payload is empty/i.test(msg)) {
      return false;
    }
    throw err;
  }
}

/**
 * Soft-load event registration prefs (Translation / Your City / Level).
 * @returns {Promise<{ eventTranslation: string|null, eventYourCity: string|null, eventLevel: string|null }>}
 */
export async function getEventProfilePreferences(userId) {
  const empty = { eventTranslation: null, eventYourCity: null, eventLevel: null };
  try {
    const prisma = getPrisma();
    const rows = await prisma.$queryRawUnsafe(
      `SELECT EventTranslation, EventYourCity, EventLevel
       FROM team_table WHERE UserId = ? LIMIT 1`,
      Number(userId),
    );
    const row = rows?.[0];
    if (!row) return empty;
    const cell = (name) => {
      if (row[name] != null && String(row[name]).trim() !== '') return String(row[name]).trim();
      const key = Object.keys(row).find((item) => item.toLowerCase() === name.toLowerCase());
      if (!key || row[key] == null || String(row[key]).trim() === '') return null;
      return String(row[key]).trim();
    };
    return {
      eventTranslation: cell('EventTranslation'),
      eventYourCity: cell('EventYourCity'),
      eventLevel: cell('EventLevel'),
    };
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/EventTranslation|EventYourCity|EventLevel|Unknown column|1054|column/i.test(msg)) {
      return empty;
    }
    throw err;
  }
}

/**
 * Save event registration prefs. Soft no-op if columns missing.
 * Only updates keys that are explicitly provided (undefined = leave unchanged).
 * @returns {Promise<boolean>}
 */
export async function setEventProfilePreferences(userId, prefs = {}) {
  const sets = [];
  const values = [];
  if (prefs.eventTranslation !== undefined) {
    sets.push('EventTranslation = ?');
    values.push(prefs.eventTranslation);
  }
  if (prefs.eventYourCity !== undefined) {
    sets.push('EventYourCity = ?');
    values.push(prefs.eventYourCity);
  }
  if (prefs.eventLevel !== undefined) {
    sets.push('EventLevel = ?');
    values.push(prefs.eventLevel);
  }
  if (sets.length === 0) return true;
  try {
    const prisma = getPrisma();
    await prisma.$executeRawUnsafe(
      `UPDATE team_table SET ${sets.join(', ')} WHERE UserId = ?`,
      ...values,
      Number(userId),
    );
    return true;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/EventTranslation|EventYourCity|EventLevel|Unknown column|1054|column|Update payload is empty/i.test(msg)) {
      return false;
    }
    throw err;
  }
}

const INTRO_COLUMNS = 'ProfessionalTitle, InstagramUrl, YoutubeUrl, LinkedinUrl, HerbalifeJoinedOn, AboutMe, Qualification, Languages';

/**
 * Soft-load coach-approved Initial Weight override (column may be missing pre-migration).
 * @param {number} userId
 * @returns {Promise<number|null>}
 */
export async function getInitialWeightOverrideKg(userId) {
  try {
    const row = await findByUserId(userId, '"InitialWeightKg"');
    const raw = row?.InitialWeightKg;
    if (raw == null || raw === '') return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/InitialWeightKg|Unknown column|1054|column/i.test(msg)) return null;
    throw err;
  }
}

/**
 * Soft-load DateOfBirth (column may be missing pre-migration).
 * @param {number} userId
 * @returns {Promise<string|null>} yyyy-MM-dd or null
 */
export async function getDateOfBirth(userId) {
  try {
    const row = await findByUserId(userId, '"DateOfBirth"');
    const raw = row?.DateOfBirth;
    if (raw == null || raw === '') return null;
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      const ist = new Date(raw.getTime() + (5 * 60 + 30) * 60 * 1000);
      const yyyy = ist.getUTCFullYear();
      const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
      const dd = String(ist.getUTCDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd}`;
    }
    const text = String(raw).trim();
    const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/DateOfBirth|Unknown column|1054|column/i.test(msg)) return null;
    throw err;
  }
}

function parseLanguageCodes(value) {
  if (Array.isArray(value)) return value.map((item) => String(item));
  if (value == null || value === '') return [];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export async function getProfileIntro(userId) {
  const empty = {
    professionalTitle: '',
    instagram: '',
    youtube: '',
    linkedin: '',
    herbalifeJoinedOn: '',
    aboutMe: '',
    qualification: '',
    languages: [],
  };
  try {
    const prisma = getPrisma();
    const rows = await prisma.$queryRawUnsafe(
      `SELECT ${INTRO_COLUMNS} FROM team_table WHERE UserId = ? LIMIT 1`,
      Number(userId),
    );
    const row = rows?.[0];
    if (!row) return empty;
    return {
      professionalTitle: row.ProfessionalTitle ? String(row.ProfessionalTitle) : '',
      instagram: row.InstagramUrl ? String(row.InstagramUrl) : '',
      youtube: row.YoutubeUrl ? String(row.YoutubeUrl) : '',
      linkedin: row.LinkedinUrl ? String(row.LinkedinUrl) : '',
      herbalifeJoinedOn: sqlDateToHerbalife(row.HerbalifeJoinedOn),
      aboutMe: row.AboutMe ? String(row.AboutMe) : '',
      qualification: row.Qualification ? String(row.Qualification) : '',
      languages: parseLanguageCodes(row.Languages),
    };
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/ProfessionalTitle|InstagramUrl|Unknown column|1054|column/i.test(msg)) return empty;
    throw err;
  }
}

export async function setProfileIntro(userId, intro = {}) {
  const sets = [];
  const values = [];
  const assign = (column, value) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };
  if (intro.professionalTitle !== undefined) assign('ProfessionalTitle', intro.professionalTitle || null);
  if (intro.instagram !== undefined) assign('InstagramUrl', intro.instagram || null);
  if (intro.youtube !== undefined) assign('YoutubeUrl', intro.youtube || null);
  if (intro.linkedin !== undefined) assign('LinkedinUrl', intro.linkedin || null);
  if (intro.herbalifeJoinedOn !== undefined) {
    assign('HerbalifeJoinedOn', herbalifeDateToSql(intro.herbalifeJoinedOn));
  }
  if (intro.aboutMe !== undefined) assign('AboutMe', intro.aboutMe || null);
  if (intro.qualification !== undefined) assign('Qualification', intro.qualification || null);
  if (intro.languages !== undefined) assign('Languages', JSON.stringify(intro.languages || []));
  if (sets.length === 0) return true;
  try {
    const prisma = getPrisma();
    await prisma.$executeRawUnsafe(
      `UPDATE team_table SET ${sets.join(', ')} WHERE UserId = ?`,
      ...values,
      Number(userId),
    );
    return true;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/ProfessionalTitle|InstagramUrl|Unknown column|1054|column/i.test(msg)) return false;
    throw err;
  }
}

/**
 * After email-adopt: move BCM cards + copy empty profile metrics from the
 * phone stub onto the recovered email account so Complete Profile prefills.
 *
 * @param {number} fromUserId - deactivated BCM / phone stub
 * @param {number} toUserId - adopted email account
 * @returns {Promise<{ cardsMoved: number, metricsCopied: string[] }>}
 */
export async function migrateBcmLeadToAdoptedUser(fromUserId, toUserId) {
  const fromId = parseInt(fromUserId, 10);
  const toId = parseInt(toUserId, 10);
  if (!Number.isFinite(fromId) || fromId < 1 || !Number.isFinite(toId) || toId < 1) {
    return { cardsMoved: 0, metricsCopied: [] };
  }
  if (fromId === toId) return { cardsMoved: 0, metricsCopied: [] };

  const db = getMysqlClient();
  const metricCols =
    '"UserId", "Height", "Bmr", "Gender", "Age", "VisceralFat", "BodyAge", "ChestCm", "WaistCm", "HipCm", "DietType", "PhysicalActivityLevel", recovered_health_issues, transformation_photos';

  let fromRow = null;
  let toRow = null;
  try {
    const [{ data: fromData }, { data: toData }] = await Promise.all([
      db.from(TEAM).select(metricCols).eq('UserId', fromId).maybeSingle(),
      db.from(TEAM).select(metricCols).eq('UserId', toId).maybeSingle(),
    ]);
    fromRow = fromData;
    toRow = toData;
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (!/column|recovered_health|transformation_photos/i.test(msg)) throw err;
    const basic = '"UserId", "Height", "Bmr", "Gender", "Age", "DietType", "PhysicalActivityLevel"';
    const [{ data: fromData }, { data: toData }] = await Promise.all([
      db.from(TEAM).select(basic).eq('UserId', fromId).maybeSingle(),
      db.from(TEAM).select(basic).eq('UserId', toId).maybeSingle(),
    ]);
    fromRow = fromData;
    toRow = toData;
  }

  const { buildAdoptProfileMetricsPatch } = await import('./domain/onboardingEmail.rules.js');
  const metricsPatch = buildAdoptProfileMetricsPatch(fromRow, toRow);
  if (Object.keys(metricsPatch).length > 0) {
    await updateUserById(toId, metricsPatch);
  }

  let cardsMoved = 0;
  const { data: moved, error: cardErr } = await db
    .from('body_parameters_cards')
    .update({ user_id: toId })
    .eq('user_id', fromId)
    .eq('is_deleted', false)
    .select('id');
  if (cardErr) {
    logger.warn('[migrateBcmLead] card reassign failed', { message: cardErr.message });
  } else {
    cardsMoved = Array.isArray(moved) ? moved.length : 0;
  }

  // If adopted account has no weight row, copy the stub's latest weight.
  const { data: toWeights } = await db
    .from('weight_records_table')
    .select('"ID"')
    .eq('UserId', toId)
    .or('"IsDeleted".is.null,"IsDeleted".eq.0,"IsDeleted".eq.false')
    .limit(1);
  if (!toWeights?.length) {
    const { data: fromWeights } = await db
      .from('weight_records_table')
      .select('"Weight", "Bmi", "BodyFat", "Bmr", "CreatedAt", "UpdatedAt"')
      .eq('UserId', fromId)
      .or('"IsDeleted".is.null,"IsDeleted".eq.0,"IsDeleted".eq.false')
      .order('"CreatedAt"', { ascending: false })
      .limit(1);
    const w = fromWeights?.[0];
    if (w?.Weight != null) {
      await db.from('weight_records_table').insert({
        UserId: toId,
        Weight: w.Weight,
        Bmi: w.Bmi ?? null,
        BodyFat: w.BodyFat ?? null,
        Bmr: w.Bmr ?? null,
        CreatedAt: w.CreatedAt,
        UpdatedAt: w.UpdatedAt,
      });
    }
  }

  return { cardsMoved, metricsCopied: Object.keys(metricsPatch) };
}


export async function verifyProfile(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('UserId, Height, DietType, PhoneNumber, "Gender", "CommunityId", timezone_iana')
    .eq('UserId', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function insertUser(payload) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .insert(payload)
    .select()
    .single();
  return { data, error };
}

export async function setUserStatus(userId, status) {
  const db = getMysqlClient();
  const { error } = await db
    .from(TEAM)
    .update({ Status: status })
    .eq('"UserId"', userId);
  if (error) console.warn('[user.repo] setUserStatus failed:', error.message);
}

export async function getStatusFields(email) {
  return findByEmail(email, '"UserId", "TeamId", "CoachId", "Role", "SetupSkipped", "Status"');
}

export async function getStatusFieldsByUserId(userId) {
  return findByUserId(userId, '"UserId", "TeamId", "CoachId", "Role", "SetupSkipped", "Status"');
}

export async function getPendingApproval(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(APPROVALS)
    .select('"Id", "UplineCoachId", "Status", "OtpExpiresAt", "RequestedAt", "ProcessedAt"')
    .eq('"RequesterId"', userId)
    .eq('"Status"', 'pending')
    .order('"RequestedAt"', { ascending: false })
    .limit(1);
  if (error) {
    console.warn('[user.repo] getPendingApproval failed:', error.message);
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * Most recent coach-link approval row for this member (any status).
 * Used so the waiting screen can show Rejected after email Reject.
 */
export async function getLatestApprovalDecision(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(APPROVALS)
    .select('"Id", "UplineCoachId", "Status", "OtpExpiresAt", "RequestedAt", "ProcessedAt"')
    .eq('"RequesterId"', userId)
    .order('"RequestedAt"', { ascending: false })
    .limit(1);
  if (error) {
    console.warn('[user.repo] getLatestApprovalDecision failed:', error.message);
    return null;
  }
  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

export async function deleteApproval(id) {
  const db = getMysqlClient();
  await db.from(APPROVALS).delete().eq('"Id"', id);
}

/**
 * Fetch only the public-facing fields needed by the share landing page.
 * Returns null when the user is not found or on error (non-fatal).
 */
export async function findPublicProfileById(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('"UserName", "ProfileImage"')
    .eq('"UserId"', userId)
    .maybeSingle();
  if (error) return null;
  return data || null;
}

export async function getSnoozeRow(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from(TEAM)
    .select('profile_pic_snooze')
    .eq('UserId', userId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function setSnooze(userId, newSnooze) {
  const db = getMysqlClient();
  const { error } = await db
    .from(TEAM)
    .update({ profile_pic_snooze: newSnooze })
    .eq('UserId', userId);
  if (error) throw error;
}

/**
 * Cascade-delete all user data. Returns the parallel deletion results so the
 * caller can log them.
 */
export async function purgeUserData(userId, normalizedEmail) {
  const db = getMysqlClient();
  const tasks = [
    db.from('food_nutrition_data_table').delete().eq('"UserID"', userId.toString()),
    db.from('weight_records_table').delete().eq('UserId', userId),
    db.from('education_logs_table').delete().eq('UserId', userId),
    db.from('daily_step_activity').delete().eq('UserId', userId),
    db.from('wellness_university_enrollments_table').delete().eq('UserId', userId),
    db.from('wellness_counselling_assessments').delete().eq('UserId', userId),
    // Null-out ownership before team_table row is removed — prevents the FK
    // constraint violation on nutrition_centers_table.owner_user_id.
    db.from('nutrition_centers_table').update({ owner_user_id: null }).eq('owner_user_id', userId),
  ];
  if (normalizedEmail) {
    tasks.push(
      db.from('otp_tokens_table').delete().ilike('recipient', normalizedEmail),
    );
  }
  const results = await Promise.allSettled(tasks);
  return results;
}

export async function deleteTeamRow(userId) {
  const db = getMysqlClient();
  const { error } = await db
    .from(TEAM)
    .delete()
    .eq('UserId', userId);
  if (error) throw error;
}

/**
 * Sync Profile fields onto the user's latest Body Parameters Card.
 * Only the latest card is patched; historical cards are never touched.
 *
 * @param {number} userId
 * @param {{ name?: string|null, height?: number|null, bmr?: number|null, gender?: string|null, weightKg?: number|null, fatPercent?: number|null, bmi?: number|null }} fields
 * @returns {Promise<{ synced: boolean, fields: string[] }>}
 */
export async function syncProfileToLatestBodyParamsCard(userId, fields = {}) {
  const uid = parseInt(userId, 10);
  if (!Number.isFinite(uid) || uid < 1) {
    return { synced: false, fields: [] };
  }

  const hasAny = Object.keys(fields).some((k) => fields[k] !== undefined);
  if (!hasAny) return { synced: false, fields: [] };

  const card = await findLatestCardForProfileSync(uid);
  if (!card) return { synced: false, fields: [] };

  const patch = buildCardPatchFromProfile(card, fields);
  if (Object.keys(patch).length === 0) {
    return { synced: false, fields: [] };
  }

  const db = getMysqlClient();
  const { error: updateErr } = await db
    .from('body_parameters_cards')
    .update(patch)
    .eq('id', card.id)
    .eq('is_deleted', false);
  if (updateErr) {
    return { synced: false, fields: [], error: updateErr.message };
  }

  return { synced: true, fields: Object.keys(patch), cardId: card.id };
}

/** Fetch raw food correction / nutrition data needed by user context. */
export async function getUserContextData(userId) {
  const db = getMysqlClient();
  return Promise.all([
    db
      .from('food_corrections_table')
      .select('"AiDetected", "UserCorrected", "TimesCorrected"')
      .eq('"UserId"', userId)
      .order('"TimesCorrected"', { ascending: false })
      .order('"LastCorrected"', { ascending: false })
      .limit(10),
    db
      .from('food_corrections_table')
      .select('"AiDetected", "UserCorrected", "UserId", "TimesCorrected", "LastCorrected"')
      .order('"LastCorrected"', { ascending: false }),
    db
      .from(TEAM)
      .select('"DietType"')
      .eq('"UserId"', userId)
      .maybeSingle(),
    db
      .from('food_nutrition_data_table')
      .select('"AnalysisData", "CreatedAt"')
      .eq('"UserId"', userId)
      .or('"IsDeleted".is.null,"IsDeleted".eq.0')
      .order('"CreatedAt"', { ascending: false })
      .limit(3),
  ]);
}
