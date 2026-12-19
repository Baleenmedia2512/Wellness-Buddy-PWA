/**
 * Working Physical Centre for Profile.
 * Own active clubs, else the nearest upline's clubs. None when the chain has none.
 * Optional saved preference overrides the default when the centre still exists.
 */
import * as repo from './centers.repository.js';
import {
  applyPreferredWorkingPhysicalCentre,
  bcmShareClubCandidateIds,
  clubMapsLink,
  coachIdByUser,
  resolveWorkingPhysicalCentre,
} from './domain/searchClub.rules.js';

const MAX_UPLINE_STEPS = 25;
const EMPTY = { id: null, name: null, options: [] };

export async function getWorkingPhysicalCentre(userId, preferredCentreId = null) {
  const start = Number(userId);
  if (!Number.isFinite(start) || start <= 0) return EMPTY;

  const chain = [];
  const coachRows = [];
  const seen = new Set();
  let current = start;

  while (Number.isFinite(current) && current > 0 && !seen.has(current) && chain.length < MAX_UPLINE_STEPS) {
    seen.add(current);
    chain.push(current);
    const parent = await repo.findCoachId(current);
    coachRows.push({ UserId: current, CoachId: parent });
    if (parent == null || parent === current) break;
    current = parent;
  }

  const centers = await repo.findActiveCentersByOwnerIds(chain);
  const coachMap = coachIdByUser(coachRows);
  let resolved = EMPTY;

  for (const memberId of chain) {
    if (centers.some((c) => Number(c.owner_user_id) === memberId)) {
      resolved = resolveWorkingPhysicalCentre(memberId, centers, coachMap);
      break;
    }
    const partnerIds = await repo.findPartnerUserIdsByCommunityId(memberId).catch(() => []);
    if (partnerIds.length > 0) {
      const partnerCenters = await repo.findActiveCentersByOwnerIds(partnerIds);
      const ownerId = partnerCenters[0]?.owner_user_id ? Number(partnerCenters[0].owner_user_id) : null;
      if (ownerId) {
        resolved = resolveWorkingPhysicalCentre(ownerId, partnerCenters, new Map());
        break;
      }
    }
  }

  const preferredId = Number(preferredCentreId);
  if (!Number.isFinite(preferredId) || preferredId <= 0) return resolved;

  const inOptions = (resolved.options || []).some((opt) => Number(opt.id) === preferredId);
  if (inOptions) {
    return applyPreferredWorkingPhysicalCentre(resolved, preferredId, null);
  }

  const { data: preferredCentre, error } = await repo.findCenterById(preferredId);
  if (error || !preferredCentre) return resolved;
  return applyPreferredWorkingPhysicalCentre(resolved, preferredId, preferredCentre);
}

/**
 * Maps link for the BCM WhatsApp "exact location" line.
 * Saved Working Club, else own latest club with GPS. No upline fallback.
 * @returns {Promise<string|null>}
 */
export async function getBcmShareClubMapsLink(userId, preferredCentreId = null) {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const ownCenters = await repo.findActiveCentersByOwnerIds([id]);
  for (const centreId of bcmShareClubCandidateIds(id, preferredCentreId, ownCenters)) {
    const { data, error } = await repo.findCenterById(centreId);
    if (error || !data) continue;
    const link = clubMapsLink(data.latitude, data.longitude);
    if (link) return link;
  }
  return null;
}
