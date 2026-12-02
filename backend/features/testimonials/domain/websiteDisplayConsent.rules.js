/**
 * Upline coach-website display consent for Transformation media.
 * Coach content approval is separate — this gate is member mobile SMS OTP.
 */
import { isValidPhoneE164 } from '../../auth/domain/contactIdentifier.js';
import { MDT_OTP_EXPIRY_MINUTES } from '../../auth/domain/mdt-phone.rules.js';

export const WEBSITE_DISPLAY_CONSENT_FLAG = 'ff.testimonial-upline-display-consent';
export const WEBSITE_DISPLAY_OTP_CONTACT_TYPE = 'testimonial-website-display';
export const WEBSITE_DISPLAY_OTP_MINUTES = MDT_OTP_EXPIRY_MINUTES;
export const WEBSITE_DISPLAY_OTP_HOURS = 24;

/**
 * Normalize a member's stored team_table.PhoneNumber (10-digit Indian, 0/91-prefixed, or +E.164)
 * into strict E.164 for MDT SMS dispatch.
 * @param {unknown} rawPhone
 * @returns {string|null}
 */
export function normalizeMemberPhoneToE164(rawPhone) {
  const raw = String(rawPhone || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;

  let candidate;
  if (raw.startsWith('+')) {
    candidate = `+${digits}`;
  } else if (digits.length === 10) {
    candidate = `+91${digits}`;
  } else if (digits.length === 11 && digits.startsWith('0')) {
    candidate = `+91${digits.slice(1)}`;
  } else if (digits.length === 12 && digits.startsWith('91')) {
    candidate = `+${digits}`;
  } else {
    candidate = `+${digits}`;
  }

  return isValidPhoneE164(candidate) ? candidate : null;
}

/**
 * Mask a mobile number for UI confirmation ("••••••3210").
 * @param {unknown} rawPhone
 * @returns {string}
 */
export function maskPhoneForDisplay(rawPhone) {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `••••••${digits.slice(-4)}`;
}

/**
 * Recipient key in otp_tokens_table (not the email — avoids clobbering login OTP).
 * @param {number|string} userId
 * @param {number|string} testimonialId
 */
export function websiteDisplayOtpRecipientKey(userId, testimonialId) {
  return `testimonial-website-display:${Number(userId)}:${Number(testimonialId)}`;
}

function truthyConsentAt(row) {
  const at = row?.website_display_consent_at ?? row?.websiteDisplayConsentAt ?? null;
  return at != null && String(at).trim() !== '';
}

/**
 * @param {object|null|undefined} row
 * @returns {boolean}
 */
export function hasWebsiteDisplayConsent(row) {
  return truthyConsentAt(row);
}

/**
 * Photo and/or video content already coach-verified.
 * @param {object|null|undefined} row
 * @returns {boolean}
 */
export function canRequestDisplayConsent(row) {
  if (!row) return false;
  const photoOk = String(row.status || '') === 'verified';
  const videoOk = String(row.video_status || row.videoStatus || '') === 'verified';
  return photoOk || videoOk;
}

/**
 * Eligible for public What We Say / What We Do when consent flag is ON.
 * @param {object|null|undefined} row
 * @returns {boolean}
 */
export function isPublicWebsiteEligible(row) {
  return canRequestDisplayConsent(row) && hasWebsiteDisplayConsent(row);
}

/**
 * Website owner must verify the same display-consent checkbox before any
 * downline media appears on their public /coach site.
 * @param {object|null|undefined} ownerRow Owner's testimonial row
 * @returns {boolean}
 */
export function ownerAllowsPublicTeamMedia(ownerRow) {
  return hasWebsiteDisplayConsent(ownerRow);
}

/**
 * Decide whether to load downline team media for a public coach page.
 * Flag OFF → legacy (no owner gate, no per-member consent).
 * Flag ON → owner must have consent_at; members still filtered separately.
 *
 * @param {{ consentFlagEnabled: boolean, ownerTestimonial: object|null|undefined }} args
 * @returns {{ allow: boolean, requireDisplayConsent: boolean }}
 */
export function resolvePublicTeamMediaAccess({
  consentFlagEnabled,
  ownerTestimonial,
} = {}) {
  if (!consentFlagEnabled) {
    return { allow: true, requireDisplayConsent: false };
  }
  if (!ownerAllowsPublicTeamMedia(ownerTestimonial)) {
    return { allow: false, requireDisplayConsent: true };
  }
  return { allow: true, requireDisplayConsent: true };
}

/**
 * @param {unknown} raw
 * @returns {boolean}
 */
export function parseWebsiteDisplayAgreed(raw) {
  return raw === true || raw === 'true' || raw === 1 || raw === '1';
}
