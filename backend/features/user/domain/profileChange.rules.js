/**
 * Unified profile-change sponsor OTP — one coach approval code on Save (ADR-0018).
 *
 * Legacy: appVersion < PROFILE_CHANGE_OTP_MIN_APP_VERSION or missing version
 * keeps per-field OTP / immediate save. 3.5.8+ with the flag ON uses this path.
 *
 * First-fill OTP (§5.1):
 * - appVersion < PROFILE_CHANGE_FIRST_FILL_OTP_MIN_APP_VERSION (3.5.8) → first fill free
 * - appVersion >= 3.5.9 → first fill and later changes both need coach OTP
 * - missing version → first fill free while 3.5.8 remains supported
 */
import { isAtLeastVersion } from '../../app-version/domain/version.rules.js';
import { isHeightLocked, parseHeightCm, heightsDiffer } from './heightChange.rules.js';
import {
  initialWeightsDiffer,
  isInitialWeightLocked,
  parseInitialWeightKg,
  validateInitialWeightKg,
} from './initialWeight.rules.js';
import { canonicalizePositionCode, isGuestPositionCode } from './communityPosition.rules.js';

export const PROFILE_CHANGE_OTP_FLAG = 'ff.profile-change-sponsor-otp';
export const PROFILE_CHANGE_OTP_MIN_APP_VERSION = '3.5.8';
export const PROFILE_CHANGE_FIRST_FILL_OTP_MIN_APP_VERSION = '3.5.9';
export const PROFILE_CHANGE_OTP_HOURS = 24;
export const PROFILE_CHANGE_OTP_MAX_ATTEMPTS = 5;
export const PROFILE_CHANGE_OTP_BCRYPT_COST = 10;

export const PROFILE_CHANGE_STATUS_PENDING = 'pending';
export const PROFILE_CHANGE_STATUS_APPROVED = 'approved';
export const PROFILE_CHANGE_STATUS_CANCELLED = 'cancelled';
export const PROFILE_CHANGE_STATUS_EXPIRED = 'expired';

/** Labels shown in coach email / API `changedFields`. */
export const PROFILE_CHANGE_FIELD_LABELS = {
  phoneNumber: 'Phone number',
  height: 'Height',
  recoveredHealthIssues: 'Health issues',
  email: 'Email',
  communityId: 'Community ID',
  eventLevel: 'Community position',
  eventTranslation: 'Event translation languages',
  professionalTitle: 'Professional title',
  herbalifeJoinedOn: 'Date of joining in community',
  aboutMe: 'About me',
  qualification: 'Qualification',
  profileImage: 'Profile photo',
  initialWeight: 'Initial weight',
};

/**
 * Gated keys that may require sponsor OTP on first fill (3.5.9+) or later change.
 * `profileIntro` keys are flattened on the pending patch.
 */
export const PROFILE_CHANGE_GATED_KEYS = Object.keys(PROFILE_CHANGE_FIELD_LABELS);

/**
 * @param {{ flagEnabled?: boolean, appVersion?: string|null, minAppVersion?: string }} args
 * @returns {boolean}
 */
export function isUnifiedProfileChangeOtpActive({
  flagEnabled = false,
  appVersion = null,
  minAppVersion = PROFILE_CHANGE_OTP_MIN_APP_VERSION,
} = {}) {
  if (!flagEnabled) return false;
  return isAtLeastVersion(appVersion, minAppVersion) === true;
}

/**
 * Whether empty → value gated fields also need coach OTP (ADR-0018 amend / 3.5.9+).
 * @param {{ flagEnabled?: boolean, appVersion?: string|null, minAppVersion?: string }} args
 * @returns {boolean}
 */
export function isFirstFillProfileOtpActive({
  flagEnabled = false,
  appVersion = null,
  minAppVersion = PROFILE_CHANGE_FIRST_FILL_OTP_MIN_APP_VERSION,
} = {}) {
  if (!isUnifiedProfileChangeOtpActive({ flagEnabled, appVersion })) return false;
  return isAtLeastVersion(appVersion, minAppVersion) === true;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isProfileFieldEmpty(value) {
  if (value == null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (typeof value === 'boolean') return false;
  return false;
}

function normalizePhone(value) {
  return String(value || '').trim().replace(/[\s\-()]/g, '');
}

function normalizeText(value) {
  return String(value ?? '').trim();
}

function normalizeCommunityId(value) {
  return normalizeText(value).toUpperCase();
}

function coerceIssuesList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      /* ignore non-JSON strings */
    }
  }
  return [];
}

function normalizeIssues(value) {
  return coerceIssuesList(value)
    .map((item) => normalizeText(item))
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
}

function issuesEqual(a, b) {
  const left = normalizeIssues(a);
  const right = normalizeIssues(b);
  if (left.length !== right.length) return false;
  return left.every((item, index) => item === right[index]);
}

/**
 * Canonical YYYY-MM-DD for join-date compares (dd/mm/yyyy ↔ ISO).
 * Poll/apply must treat both wire formats as equal.
 */
function normalizeJoinedOn(value) {
  const raw = normalizeText(value);
  if (!raw) return '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return raw;
}

/**
 * True when existing already has a meaningful value (field is "locked").
 * @param {string} key
 * @param {unknown} existingValue
 * @returns {boolean}
 */
export function isProfileFieldLocked(key, existingValue) {
  if (key === 'height') return isHeightLocked(existingValue);
  if (key === 'initialWeight') return isInitialWeightLocked(existingValue);
  if (key === 'eventLevel') {
    return !isProfileFieldEmpty(existingValue) && !isGuestPositionCode(existingValue);
  }
  if (key === 'profileImage') {
    if (typeof existingValue === 'boolean') return existingValue;
    return !isProfileFieldEmpty(existingValue);
  }
  if (key === 'recoveredHealthIssues') return normalizeIssues(existingValue).length > 0;
  return !isProfileFieldEmpty(existingValue);
}

/**
 * @param {string} key
 * @param {unknown} existingValue
 * @param {unknown} incomingValue
 * @returns {boolean}
 */
export function profileFieldValuesDiffer(key, existingValue, incomingValue) {
  if (key === 'height') return heightsDiffer(existingValue, incomingValue);
  if (key === 'initialWeight') return initialWeightsDiffer(existingValue, incomingValue);
  if (key === 'phoneNumber') {
    return normalizePhone(existingValue) !== normalizePhone(incomingValue);
  }
  if (key === 'email') {
    return normalizeText(existingValue).toLowerCase() !== normalizeText(incomingValue).toLowerCase();
  }
  if (key === 'communityId') {
    return normalizeCommunityId(existingValue) !== normalizeCommunityId(incomingValue);
  }
  if (key === 'eventLevel') {
    const existingCode = canonicalizePositionCode(existingValue);
    const incomingCode = canonicalizePositionCode(incomingValue);
    const existingEffective = existingCode || 'GUEST';
    const incomingEffective = incomingCode || 'GUEST';
    if (isGuestPositionCode(existingEffective) && isGuestPositionCode(incomingEffective)) {
      return false;
    }
    return existingCode !== incomingCode;
  }
  if (key === 'recoveredHealthIssues') {
    return !issuesEqual(existingValue, incomingValue);
  }
  if (key === 'herbalifeJoinedOn') {
    return normalizeJoinedOn(existingValue) !== normalizeJoinedOn(incomingValue);
  }
  if (key === 'profileImage') {
    // Incoming data URI / new upload always counts as a change when locked.
    if (incomingValue === undefined || incomingValue === null || incomingValue === '') return false;
    return true;
  }
  return normalizeText(existingValue) !== normalizeText(incomingValue);
}

/**
 * Classify one gated field.
 * @returns {'unchanged'|'first_fill'|'change'|null} null = key not present in incoming
 */
export function classifyGatedField(key, existingValue, incomingValue) {
  if (incomingValue === undefined) return null;
  if (!profileFieldValuesDiffer(key, existingValue, incomingValue)) return 'unchanged';
  if (!isProfileFieldLocked(key, existingValue)) return 'first_fill';
  return 'change';
}

/**
 * Build existing snapshot from a team_table user row (+ optional flags).
 * @param {object} user
 * @param {{
 *   hasProfileImage?: boolean,
 *   profileIntro?: object|null,
 *   initialWeight?: unknown,
 * }} [extras]
 */
export function existingSnapshotFromUser(user, extras = {}) {
  const intro = extras.profileIntro || {};
  const initialWeight = extras.initialWeight !== undefined
    ? extras.initialWeight
    : (user?.InitialWeightKg ?? null);
  return {
    phoneNumber: user?.PhoneNumber ?? null,
    height: user?.Height ?? null,
    recoveredHealthIssues: coerceIssuesList(
      user?.recovered_health_issues ?? user?.RecoveredHealthIssues ?? [],
    ),
    email: user?.Email ?? null,
    communityId: user?.CommunityId ?? null,
    eventLevel: user?.EventLevel ?? null,
    eventTranslation: user?.EventTranslation ?? null,
    professionalTitle: intro.professionalTitle ?? user?.ProfessionalTitle ?? null,
    herbalifeJoinedOn: intro.herbalifeJoinedOn ?? user?.HerbalifeJoinedOn ?? null,
    aboutMe: intro.aboutMe ?? user?.AboutMe ?? null,
    qualification: intro.qualification ?? user?.Qualification ?? null,
    profileImage: extras.hasProfileImage === true
      || !isProfileFieldEmpty(user?.ProfileImage)
      || !isProfileFieldEmpty(user?.AvatarKey)
      || !isProfileFieldEmpty(user?.avatarUrl),
    initialWeight,
  };
}

/**
 * Pull gated fields from a profile update input / pending patch.
 * @param {object} input
 * @returns {Record<string, unknown>}
 */
export function extractGatedIncoming(input = {}) {
  const intro = input.profileIntro && typeof input.profileIntro === 'object'
    ? input.profileIntro
    : {};
  const out = {};
  if (input.phoneNumber !== undefined) out.phoneNumber = input.phoneNumber;
  if (input.height !== undefined) out.height = input.height;
  if (input.recoveredHealthIssues !== undefined) out.recoveredHealthIssues = input.recoveredHealthIssues;
  if (input.email !== undefined && input._emailIsProfileChange === true) {
    out.email = input.email;
  }
  if (input.communityId !== undefined) out.communityId = input.communityId;
  if (input.eventLevel !== undefined) out.eventLevel = input.eventLevel;
  if (input.eventTranslation !== undefined) out.eventTranslation = input.eventTranslation;
  if (input.professionalTitle !== undefined) out.professionalTitle = input.professionalTitle;
  else if (intro.professionalTitle !== undefined) out.professionalTitle = intro.professionalTitle;
  if (input.herbalifeJoinedOn !== undefined) out.herbalifeJoinedOn = input.herbalifeJoinedOn;
  else if (intro.herbalifeJoinedOn !== undefined) out.herbalifeJoinedOn = intro.herbalifeJoinedOn;
  if (input.aboutMe !== undefined) out.aboutMe = input.aboutMe;
  else if (intro.aboutMe !== undefined) out.aboutMe = intro.aboutMe;
  if (input.qualification !== undefined) out.qualification = input.qualification;
  else if (intro.qualification !== undefined) out.qualification = intro.qualification;
  if (input.profileImage !== undefined) out.profileImage = input.profileImage;
  if (input.initialWeight !== undefined) out.initialWeight = input.initialWeight;
  return out;
}

/**
 * @param {{
 *   existing: Record<string, unknown>,
 *   incoming: Record<string, unknown>,
 *   requireOtpForFirstFill?: boolean,
 * }} args
 * @returns {{
 *   firstFills: Record<string, unknown>,
 *   changes: Record<string, unknown>,
 *   changedKeys: string[],
 *   needsOtp: boolean,
 * }}
 */
export function classifyProfileGatedChanges({
  existing = {},
  incoming = {},
  requireOtpForFirstFill = false,
} = {}) {
  const firstFills = {};
  const changes = {};
  const changedKeys = [];

  for (const key of PROFILE_CHANGE_GATED_KEYS) {
    if (!(key in incoming)) continue;
    const kind = classifyGatedField(key, existing[key], incoming[key]);
    if (kind === 'first_fill') {
      firstFills[key] = incoming[key];
      if (requireOtpForFirstFill) {
        changes[key] = incoming[key];
        changedKeys.push(key);
      }
    } else if (kind === 'change') {
      changes[key] = incoming[key];
      changedKeys.push(key);
    }
  }

  return {
    firstFills,
    changes,
    changedKeys,
    needsOtp: changedKeys.length > 0,
  };
}

/**
 * Strip gated OTP keys from a profile update input
 * (later changes always; first fills when requireOtpForFirstFill routed them into changeKeys).
 * @param {object} input
 * @param {string[]} changeKeys
 * @returns {object}
 */
export function stripGatedChangesFromInput(input, changeKeys = []) {
  if (!input || !Array.isArray(changeKeys) || changeKeys.length === 0) return input;
  const next = { ...input };
  const intro = next.profileIntro && typeof next.profileIntro === 'object'
    ? { ...next.profileIntro }
    : null;

  for (const key of changeKeys) {
    if (key === 'professionalTitle' || key === 'herbalifeJoinedOn'
      || key === 'aboutMe' || key === 'qualification') {
      delete next[key];
      if (intro) delete intro[key];
      continue;
    }
    delete next[key];
  }

  if (intro) next.profileIntro = intro;
  return next;
}

/**
 * @param {string[]} keys
 * @returns {string[]}
 */
export function labelsForChangedKeys(keys = []) {
  return keys.map((key) => PROFILE_CHANGE_FIELD_LABELS[key] || key);
}

/**
 * Human-readable value for coach approval emails.
 * @param {string} key
 * @param {unknown} value
 * @returns {string}
 */
export function formatProfileChangeFieldValue(key, value) {
  if (key === 'profileImage') {
    if (value == null || value === false || value === '') return '';
    return 'New profile photo';
  }
  if (key === 'height') {
    const cm = parseHeightCm(value);
    return cm != null ? `${cm} cm` : '';
  }
  if (key === 'initialWeight') {
    const check = validateInitialWeightKg(value);
    if (check.valid && check.value != null) return `${check.value} kg`;
    const kg = parseInitialWeightKg(value);
    return kg != null ? `${kg} kg` : '';
  }
  if (key === 'recoveredHealthIssues') {
    const list = normalizeIssues(value);
    return list.length > 0 ? list.join(', ') : '';
  }
  if (key === 'eventLevel') {
    return canonicalizePositionCode(value) || normalizeText(value);
  }
  if (key === 'communityId') {
    return normalizeCommunityId(value);
  }
  if (key === 'phoneNumber') {
    return normalizePhone(value);
  }
  if (key === 'email') {
    return normalizeText(value).toLowerCase();
  }
  if (key === 'herbalifeJoinedOn') {
    return normalizeJoinedOn(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeText(item)).filter(Boolean).join(', ');
  }
  return normalizeText(value);
}

const PROFILE_CHANGE_PHOTO_CID = 'profile-change-photo';

function escapeProfilePhotoHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function profileChangePhotoHtml(src) {
  const safeSrc = escapeProfilePhotoHtml(src);
  return [
    '<p style="margin:12px 0 6px;font-size:13px;font-weight:700;color:#475569">New profile photo</p>',
    '<p style="margin:0 0 12px">',
    `<img src="${safeSrc}" alt="New profile photo" width="160" height="160" style="display:block;width:160px;height:160px;border-radius:80px;border:1px solid #e2e8f0" />`,
    '</p>',
  ].join('');
}

/**
 * Inline preview of the new profile photo for the coach approval email.
 * Data URIs become a CID attachment (mail clients strip data: images).
 * HTTPS URLs are used directly.
 * @param {unknown} imageValue
 * @returns {{ html: string, textLine: string, attachment: object|null }|null}
 */
export function buildProfileChangePhotoPreview(imageValue) {
  const raw = typeof imageValue === 'string' ? imageValue.trim() : '';
  if (!raw) return null;

  const dataMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataMatch) {
    let content;
    try {
      content = Buffer.from(dataMatch[2].replace(/\s/g, ''), 'base64');
    } catch {
      return null;
    }
    if (!content.length) return null;
    const contentType = dataMatch[1].toLowerCase();
    const ext = contentType.includes('png')
      ? 'png'
      : contentType.includes('webp')
        ? 'webp'
        : contentType.includes('gif')
          ? 'gif'
          : 'jpg';
    return {
      html: profileChangePhotoHtml(`cid:${PROFILE_CHANGE_PHOTO_CID}`),
      textLine: 'The new profile photo is shown in this email.',
      attachment: {
        filename: `profile-photo.${ext}`,
        content,
        contentType,
        cid: PROFILE_CHANGE_PHOTO_CID,
        contentDisposition: 'inline',
      },
    };
  }

  if (/^https:\/\/[^\s"'<>]+$/i.test(raw)) {
    return {
      html: profileChangePhotoHtml(raw),
      textLine: `New profile photo: ${raw}`,
      attachment: null,
    };
  }

  return null;
}

/**
 * Detail rows for coach email: each gated change shows the new value
 * (and current value when available).
 * @param {{
 *   changes?: Record<string, unknown>,
 *   existing?: Record<string, unknown>,
 *   changedKeys?: string[],
 * }} args
 * @returns {Array<{ label: string, value: string }>}
 */
export function buildProfileChangeEmailDetailRows({
  changes = {},
  existing = {},
  changedKeys = null,
} = {}) {
  const keys = Array.isArray(changedKeys) && changedKeys.length > 0
    ? changedKeys
    : Object.keys(changes || {});
  const rows = [];
  for (const key of keys) {
    const label = PROFILE_CHANGE_FIELD_LABELS[key] || key;
    const nextValue = formatProfileChangeFieldValue(key, changes?.[key]);
    if (!nextValue) {
      rows.push({ label, value: 'Updated' });
      continue;
    }
    const previousValue = formatProfileChangeFieldValue(key, existing?.[key]);
    if (previousValue && previousValue !== nextValue) {
      rows.push({ label: `Current ${label}`, value: previousValue });
      rows.push({ label: `New ${label}`, value: nextValue });
    } else {
      rows.push({ label: `New ${label}`, value: nextValue });
    }
  }
  return rows;
}

/**
 * @param {unknown} expiresAt
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isProfileChangeOtpExpired(expiresAt, now = new Date()) {
  if (!expiresAt) return true;
  const exp = new Date(expiresAt);
  if (Number.isNaN(exp.getTime())) return true;
  return now.getTime() > exp.getTime();
}

/**
 * Mask email for API responses (keep domain).
 * @param {string} email
 * @returns {string}
 */
export function maskEmailForDisplay(email) {
  const raw = String(email || '').trim().toLowerCase();
  const at = raw.indexOf('@');
  if (at < 1) return '***';
  const local = raw.slice(0, at);
  const domain = raw.slice(at + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export { parseHeightCm };
