/**
 * Overlay live app profile intro onto the public portfolio view-model.
 * Name / photo are handled by SSR callers; this covers title + about.
 */
import { shortPublicText } from './public-copy.rules.js';

/**
 * @param {object} page
 * @param {{
 *   professionalTitle?: string|null,
 *   aboutMe?: string|null,
 *   instagram?: string|null,
 *   youtube?: string|null,
 *   linkedin?: string|null,
 * }|null} intro
 * @returns {object}
 */
export function applyLiveProfileToPublicPage(page, intro) {
  if (!page || !intro || typeof intro !== 'object') return page;

  const title = String(intro.professionalTitle || '').trim();
  if (title) page.title = title;

  const about = String(intro.aboutMe || '').trim();
  if (about) {
    page.background = shortPublicText(about, 360);
    // Clear stale mirrored uniqueApproach so pickAboutText never concatenates old + new About Me.
    page.uniqueApproach = '';
  }

  const instagram = String(intro.instagram || '').trim();
  const youtube = String(intro.youtube || '').trim();
  const linkedin = String(intro.linkedin || '').trim();
  if (instagram || youtube || linkedin) {
    page.social = { ...(page.social && typeof page.social === 'object' ? page.social : {}) };
    if (instagram) page.social.instagram = instagram;
    if (youtube) page.social.youtube = youtube;
    if (linkedin) page.social.linkedin = linkedin;
  }

  return page;
}
