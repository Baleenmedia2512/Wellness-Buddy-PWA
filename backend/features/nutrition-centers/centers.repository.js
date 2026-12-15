import { getMysqlClient } from '../../utils/mysqlClient.js';
import { applyDateRangeFilter } from '../../shared/lib/datetime/applyDayFilter.js';
import { IANA_IST } from '../../shared/lib/datetime/index.js';

export async function findByName(name) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .select('id, center_name')
    .ilike('center_name', name)
    .eq('is_deleted', false)
    .maybeSingle();
  return { data, error };
}

export async function findUserById(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"UserId"')
    .eq('"UserId"', userId)
    .single();
  return { data, error };
}

export async function findUserForCentreApproval(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"UserId", "UserName", "Email", "PhoneNumber", "CoachId"')
    .eq('"UserId"', userId)
    .maybeSingle();
  return { data, error };
}

export async function clearVerifiedCentreApproval(recipient, contactType) {
  const db = getMysqlClient();
  const { error } = await db
    .from('otp_tokens_table')
    .update({ Verified: false })
    .eq('"Recipient"', recipient)
    .eq('"ContactType"', contactType)
    .eq('"Verified"', true);
  if (error) throw error;
}

export async function findUserRole(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"Role"')
    .eq('"UserId"', userId)
    .single();
  return { data, error };
}

export async function insertCenter(payload) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .insert(payload)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function findCenterOwner(centerId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .select('owner_user_id')
    .eq('id', centerId)
    .eq('is_deleted', false)
    .single();
  return { data, error };
}

export async function findCenterById(centerId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .select('id, center_name, center_code, latitude, longitude, education_hour, owner_user_id, owner_phone, opening_hours_json, facilities_json, features_json, seating_count, area, city')
    .eq('id', centerId)
    .eq('is_deleted', false)
    .single();
  return { data, error };
}

export async function findByCode(code) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .select('id, center_code')
    .eq('center_code', code)
    .maybeSingle();
  return { data, error };
}

export async function updateCenter(centerId, payload) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .update(payload)
    .eq('id', centerId)
    .eq('is_deleted', false)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function softDeleteCenter(centerId) {
  const db = getMysqlClient();
  const { error } = await db
    .from('nutrition_centers_table')
    .update({ status: 'inactive', is_deleted: true, center_code: null })
    .eq('id', centerId);
  if (error) throw error;
}

export async function findCoachTeamForUser(userIdNum) {
  const db = getMysqlClient();
  const { data } = await db
    .from('coach_teams_table')
    .select('CoachId, CoCoachId')
    .or(`CoachId.eq.${userIdNum},CoCoachId.eq.${userIdNum}`)
    .eq('Status', 'active')
    .maybeSingle();
  return data;
}

export async function findDirectMembers(userIdNum) {
  const db = getMysqlClient();
  const { data } = await db
    .from('team_table')
    .select('UserId')
    .eq('CoachId', userIdNum)
    .eq('Status', 'Active');
  return data || [];
}

export async function findCoCoachTeams(userIdNum) {
  const db = getMysqlClient();
  const { data } = await db
    .from('coach_teams_table')
    .select('CoachId')
    .eq('CoCoachId', userIdNum)
    .eq('Status', 'active');
  return data || [];
}

export async function findMembersByCoachIds(coachIds) {
  const db = getMysqlClient();
  const { data } = await db
    .from('team_table')
    .select('UserId')
    .in('CoachId', coachIds)
    .eq('Status', 'Active');
  return data || [];
}

export async function listCenters({ teamUserIds, scope }) {
  const db = getMysqlClient();
  let q = db
    .from('nutrition_centers_table')
    .select(`
      id, center_name, center_code, latitude, longitude, education_hour,
      owner_user_id, owner_phone, registered_at, status,
      opening_hours_json, facilities_json, features_json, seating_count, area, city
    `)
    .eq('status', 'active')
    .eq('is_deleted', false);
  if (scope === 'team') {
    q = q.in('owner_user_id', teamUserIds);
  }
  const { data, error } = await q.order('registered_at', { ascending: false });
  if (error) throw new Error(error.message);
  return data || [];
}

export async function replaceCenterPhotos(centerId, rows) {
  const db = getMysqlClient();
  const deleted = await db
    .from('nutrition_center_photos_table')
    .delete()
    .eq('center_id', centerId);
  if (deleted.error) throw new Error(deleted.error.message);
  if (!rows.length) return;
  const inserted = await db.from('nutrition_center_photos_table').insert(rows);
  if (inserted.error) throw new Error(inserted.error.message);
}

export async function listCenterPhotos(centerId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_center_photos_table')
    .select('category, image_key, sort_order')
    .eq('center_id', centerId)
    .order('sort_order', { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

/**
 * Lightweight photo-slot presence for completeness checks (no image keys).
 * @param {number[]} centerIds
 * @returns {Promise<Map<number, Set<string>>>}
 */
export async function listPhotoCategoriesForCenters(centerIds) {
  const ids = [...new Set((centerIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  /** @type {Map<number, Set<string>>} */
  const byCenter = new Map();
  for (const id of ids) byCenter.set(id, new Set());
  if (ids.length === 0) return byCenter;

  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_center_photos_table')
    .select('center_id, category')
    .in('center_id', ids);
  if (error) throw new Error(error.message);
  for (const row of data || []) {
    const centerId = Number(row.center_id);
    const category = String(row.category || '').trim();
    if (!byCenter.has(centerId) || !category) continue;
    byCenter.get(centerId).add(category);
  }
  return byCenter;
}

export async function deleteCenterPhotos(centerId) {
  const db = getMysqlClient();
  const { error } = await db
    .from('nutrition_center_photos_table')
    .delete()
    .eq('center_id', centerId);
  if (error) throw new Error(error.message);
}

export async function getOwnerNames(ownerIds) {
  if (ownerIds.length === 0) return [];
  const db = getMysqlClient();
  const { data } = await db
    .from('team_table')
    .select('UserId, UserName')
    .in('UserId', ownerIds);
  return data || [];
}

export async function attendanceForCenter(centerId, startDate, endDate, timezoneIana = IANA_IST) {
  const byCenter = await attendanceForCenters([centerId], startDate, endDate, timezoneIana);
  return byCenter.get(centerId) || [];
}

/**
 * Batch attendance for many centres — 3 queries total instead of 3×N.
 * @returns {Promise<Map<number, Array<{ UserId: number }>>>}
 */
export async function attendanceForCenters(centerIds, startDate, endDate, timezoneIana = IANA_IST) {
  const result = new Map();
  const ids = [...new Set((centerIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  ids.forEach((id) => result.set(id, []));
  if (ids.length === 0) return result;

  const db = getMysqlClient();

  let eduQuery = db
    .from('education_logs_table')
    .select('"UserId", nutrition_center_id')
    .in('nutrition_center_id', ids)
    .eq('"IsDeleted"', false);
  eduQuery = applyDateRangeFilter(eduQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  let weightQuery = db
    .from('weight_records_table')
    .select('"UserId", "NutritionCenterId"')
    .in('"NutritionCenterId"', ids)
    .eq('"IsDeleted"', false);
  weightQuery = applyDateRangeFilter(weightQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  let foodQuery = db
    .from('food_nutrition_data_table')
    .select('"UserID", "NutritionCenterId"')
    .in('"NutritionCenterId"', ids)
    .eq('"IsDeleted"', 0);
  foodQuery = applyDateRangeFilter(foodQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  const [eduRes, weightRes, foodRes] = await Promise.all([eduQuery, weightQuery, foodQuery]);

  if (eduRes.error) throw new Error(`Education logs query failed: ${eduRes.error.message}`);
  if (weightRes.error) throw new Error(`Weight logs query failed: ${weightRes.error.message}`);
  if (foodRes.error) throw new Error(`Food logs query failed: ${foodRes.error.message}`);

  const push = (centerId, userId) => {
    const key = Number(centerId);
    if (!result.has(key)) result.set(key, []);
    result.get(key).push({ UserId: userId });
  };

  (eduRes.data || []).forEach((row) => push(row.nutrition_center_id, row.UserId));
  (weightRes.data || []).forEach((row) => push(row.NutritionCenterId, row.UserId));
  (foodRes.data || []).forEach((row) => push(row.NutritionCenterId, row.UserID));

  return result;
}

export async function getAttendeeList(centerId, startDate, endDate, timezoneIana = IANA_IST) {
  const db = getMysqlClient();
  
  let eduQuery = db
    .from('education_logs_table')
    .select('"UserId", "CreatedAt"')
    .eq('nutrition_center_id', centerId)
    .eq('"IsDeleted"', false);
  eduQuery = applyDateRangeFilter(eduQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  let weightQuery = db
    .from('weight_records_table')
    .select('"UserId", "CreatedAt"')
    .eq('"NutritionCenterId"', centerId)
    .eq('"IsDeleted"', false);
  weightQuery = applyDateRangeFilter(weightQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  let foodQuery = db
    .from('food_nutrition_data_table')
    .select('"UserID", "CreatedAt"')
    .eq('"NutritionCenterId"', centerId)
    .eq('"IsDeleted"', 0);
  foodQuery = applyDateRangeFilter(foodQuery, '"CreatedAt"', startDate, endDate, timezoneIana);

  const [eduRes, weightRes, foodRes] = await Promise.all([
    eduQuery,
    weightQuery,
    foodQuery,
  ]);
  
  // Check for errors
  if (eduRes.error) throw new Error(eduRes.error.message);
  if (weightRes.error) throw new Error(weightRes.error.message);
  if (foodRes.error) throw new Error(foodRes.error.message);
  
  // Merge all logs with log type annotation
  const allLogs = [
    ...(eduRes.data || []).map(row => ({ UserId: row.UserId, CreatedAt: row.CreatedAt, logType: 'education' })),
    ...(weightRes.data || []).map(row => ({ UserId: row.UserId, CreatedAt: row.CreatedAt, logType: 'weight' })),
    ...(foodRes.data || []).map(row => ({ UserId: row.UserID, CreatedAt: row.CreatedAt, logType: 'food' })),
  ];
  
  if (allLogs.length === 0) return [];

  // Collect unique user IDs to fetch names
  const uniqueUserIds = [...new Set(allLogs.map((l) => l.UserId))];

  const { data: users } = await db
    .from('team_table')
    .select('"UserId", "UserName"')
    .in('"UserId"', uniqueUserIds);

  const nameMap = {};
  (users || []).forEach((u) => { nameMap[u.UserId] = u.UserName; });

  // Return array of log entries (NOT de-duplicated by user) with enriched data
  return allLogs.map((log) => ({
    userId: log.UserId,
    userName: nameMap[log.UserId] || 'Unknown Member',
    logType: log.logType,
    timestamp: log.CreatedAt,
  }));
}

export async function findCoachId(userId) {
  const db = getMysqlClient();
  const { data, error } = await db
    .from('team_table')
    .select('"CoachId"')
    .eq('"UserId"', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const coachId = Number(data?.CoachId);
  return Number.isFinite(coachId) && coachId > 0 ? coachId : null;
}

export async function findActiveCentersByOwnerIds(ownerIds) {
  const ids = [...new Set((ownerIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  if (ids.length === 0) return [];
  const db = getMysqlClient();
  const { data, error } = await db
    .from('nutrition_centers_table')
    .select('id, center_name, owner_user_id, registered_at')
    .in('owner_user_id', ids)
    .eq('status', 'active')
    .eq('is_deleted', false);
  if (error) throw new Error(error.message);
  return data || [];
}

export async function findPartnerUserIdsByCommunityId(userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid) || uid <= 0) return [];
  const db = getMysqlClient();
  const { data: selfRow, error: selfErr } = await db
    .from('team_table')
    .select('"CommunityId"')
    .eq('"UserId"', uid)
    .maybeSingle();
  if (selfErr) throw new Error(selfErr.message);

  const communityId = String(selfRow?.CommunityId || '').trim();
  if (!communityId) return [];

  const { data: partners, error: partnerErr } = await db
    .from('team_table')
    .select('"UserId"')
    .eq('"CommunityId"', communityId)
    .eq('"Status"', 'Active')
    .neq('"UserId"', uid);
  if (partnerErr) throw new Error(partnerErr.message);

  return [...new Set(
    (partners || []).map((r) => Number(r.UserId)).filter((id) => Number.isFinite(id) && id > 0),
  )];
}
