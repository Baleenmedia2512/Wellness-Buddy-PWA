/**
 * Client-side nav page access helpers (mirror backend navAccess.rules).
 * Fail-open when matrix is null/undefined (load failure / flag off).
 */

export const NAV_PAGE_KEYS = Object.freeze([
  'home',
  'events',
  'dashboard',
  'activity-report',
  'enrollment',
  'counselling',
  'physical-club',
  'testimonials',
  'reports',
  'create-event',
  'event-check-in',
  'paid-features',
  'map-business',
  'repository',
  'performance-monitor',
  'go-premium',
]);

export const MATRIX_ROLES = Object.freeze(['user', 'coach', 'system_admin', 'admin', 'developer']);

export const NAV_PAGE_LABELS = Object.freeze({
  home: 'Home',
  events: 'Events',
  dashboard: 'Diary',
  'activity-report': 'Activity',
  enrollment: 'Programmes',
  counselling: 'BCM',
  'physical-club': 'Club',
  testimonials: 'Transformation',
  reports: 'Reports',
  'create-event': 'Create Event',
  'event-check-in': 'Check-in',
  'paid-features': 'Paid Feature',
  'map-business': 'Google Map Business',
  repository: 'Library',
  'performance-monitor': 'Perf Monitor',
  'go-premium': 'Go Premium',
});

export const MATRIX_ROLE_LABELS = Object.freeze({
  user: 'Customer',
  coach: 'Sponsor',
  system_admin: 'System Admin',
  admin: 'Admin',
  developer: 'Developer',
});

const ALL_ON = Object.freeze(Object.fromEntries(NAV_PAGE_KEYS.map((k) => [k, true])));

/**
 * @param {Record<string, boolean>|null|undefined} pages
 * @param {string} pageKey
 * @returns {boolean}
 */
export function canAccessNavPage(pages, pageKey) {
  if (!NAV_PAGE_KEYS.includes(pageKey)) return false;
  // Fail-open until config loads
  if (pages == null) return true;
  // Older /api/nav-access/for-me payloads omit brand-new page keys.
  // Missing key ≠ explicit deny (explicit false still hides the tab).
  if (!Object.prototype.hasOwnProperty.call(pages, pageKey)) return true;
  return Boolean(pages[pageKey]);
}

/**
 * @param {Record<string, boolean>|null|undefined} pages
 * @returns {string[]}
 */
export function allowedNavPageKeys(pages) {
  if (pages == null) return [...NAV_PAGE_KEYS];
  return NAV_PAGE_KEYS.filter((k) => Boolean(pages[k]));
}

/**
 * Pick a safe fallback page when the requested target is denied.
 * Prefers home, then first allowed page, else home.
 *
 * @param {string} targetPage
 * @param {Record<string, boolean>|null|undefined} pages
 * @returns {string|null} null = allow target; string = redirect to that page
 */
export function resolveNavTargetOrFallback(targetPage, pages) {
  if (canAccessNavPage(pages, targetPage)) return null;
  if (canAccessNavPage(pages, 'home')) return 'home';
  const allowed = allowedNavPageKeys(pages);
  return allowed[0] || 'home';
}

/**
 * Role defaults for new page keys missing from a saved matrix.
 * Keep aligned with backend DEFAULT_NAV_ACCESS_MATRIX for `repository`
 * and `performance-monitor`.
 */
const ROLE_PAGE_DEFAULTS = Object.freeze({
  user: Object.freeze({ repository: false, 'performance-monitor': false }),
  coach: Object.freeze({ repository: false, 'performance-monitor': true }),
  system_admin: Object.freeze({ repository: false, 'performance-monitor': false }),
  admin: Object.freeze({ repository: true, 'performance-monitor': true }),
  developer: Object.freeze({ repository: true, 'performance-monitor': true }),
});

/**
 * Normalize admin matrix for editor state.
 * Known keys keep saved booleans. Keys omitted from an older save use the
 * role default (so Repository is on for Admin/Developer, not silently false).
 * @param {unknown} matrix
 * @returns {Record<string, Record<string, boolean>>}
 */
export function normalizeNavAccessMatrix(matrix) {
  const src = matrix && typeof matrix === 'object' && !Array.isArray(matrix) ? matrix : {};
  const out = {};
  for (const role of MATRIX_ROLES) {
    const roleSrc = src[role] && typeof src[role] === 'object' ? src[role] : {};
    const roleDefaults = ROLE_PAGE_DEFAULTS[role] || {};
    out[role] = {};
    for (const key of NAV_PAGE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(roleSrc, key)) {
        out[role][key] = Boolean(roleSrc[key]);
      } else if (Object.prototype.hasOwnProperty.call(roleDefaults, key)) {
        // New pages omitted from older saves (e.g. Repository) → role default.
        out[role][key] = Boolean(roleDefaults[key]);
      } else {
        out[role][key] = false;
      }
    }
  }
  return out;
}

export function allNavPagesAllowed() {
  return { ...ALL_ON };
}
