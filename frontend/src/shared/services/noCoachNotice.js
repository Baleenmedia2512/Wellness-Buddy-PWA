/**
 * Detects the "member has no coach" error returned by profile approval APIs
 * (photo, height, health issues, community ID/position, about me) and tells
 * the app shell to show a "No coach found" dialog with a "Find coach" action.
 *
 * Backend messages (unchanged) start with "Link a coach before ..." (profile
 * fields, height, community position) or "Link a sponsor before ..."
 * (Community ID create).
 */
export const NO_COACH_EVENT = 'wv:no-coach';

const NO_COACH_MESSAGE_RE = /^link a (coach|sponsor) before/i;
// Transformation / testimonial submit errors (backend testimonials.service.js).
const NO_COACH_TESTIMONIAL_RE = /no coach or co-coach assigned|do not have a sponsor or co-coach assigned/i;

export function isNoCoachMessage(message) {
  const text = String(message || '').trim();
  return NO_COACH_MESSAGE_RE.test(text) || NO_COACH_TESTIMONIAL_RE.test(text);
}

/**
 * Call with an API error message before throwing it.
 * Dispatches the no-coach event when the message matches.
 */
export function notifyIfNoCoach(message) {
  if (!isNoCoachMessage(message)) return;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NO_COACH_EVENT));
}
