/**
 * Club shown on Diary user search.
 * A person uses their own club. When they have none, walk the coach chain
 * (coach, then that coach's upline) until a club is found.
 * Several clubs for one owner: the latest registration wins.
 */

function ownerKey(id) {
  const n = Number(id);
  return Number.isFinite(n) ? n : null;
}

function bestClubByOwner(centers) {
  const best = new Map();
  for (const center of centers || []) {
    const ownerId = ownerKey(center?.owner_user_id);
    const name = String(center?.center_name || '').trim();
    if (ownerId == null || !name) continue;
    const at = Date.parse(center?.registered_at || '') || 0;
    const id = Number(center?.id) || 0;
    const prev = best.get(ownerId);
    if (!prev || at > prev.at || (at === prev.at && id > prev.id)) {
      best.set(ownerId, { name, at, id });
    }
  }
  return best;
}

export function primaryClubNameByOwner(centers) {
  const names = new Map();
  for (const [ownerId, row] of bestClubByOwner(centers)) names.set(ownerId, row.name);
  return names;
}

function clubsOwnedBy(centers, ownerId) {
  return (centers || [])
    .filter((center) => ownerKey(center?.owner_user_id) === ownerId)
    .map((center) => ({
      id: Number(center?.id) || 0,
      name: String(center?.center_name || '').trim(),
      at: Date.parse(center?.registered_at || '') || 0,
    }))
    .filter((center) => center.id > 0 && center.name)
    .sort((a, b) => b.at - a.at || b.id - a.id)
    .map(({ id, name }) => ({ id, name }));
}

/**
 * Profile "Working Physical Centre".
 * Own clubs when this person has any. Otherwise the nearest upline who has a club.
 * Several clubs for that person: latest registration is selected; all of theirs are options.
 * Nobody in the chain: empty options (UI shows None).
 * @param {number|string} userId
 * @param {Array<{ id?: number, center_name?: string, owner_user_id?: number, registered_at?: string }>} centers
 * @param {Map<number, number|null>} coachByUser
 * @returns {{ id: number|null, name: string|null, options: Array<{ id: number, name: string }> }}
 */
export function resolveWorkingPhysicalCentre(userId, centers, coachByUser) {
  const clubByOwner = primaryClubNameByOwner(centers);
  const seen = new Set();
  let current = ownerKey(userId);
  let ownerId = null;
  while (current != null && !seen.has(current)) {
    seen.add(current);
    if (String(clubByOwner.get(current) || '').trim()) {
      ownerId = current;
      break;
    }
    const parent = coachByUser ? coachByUser.get(current) : null;
    if (parent == null || parent === current) break;
    current = parent;
  }
  if (ownerId == null) return { id: null, name: null, options: [] };
  const options = clubsOwnedBy(centers, ownerId);
  const primary = bestClubByOwner(centers).get(ownerId);
  const selected = options.find((opt) => opt.id === primary?.id) || options[0] || null;
  return {
    id: selected?.id ?? null,
    name: selected?.name ?? null,
    options,
  };
}

/**
 * Prefer a saved Profile selection when it is still a valid centre.
 * Keeps chain options; inserts the preferred club into options when missing.
 * @param {{ id: number|null, name: string|null, options: Array<{ id: number, name: string }> }} resolved
 * @param {number|string|null|undefined} preferredCentreId
 * @param {{ id?: number, center_name?: string, name?: string }|null} preferredCentreRow
 */
export function applyPreferredWorkingPhysicalCentre(resolved, preferredCentreId, preferredCentreRow = null) {
  const base = resolved && typeof resolved === 'object'
    ? resolved
    : { id: null, name: null, options: [] };
  const options = Array.isArray(base.options) ? [...base.options] : [];
  const preferredId = Number(preferredCentreId);
  if (!Number.isFinite(preferredId) || preferredId <= 0) {
    return { id: base.id ?? null, name: base.name ?? null, options };
  }

  const inOptions = options.find((opt) => Number(opt.id) === preferredId);
  if (inOptions) {
    return { id: inOptions.id, name: inOptions.name, options };
  }

  const name = String(
    preferredCentreRow?.center_name
    || preferredCentreRow?.name
    || '',
  ).trim();
  if (!name) {
    return { id: base.id ?? null, name: base.name ?? null, options };
  }

  const preferred = { id: preferredId, name };
  return {
    id: preferred.id,
    name: preferred.name,
    options: [preferred, ...options],
  };
}

export function coachIdByUser(users) {
  const map = new Map();
  for (const user of users || []) {
    const id = ownerKey(user?.UserId ?? user?.userId);
    if (id == null) continue;
    map.set(id, ownerKey(user?.CoachId ?? user?.coachId));
  }
  return map;
}

/**
 * Own club, else the nearest upline club. Stops on a missing parent or a loop.
 * @param {number|string} userId
 * @param {Map<number, string>} clubByOwner
 * @param {Map<number, number|null>} coachByUser
 */
export function resolveSearchClubName(userId, clubByOwner, coachByUser) {
  const seen = new Set();
  let current = ownerKey(userId);
  while (current != null && !seen.has(current)) {
    seen.add(current);
    const club = clubByOwner ? String(clubByOwner.get(current) || '').trim() : '';
    if (club) return club;
    const parent = coachByUser ? coachByUser.get(current) : null;
    if (parent == null || parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * Clubs whose location may go on the BCM WhatsApp share, in try order:
 * the saved Profile Working Club, then this person's own latest club.
 * Never an upline's club.
 * @param {number|string} userId
 * @param {number|string|null|undefined} preferredCentreId
 * @param {Array<{ id?: number, center_name?: string, owner_user_id?: number, registered_at?: string }>} ownCenters
 * @returns {number[]}
 */
export function bcmShareClubCandidateIds(userId, preferredCentreId, ownCenters) {
  const ids = [];
  const preferred = Number(preferredCentreId);
  if (Number.isFinite(preferred) && preferred > 0) ids.push(preferred);
  const owner = ownerKey(userId);
  const own = owner == null ? null : clubsOwnedBy(ownCenters, owner)[0];
  if (own && !ids.includes(own.id)) ids.push(own.id);
  return ids;
}

/**
 * Google Maps link for a club pin; null when GPS is missing or out of range.
 * @param {number|string|null|undefined} lat
 * @param {number|string|null|undefined} lng
 * @returns {string|null}
 */
export function clubMapsLink(lat, lng) {
  if (lat == null || lng == null || lat === '' || lng === '') return null;
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return `https://maps.google.com/?q=${latitude},${longitude}`;
}
