/**
 * platform-store.rules.js — Pure domain logic for store-link selection.
 * No React, no Capacitor imports — those live in the hook layer.
 */

export const STORE_LINKS = {
  android: process.env.REACT_APP_PLAY_STORE_URL  || 'https://play.google.com/store/apps/details?id=com.wellnessvalley.app',
  ios:     process.env.REACT_APP_APP_STORE_URL   || 'https://apps.apple.com/in/app/wellness-valley/id6764327692',
  web:     process.env.REACT_APP_LANDING_URL     || 'https://wellnessvalley.app',
};

/**
 * Return the correct app store URL for the given platform string.
 *
 * @param {'android'|'ios'|'web'|string} platform - from Capacitor.getPlatform()
 * @returns {string} store URL
 */
export function getStoreLink(platform) {
  if (platform === 'android') return STORE_LINKS.android;
  if (platform === 'ios')     return STORE_LINKS.ios;
  return STORE_LINKS.web;
}

/**
 * Generic onboarding link shared after a Body Parameters Card is created.
 * Uses /share (already deployed) — opens app or store; no tokens or member data.
 *
 * @param {string} [apiBaseUrl] - from getApiBaseUrl()
 * @returns {string}
 */
export function buildOnboardingShareUrl(apiBaseUrl) {
  const base = String(apiBaseUrl || process.env.REACT_APP_API_BASE_URL || '')
    .replace(/\/+$/, '');
  if (base) return `${base}/share`;
  return STORE_LINKS.web;
}

/**
 * Caption for WhatsApp when the body-parameters card IMAGE is the attachment.
 * Greets the member, names the creating coach, and mentions the card Venue.
 * No app/share URL — the metrics card image is the message payload.
 * Ends with the coach's club pin when they have one (WhatsApp shows the raw URL).
 *
 * @param {string} userName - member name recorded on the card
 * @param {string} [venue] - venue / location entered on the card
 * @param {string} [coachName] - coach who created the card
 * @param {string|null} [clubMapsLink] - coach's Working Club Google Maps link
 * @returns {string}
 */
export function buildShareCaptionForImage(userName, venue, coachName, clubMapsLink = null) {
  const member = String(userName || '').trim() || 'there';
  // Use the full profile name (e.g. "BALAJI SEKAR"), not first token only.
  const coach = String(coachName || '').trim();
  const coachLabel = coach ? `Wellness Coach ${coach}` : 'your coach';
  const place = String(venue || '').trim();
  const meetLine = place
    ? `It was good to meet you at the fat camp in ${place}. I'm enclosing your body composition metrics herewith.`
    : `It was good to meet you at the fat camp. I'm enclosing your body composition metrics herewith.`;
  const lines = [
    `Hi ${member}, This is ${coachLabel}.`,
    '',
    meetLine,
  ];
  const mapsLink = String(clubMapsLink || '').trim();
  if (/^https:\/\//i.test(mapsLink)) {
    lines.push('', '📍 Click here for exact location:', mapsLink);
  }
  return lines.join('\n');
}

/**
 * Build plain-text WhatsApp message (text-only fallback — no image).
 *
 * @param {string} userName
 * @param {string} [venue]
 * @param {string} [coachName]
 * @param {string|null} [clubMapsLink]
 * @returns {string}
 */
export function buildShareText(userName, venue, coachName, clubMapsLink = null) {
  return buildShareCaptionForImage(userName, venue, coachName, clubMapsLink);
}
