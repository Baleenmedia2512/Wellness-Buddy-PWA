/**
 * bcmClubMapsLink.js — coach's Working Club pin for the BCM WhatsApp caption.
 * Backend decides the club (saved Working Club, else own club; no upline).
 * Share must never wait long for this — callers cap the wait.
 */
import { fetchProfile } from '../../user/services/profileService';
import { getUserId } from '../../../shared/services/userIdentity.js';

export const BCM_CLUB_LINK_WAIT_MS = 1500;

/**
 * @param {object|null} user - logged-in coach
 * @returns {Promise<string|null>}
 */
export async function loadBcmClubMapsLink(user) {
  try {
    const userId = await getUserId(user);
    if (!userId) return null;
    const res = await fetchProfile({ userId, email: user?.email || undefined });
    const link = String(res?.data?.bcmClubMapsLink || '').trim();
    return link || null;
  } catch (err) {
    console.warn('[BCM club link] profile lookup failed', err?.message || err);
    return null;
  }
}

/**
 * Resolve the link, or null if it is not ready within `ms`.
 * @param {Promise<string|null>|null} pending
 * @param {number} [ms]
 * @returns {Promise<string|null>}
 */
export function waitForBcmClubMapsLink(pending, ms = BCM_CLUB_LINK_WAIT_MS) {
  if (!pending) return Promise.resolve(null);
  return Promise.race([
    pending,
    new Promise((resolve) => { setTimeout(() => resolve(null), ms); }),
  ]);
}
