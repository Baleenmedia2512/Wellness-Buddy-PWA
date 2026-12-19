/**
 * backend/shared/lib/feature-flags.js
 *
 * Backend feature-flag registry per claude.md §3.5.
 *
 * Flag naming: `ff.<domain>.<feature-name>` (kebab-case after the
 * `ff.` prefix). Every flag MUST register:
 *   - `owner`           : GitHub handle responsible for removal.
 *   - `createdAt`       : ISO date the flag entered the codebase.
 *   - `removeBy`        : ISO date by which the flag MUST be removed
 *                         (90 days after full rollout per §3.5).
 *   - `description`     : one-line product intent.
 *   - `defaultEnabled`  : value when the env override is absent.
 *   - `minAppVersion`   : (optional) semver — when set, use
 *                         `isEnabledForAppVersion` so only clients at/above
 *                         this version get the new behaviour.
 *
 * Release rule (app version policy)
 *   New backend behaviour that older supported apps cannot handle MUST
 *   ship behind a flag default OFF. After the supporting AAB is live on
 *   Play Store, enable the flag and set minAppVersion (or
 *   FF_<FLAG>_MIN_APP_VERSION) to that build. Never enable such behaviour
 *   globally while older versions remain in the supported window.
 *   See backend/features/app-version/README.md.
 *
 * Runtime resolution
 *   `isEnabled(name)` reads `process.env.FF_<UPPER_SNAKE>` first; if the
 *   env var is `'true'` or `'false'` (case-insensitive) that wins;
 *   otherwise the registered `defaultEnabled` is returned. Reads are
 *   pure — no caching, no MySQL calls — so tests can flip the env
 *   var between cases without bookkeeping.
 *
 *   `isEnabledForAppVersion(name, clientVersion)` applies the global flag
 *   first, then the optional minAppVersion gate (fail closed when the
 *   gate is configured but clientVersion is missing/invalid).
 *
 * Stale-flag enforcement
 *   `findStaleFlags(now)` returns every registered flag whose `removeBy`
 *   date has passed. CI calls this in a guard script (per §15.2 row
 *   "Stale flags") to warn the team. Adding a flag without `removeBy`
 *   throws at registration time so unmaintainable flags can never land.
 */

import {
  isAtLeastVersion,
  parseSemver,
} from '../../features/app-version/domain/version.rules.js';

const REGISTRY = Object.create(null);

function envKeyFor(flagName) {
  // ff.diary-feed → FF_DIARY_FEED
  return `FF_${flagName.replace(/^ff\./, '').replace(/-/g, '_').toUpperCase()}`;
}

function minAppVersionEnvKeyFor(flagName, platform = null) {
  // ff.diary-feed → FF_DIARY_FEED_MIN_APP_VERSION
  // or with platform='android'|'ios' → FF_DIARY_FEED_MIN_ANDROID_VERSION / _MIN_IOS_VERSION
  const normalized = String(platform || '').trim().toLowerCase();
  if (normalized === 'android') return `${envKeyFor(flagName)}_MIN_ANDROID_VERSION`;
  if (normalized === 'ios') return `${envKeyFor(flagName)}_MIN_IOS_VERSION`;
  return `${envKeyFor(flagName)}_MIN_APP_VERSION`;
}

function registerFlag(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new Error('feature-flags: spec object required');
  }
  const {
    name, owner, createdAt, removeBy, description, defaultEnabled, minAppVersion,
  } = spec;
  if (!name || !/^ff\.[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error(`feature-flags: invalid flag name '${name}' (must match ff.<kebab-case>)`);
  }
  if (REGISTRY[name]) {
    throw new Error(`feature-flags: flag '${name}' already registered`);
  }
  if (!owner) throw new Error(`feature-flags: '${name}' missing owner`);
  if (!createdAt) throw new Error(`feature-flags: '${name}' missing createdAt`);
  if (!removeBy) throw new Error(`feature-flags: '${name}' missing removeBy`);
  if (!description) throw new Error(`feature-flags: '${name}' missing description`);
  if (typeof defaultEnabled !== 'boolean') {
    throw new Error(`feature-flags: '${name}' defaultEnabled must be boolean`);
  }
  for (const field of ['minAppVersion', 'minAndroidVersion', 'minIosVersion']) {
    const val = spec[field];
    if (val != null && val !== '' && !parseSemver(val)) {
      throw new Error(
        `feature-flags: '${name}' ${field} must be a semver string (got '${val}')`,
      );
    }
  }
  REGISTRY[name] = Object.freeze({ ...spec });
  return REGISTRY[name];
}

/**
 * Resolve a flag for the current request (global on/off only).
 * @param {string} name
 * @returns {boolean}
 */
export function isEnabled(name) {
  const spec = REGISTRY[name];
  if (!spec) {
    // Unknown flag → treat as OFF and surface loudly. Better to fail
    // closed than to leak a removed feature back on after the registry
    // entry was deleted.
    return false;
  }
  const envValue = process.env[envKeyFor(name)];
  if (envValue === 'true') return true;
  if (envValue === 'false') return false;
  if (typeof envValue === 'string') {
    const lower = envValue.toLowerCase();
    if (lower === 'true') return true;
    if (lower === 'false') return false;
  }
  return spec.defaultEnabled;
}

/**
 * Effective min app version for a flag (optionally scoped by platform):
 * platform env override → platform registry → global env override → global registry.
 * @param {string} name
 * @param {'android'|'ios'|'web'|string|null} [platform]
 * @returns {string|null}
 */
export function getMinAppVersion(name, platform = null) {
  const spec = REGISTRY[name];
  if (!spec) return null;

  const p = String(platform || '').trim().toLowerCase();
  if (p === 'android' || p === 'ios') {
    const platformEnvMin = process.env[minAppVersionEnvKeyFor(name, p)];
    if (platformEnvMin != null && String(platformEnvMin).trim() !== '') {
      const trimmed = String(platformEnvMin).trim();
      return parseSemver(trimmed) ? trimmed : null;
    }
    const specPlatformMin = p === 'android' ? spec.minAndroidVersion : spec.minIosVersion;
    if (specPlatformMin != null && String(specPlatformMin).trim() !== '') {
      return String(specPlatformMin).trim();
    }
  }

  const envMin = process.env[minAppVersionEnvKeyFor(name)];
  if (envMin != null && String(envMin).trim() !== '') {
    const trimmed = String(envMin).trim();
    return parseSemver(trimmed) ? trimmed : null;
  }
  if (spec.minAppVersion != null && String(spec.minAppVersion).trim() !== '') {
    return String(spec.minAppVersion).trim();
  }
  return null;
}

/**
 * Version-aware flag resolution for behaviour that older apps cannot handle.
 *
 * 1) if !isEnabled(name) → false
 * 2) if no minAppVersion configured → true (legacy / fully rolled-out flags)
 * 3) if clientVersion missing/invalid → false (fail closed)
 * 4) if clientVersion < minAppVersion → false
 * 5) else → true
 *
 * @param {string} name
 * @param {string|null|undefined} clientVersion
 * @param {'android'|'ios'|'web'|string|null} [platform]
 * @returns {boolean}
 */
export function isEnabledForAppVersion(name, clientVersion, platform = null) {
  if (!isEnabled(name)) return false;
  const minVersion = getMinAppVersion(name, platform);
  if (!minVersion) return true;
  const meets = isAtLeastVersion(clientVersion, minVersion);
  if (meets === null) return false;
  return meets === true;
}

/**
 * Test-only — peek at the registered spec. Production code MUST go
 * through `isEnabled` / `isEnabledForAppVersion`.
 */
export function getSpec(name) {
  return REGISTRY[name] || null;
}

/**
 * Returns every registered flag whose `removeBy` date is on/before
 * `now`. CI greps the count and warns when > 0.
 *
 * @param {Date} now
 * @returns {Array<{ name, removeBy, owner }>}
 */
export function findStaleFlags(now = new Date()) {
  const cutoff = now.getTime();
  return Object.values(REGISTRY)
    .filter((spec) => new Date(spec.removeBy).getTime() <= cutoff)
    .map(({ name, removeBy, owner }) => ({ name, removeBy, owner }));
}

/**
 * Test-only — wipe the registry between suites.
 * @internal
 */
export function __resetRegistry() {
  for (const key of Object.keys(REGISTRY)) {
    delete REGISTRY[key];
  }
}

/**
 * Test-only — register a flag after `__resetRegistry`.
 * @internal
 */
export function __registerFlag(spec) {
  return registerFlag(spec);
}

// ─── Registered flags ───────────────────────────────────────────────────────

registerFlag({
  name: 'ff.diary-feed',
  owner: '@principal-eng',
  createdAt: '2026-06-05',
  // 90 days after full rollout per claude.md §3.5. Adjust on
  // promotion-to-prod; never extend without an ADR amendment.
  removeBy: '2026-12-05',
  description: 'PR-B/PR-C of ADR-0003 — include `unknown` captures in the Diary list-entries read-model. When OFF, the endpoint behaves identically to the pre-Diary listAnalyses contract (food-only). When ON, the response also carries weight / education / watch / unknown rows for the same date.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.body-parameters-card',
  owner: '@principal-eng',
  createdAt: '2026-06-09',
  removeBy: '2026-09-30',
  description: 'ADR-0004 — Body Parameters Card share feature. Coach creates a styled card in Wellness Counselling, shares via WhatsApp. New members use the link to pre-fill setup wizard; existing members get silent profile override.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.diary-timeline',
  owner: '@diary-team',
  createdAt: '2026-06-18',
  // 90 days after full rollout per claude.md §3.5. Adjust on
  // promotion-to-prod; never extend without an ADR amendment.
  removeBy: '2026-12-31',
  description: 'Unified activity timeline layout in Diary: replaces stacked section-dashboards (NutritionDashboard / WeightDashboard / EducationDashboard + DiaryFeed(unknown)) with a single chronological DiaryFeed covering all entry kinds (food, weight, education, watch, unknown) for the selected IST day. Requires ff.diary-feed=ON. Toggle FF_DIARY_TIMELINE=false to revert to the stacked layout.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.testimonials',
  owner: '@testimonials-team',
  createdAt: '2026-07-06',
  removeBy: '2027-01-06',
  description: 'Before/after testimonial upload for members + coach OTP verification flow. Members upload photos + weights; coach receives email with OTP to verify. Coach dashboard shows team upload status.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.reports-module',
  owner: '@reports-team',
  createdAt: '2026-07-06',
  removeBy: '2026-12-31',
  description: 'Reports module: coach/upline analytics — Ideal Weight status report and Wellness Score Report (weights + persisted daily score + sponsor/coach). Tab visible only to coach/upline/admin/developer roles.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.wellness-score-sheet',
  owner: '@wellness-score-team',
  createdAt: '2026-07-08',
  removeBy: '2027-01-08',
  description: 'Wellness Score home tile, daily score API, admin Wellness Score Setup, and Wellness Score Report dashboard.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.ai-credits',
  owner: '@principal-eng',
  createdAt: '2026-07-27',
  removeBy: '2027-01-27',
  description: 'Boolean rollout for AI credit-based food analysis (Manual Entry AI Mode + Diary Retry AI). Numeric daily limit lives in ai_credits_config_table, not this flag.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.nutrition-knowledge',
  owner: '@nutrition-team',
  createdAt: '2026-07-30',
  removeBy: '2027-01-30',
  description: 'ADR-0005 — master nutrition knowledge base: search/resolve prefer approved master profiles, pass micros from AI history, draft candidates from successful AI, optional text enrich.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.consent-gate',
  owner: '@principal-eng',
  createdAt: '2026-07-31',
  removeBy: '2027-01-31',
  description: 'ADR-0006 — User Consent Form gate: require Agree before OTP/Google account creation; no team_table insert without consent; existing users blocked until accepted.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.good-habit',
  owner: '@principal-eng',
  createdAt: '2026-08-16',
  removeBy: '2027-02-16',
  description: 'ADR-0008 — Manual Log Good Habit tile: single photo. New good_habits_table; Diary kind good-habit; wellness-score good_habit_post. Does not change food logging or capture state machine.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.meal-builder',
  owner: '@nutrition-team',
  createdAt: '2026-08-22',
  removeBy: '2027-02-22',
  description: 'Meal Builder multi-add tray + bottom sheet + voice insert in SmartFoodSearchModal (replaces cart UX). Frontend-primary; backend flag for registry parity.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.r2-avatars',
  owner: '@principal-eng',
  createdAt: '2026-09-03',
  removeBy: '2027-03-03',
  description: 'ADR-0009 — store custom profile avatars in Cloudflare R2; /api/user/avatar 302s to R2. Kill switch; no-ops when R2 env is missing. Does not omit Base64 from GET /api/user/profile.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.r2-food-images',
  owner: '@principal-eng',
  createdAt: '2026-09-05',
  removeBy: '2027-03-05',
  description: 'ADR-0010 — store meal photos in Cloudflare R2 at ≤22 KB; meal-image 302s to R2. Kill switch; no-ops when R2 env is missing. Does not omit ImageBase64 from meal-image ?format=json.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.r2-activity-images',
  owner: '@principal-eng',
  createdAt: '2026-09-05',
  removeBy: '2027-03-05',
  description: 'ADR-0011 — store weight, education, and good-habit photos in Cloudflare R2 at ≤22 KB. Kill switch; no-ops when R2 env is missing. JSON image APIs still return Base64 (no 302).',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.r2-captures',
  owner: '@principal-eng',
  createdAt: '2026-09-05',
  removeBy: '2027-03-05',
  description: 'ADR-0012 — store capture photos once in Cloudflare R2; feature tables pointer to the same key. Kill switch; no-ops when R2 env is missing. Diary capture image 302s; format=json still returns Base64.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.r2-transformation-photos',
  owner: '@principal-eng',
  createdAt: '2026-09-22',
  removeBy: '2027-03-22',
  description: 'Dual-write Left/Centre/Right transformation_photos to R2 keys; keep base64 in JSONB for live apps. GET profile returns R2 URLs for app ≥3.5.1; older/missing get base64. Kill switch when R2 env missing.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.nav-page-access',
  owner: '@principal-eng',
  createdAt: '2026-09-17',
  removeBy: '2027-03-17',
  description: 'DB-driven main-nav page access by role (Customer/Sponsor/Admin/Developer). Matrix in nav_page_access_config_table; Admin Config editor. When OFF, all main tabs visible (legacy).',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.community-id-otp',
  owner: '@principal-eng',
  createdAt: '2026-09-18',
  removeBy: '2027-03-18',
  description: 'ADR-0013 — Profile Community ID create/co-sponsor requires 24h sponsor OTP. Kill switch; version routing (3.5.0+) skips immediate Community ID apply on profile save. Live 3.4.9 stays on legacy profile save.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.community-position-otp',
  owner: '@principal-eng',
  createdAt: '2026-11-11',
  removeBy: '2027-05-11',
  description: 'ADR-0016 — Profile Community Position sits under Community ID. Choosing a role emails a 24h code to the coach. Kill switch. Version routing: app 3.5.6+ skips immediate save on profile POST; older or missing versions still save the legacy list.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.height-change-otp',
  owner: '@principal-eng',
  createdAt: '2026-09-25',
  removeBy: '2027-03-25',
  description: 'Profile height: first save free; later changes need the coach (CoachId) to approve by email. Kill switch; version routing (3.5.0+) strips differing height on profile save.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.profile-change-sponsor-otp',
  owner: '@principal-eng',
  createdAt: '2026-11-24',
  removeBy: '2027-05-24',
  description: 'ADR-0018 — One coach OTP on Profile Save for gated fields (phone, height, health issues, community ID/position, intro, photo, etc.). 3.5.8: later changes only (first fill free). 3.5.9+: first fill and changes. Kill switch; missing version → legacy. Legacy apps keep per-field OTP.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.go-premium',
  owner: '@principal-eng',
  createdAt: '2026-10-28',
  removeBy: '2027-04-28',
  description: 'Profile Go Premium opens Cashfree checkout. Kill switch hides the row and the create-order API. Default OFF while Cashfree is under review.',
  defaultEnabled: false,
});
registerFlag({
  name: 'ff.create-event',
  owner: '@principal-eng',
  createdAt: '2026-10-30',
  removeBy: '2027-04-30',
  description: 'Create Event page: name, organizer, place, seating, plus update, delete, postpone, and cancel.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.wallet',
  owner: '@principal-eng',
  createdAt: '2026-10-30',
  removeBy: '2027-04-30',
  description: 'Unique per-user wallet. Cash-in after OTP emailed to a selected Wellness Valley person. Kill switch hides the Profile row and wallet APIs.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.coach-portfolio',
  owner: '@principal-eng',
  createdAt: '2026-11-03',
  removeBy: '2027-05-03',
  description: 'Coach Website portfolio form + public pages. Kill switch hides Paid Feature / portfolio APIs. Per-site ₹399/yr checkout is ff.portfolio-site-checkout.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.portfolio-site-checkout',
  owner: '@principal-eng',
  createdAt: '2026-11-20',
  removeBy: '2027-05-20',
  description: 'Emergency kill switch for Digital Portfolio Cashfree website slots (₹399/yr). OFF hides create/confirm site-order APIs only. Default OFF until Cashfree go-live. Not the Play activation path — version routing uses PORTFOLIO_SITE_SLOTS_MIN.',
  defaultEnabled: false,
});

registerFlag({
  name: 'ff.gbp-listing',
  owner: '@principal-eng',
  createdAt: '2026-11-12',
  removeBy: '2027-05-12',
  description: 'Google Maps Listing request: coach form + FTP media kit + ops email/admin queue. Kill switch hides nav, Profile queue, and GBP APIs. Default OFF until Digital Portfolio review is done.',
  defaultEnabled: false,
});

registerFlag({
  name: 'ff.field-collection',
  owner: '@principal-eng',
  createdAt: '2026-11-12',
  removeBy: '2027-05-12',
  description: 'Admin-configured profile fields. Community Position is first. Entry fields block; later fields follow skip count, ask interval, and a must-fill day. Role and community position decide who sees each field. Kill switch. Already released app bundles keep the previous onboarding screens.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.report-trial',
  owner: '@principal-eng',
  createdAt: '2026-11-05',
  removeBy: '2027-05-05',
  description: 'Reports stay open. Unpaid detail is hidden until a 14-day trial or Premium. Kill switch. Version routing: app 3.5.5+ is gated; older or missing versions keep the full report.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.events-trial',
  owner: '@principal-eng',
  createdAt: '2026-11-12',
  removeBy: '2027-05-12',
  description: 'Legacy Digital Portfolio gate for apps below PORTFOLIO_SITE_SLOTS_MIN. Shares Reports 14-day trial; Create Event/Check-in stay open. Apps at/above next-release site-slots min use per-site ₹399/yr credits instead. Kill switch.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.testimonial-upline-display-consent',
  owner: '@testimonials-team',
  createdAt: '2026-11-09',
  removeBy: '2027-05-09',
  description: 'Member website-display consent checkbox + OTP in the app. No longer gates the public coach website: What We Say / What We Do show coach-verified content for the coach, uplines and full downline regardless of this flag.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.activity-report-labels',
  owner: '@principal-eng',
  createdAt: '2026-12-07',
  removeBy: '2027-06-07',
  description: 'Activity Report Labels: coach/co-coach named member groups; report people = label ∩ Direct/Full. When ON, skips global Activity Report hide filtering (labels replace that model). Kill switch.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.repository',
  owner: '@principal-eng',
  createdAt: '2026-12-08',
  removeBy: '2027-06-08',
  description: 'Repository nav: shared materials list/download; admin upload free; coach/upline upload with Premium or shared free trial. Kill switch.',
  defaultEnabled: true,
});

registerFlag({
  name: 'ff.gauges',
  owner: '@principal-eng',
  createdAt: '2026-12-19',
  removeBy: '2027-06-19',
  description: 'Gauges nav: weekly Mon–Sun table of Invites / Day 1–3 / Registered per user. Only today is editable. Kill switch.',
  defaultEnabled: true,
});
