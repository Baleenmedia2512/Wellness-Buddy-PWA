/**
 * Pure domain rules for QR Attendance check-in & Activity Report integration.
 */
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import {
  IANA_IST,
  normalizeStoredTimestampToUtcIso,
  timestampToCalendarYmd,
  timeOfDayInTimezone,
} from '../../../shared/lib/datetime/index.js';

export function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/**
 * Canonical phone comparison key (last 10 digits when >= 10, else all digits).
 * Allows matching +919876543210 with 9876543210.
 */
export function phoneMatchKey(phone) {
  const digits = normalizePhoneDigits(phone);
  if (digits.length > 10) return digits.slice(-10);
  return digits;
}

export function validateQrAttendanceInput(body) {
  const name = String(body?.name ?? '').trim();
  if (!name || name.length < 2) {
    throw new ValidationError(400, 'Please enter your name');
  }
  if (name.length > 120) {
    throw new ValidationError(400, 'Name must be 120 characters or fewer');
  }

  const rawPhone = String(body?.phone ?? '').trim();
  const digits = normalizePhoneDigits(rawPhone);
  if (digits.length < 6 || digits.length > 15) {
    throw new ValidationError(400, 'Please enter a valid mobile number');
  }

  const sponsorUserId = Number.parseInt(String(body?.sponsorUserId ?? ''), 10);
  if (!Number.isFinite(sponsorUserId) || sponsorUserId <= 0) {
    throw new ValidationError(400, 'Please select a valid sponsor from the suggestions');
  }

  return {
    name,
    phone: rawPhone.slice(0, 32),
    normalizedPhone: phoneMatchKey(digits),
    sponsorUserId,
  };
}

/**
 * Resolve coach city from their nutrition centre's city or area.
 */
export function resolveClubCityFromCenter(center) {
  if (!center || typeof center !== 'object') return null;
  const city = String(center.city || '').trim();
  if (city) return city;
  const area = String(center.area || '').trim();
  return area || null;
}

/**
 * Parse a QR attendance CreatedAt stored in UTC into UTC instant + local date/time.
 */
export function resolveQrAttendanceTimestamp(rawCreatedAt, timezoneIana = IANA_IST) {
  if (rawCreatedAt == null || rawCreatedAt === '') return null;
  try {
    const raw = rawCreatedAt instanceof Date
      ? rawCreatedAt.toISOString()
      : String(rawCreatedAt).trim();
    const utcIso = normalizeStoredTimestampToUtcIso(raw, 'UTC');
    const instantMs = Date.parse(utcIso);
    if (!Number.isFinite(instantMs)) return null;
    return {
      utcIso,
      instantMs,
      date: timestampToCalendarYmd(utcIso, timezoneIana),
      time: timeOfDayInTimezone(utcIso, timezoneIana),
    };
  } catch {
    return null;
  }
}

/**
 * Viewer plus Sponsor/Co-Sponsor partners and same-Community-ID peer coaches:
 * a QR guest who selected any of them counts as the viewer's Direct guest.
 * @param {number|string} viewerUserId
 * @param {Array<number|string>} [sharedSponsorIds]
 * @returns {Set<number>}
 */
export function buildQrDirectSponsorSet(viewerUserId, sharedSponsorIds = []) {
  const set = new Set(
    (Array.isArray(sharedSponsorIds) ? sharedSponsorIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id) && id > 0),
  );
  const viewerId = Number(viewerUserId);
  if (Number.isFinite(viewerId)) set.add(viewerId);
  return set;
}

/**
 * Scope QR attendance rows by the viewer's selected Team Scope:
 * - mine: viewer's own matched QR check-ins
 * - direct: rows where the selected sponsor is the viewer, a Sponsor/Co-Sponsor
 *   partner, or a same-Community-ID peer coach (`sharedSponsorIds`)
 * - full: rows where the selected sponsor is in the viewer's full team scope
 *   or is one of `sharedSponsorIds`
 */
export function filterQrAttendanceRowsForScope(
  qrRows,
  {
    teamScope = 'full', viewerUserId, scopeUserIds = [], sharedSponsorIds = [],
  } = {},
) {
  const rows = Array.isArray(qrRows) ? qrRows : [];
  const viewerId = Number(viewerUserId);
  const directSet = buildQrDirectSponsorSet(viewerId, sharedSponsorIds);
  const scopeSet = new Set([
    ...(scopeUserIds || []).map((id) => Number(id)).filter(Number.isFinite),
    ...directSet,
  ]);

  if (teamScope === 'mine') {
    return rows.filter((r) => Number(r?.MatchedUserId) === viewerId);
  }
  if (teamScope === 'direct') {
    return rows.filter((r) => directSet.has(Number(r?.SponsorUserId)));
  }
  return rows.filter((r) => scopeSet.has(Number(r?.SponsorUserId)));
}
