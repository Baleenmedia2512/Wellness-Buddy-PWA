/**
 * bcmContactPhone.rules.js — pure phone matching for BCM device contacts.
 */

/**
 * Digits-only phone for matching (compare last 10 when long enough).
 * @param {string|null|undefined} phone
 * @returns {string}
 */
export function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

/**
 * Phone string written to the coach address book.
 * Indian 10-digit numbers are stored as +91… so WhatsApp / PhoneLookup can match
 * a brand-new BCM number the same way as an already-saved contact.
 * @param {string|null|undefined} phone
 * @returns {string}
 */
export function phoneForDeviceContact(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  const digits = normalizePhoneDigits(raw);
  if (!digits) return '';
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return raw.startsWith('+') ? `+${digits}` : digits;
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function phonesMatch(a, b) {
  const da = normalizePhoneDigits(a);
  const db = normalizePhoneDigits(b);
  if (!da || !db) return false;
  if (da === db) return true;
  const n = Math.min(10, da.length, db.length);
  if (n < 8) return false;
  return da.slice(-n) === db.slice(-n);
}
