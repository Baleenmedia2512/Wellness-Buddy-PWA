/**
 * Public coach portfolio website.
 * URL: /coach/<city>/<area>/<website-display-name>
 * Legacy: /coach/<city>/<name-area>
 * Example: /coach/chennai/adyar/priya-wellness
 *
 * Catch-all route so Next.js can serve city/area/name without conflicting
 * with a single-segment [slug] page.
 *
 * One-page template modules (FormJson → UI):
 *   Hero: profilePhoto, name, place, WhatsApp/Call/Map
 *   About: short coach background
 *   Programs: services.offerings (+ emoji)
 *   Photos: album cards → dark masonry gallery → lightbox prev/next
 *   What We Say: verified downline health videos (Team Transformation, cached)
 *   What We Do: verified downline before/after photos (Team Transformation, cached)
 *   Center strip + FAQ/Contact
 *
 * Editorial forest-green + cream paper. No Herbalife branding. No medical claims.
 */
import { useEffect, useRef, useState } from 'react';
import Head from 'next/head';
import { isEnabled } from '../../shared/lib/feature-flags.js';
import { getPrisma } from '../../shared/lib/prisma.js';
import * as submissionRepo from '../../features/coach-portfolio/data/submission.repo.js';
import {
  buildCoachPageFaqs,
  buildCoachPageJsonLd,
  buildCoachPageSeo,
  buildCoachVisibleHeading,
  buildGoogleMapsSearchUrl,
  canShowPublicPortfolio,
  mapsEmbedSrcFromLink,
  toPublicPortfolioPage,
} from '../../features/coach-portfolio/domain/public-page.rules.js';
import { isValidCoachSlug } from '../../features/coach-portfolio/domain/slug.rules.js';
import { getPublicTeamMediaForCoach } from '../../features/coach-portfolio/api/public-team-media.service.js';
import { emptyPublicTeamMedia } from '../../features/coach-portfolio/domain/public-team-media.rules.js';
import {
  getAppPortfolioHeroPhotoUrl,
  getAppWorkingClubForPortfolio,
} from '../../features/coach-portfolio/api/hydrate-from-app.service.js';
import { applyLiveClubToPublicPage } from '../../features/coach-portfolio/domain/applyLiveClubToPublicPage.js';
import { applyLiveProfileToPublicPage } from '../../features/coach-portfolio/domain/applyLiveProfileToPublicPage.js';
import { formatWorkingDaysLabel } from '../../features/coach-portfolio/domain/formatWorkingDaysLabel.js';
import * as publicRatingRepo from '../../features/coach-portfolio/data/public-rating.repo.js';
import * as entitlementsRepo from '../../features/coach-portfolio/data/site-entitlements.repo.js';
import { getProfileIntro } from '../../features/user/user.repository.js';
import { fetchCityVillage } from '../../shared/lib/reverseGeocode.js';
import { mileswebRedirectUrl } from '../../shared/lib/milesweb/objectKey.js';

/** Bare or embedded nutrition-centres keys → /uploads/... (MilesWeb Apache static). */
function centrePhotoPublicPath(value) {
  const s = String(value || '').trim();
  if (!s) return s;
  if (/^https?:\/\//i.test(s) || s.startsWith('data:')) return s;
  if (s.startsWith('/uploads/')) return s;
  if (s.startsWith('nutrition-centres/')) return `/uploads/${s}`;
  const at = s.indexOf('nutrition-centres/');
  if (at >= 0) return `/uploads/${s.slice(at).split('?')[0]}`;
  return mileswebRedirectUrl(s) || s;
}

function absoluteUrl(baseUrl, maybeUrl) {
  if (!maybeUrl) return null;
  if (/^https?:\/\//i.test(maybeUrl) || maybeUrl.startsWith('data:')) return maybeUrl;
  let path = centrePhotoPublicPath(maybeUrl);
  if (path.startsWith('/')) return `${baseUrl}${path}`;
  return path;
}

/** Last-chance: fix centre photo fields on the public page props before SSR. */
function sanitizeCentrePhotosOnPage(page) {
  if (!page || typeof page !== 'object') return page;
  if (page.entrancePhoto) page.entrancePhoto = centrePhotoPublicPath(page.entrancePhoto);
  if (page.nameBoardPhoto) page.nameBoardPhoto = centrePhotoPublicPath(page.nameBoardPhoto);
  if (Array.isArray(page.interiorPhotos)) {
    page.interiorPhotos = page.interiorPhotos.map(centrePhotoPublicPath).filter(Boolean);
  }
  if (Array.isArray(page.activityPhotos)) {
    page.activityPhotos = page.activityPhotos.map(centrePhotoPublicPath).filter(Boolean);
  }
  return page;
}

function whatsappHref(digits) {
  const raw = String(digits || '').replace(/\D/g, '');
  if (!raw) return null;
  // India 10-digit mobile → add country code for wa.me
  const intl = raw.length === 10 ? `91${raw}` : raw;
  return `https://wa.me/${intl}`;
}

const DEFAULT_BOOK_NOTE = 'I would like to consult for my weight loss programme';
const BOOK_NOTE_PLACEHOLDER = `e.g. ${DEFAULT_BOOK_NOTE}`;

/**
 * About me is stored in background; uniqueApproach is often mirrored for API
 * compatibility — never paste the same copy twice on the public page.
 */
function pickAboutText(background, uniqueApproach) {
  const a = String(background || '').trim();
  const b = String(uniqueApproach || '').trim();
  if (!a) return b;
  if (!b) return a;
  if (a === b) return a;
  if (a.includes(b) || b.includes(a)) return a.length >= b.length ? a : b;
  return `${a} ${b}`.trim();
}

function telHref(phone) {
  if (!phone) return null;
  return `tel:${String(phone).replace(/[^\d+]/g, '')}`;
}

function firstName(displayName) {
  const parts = String(displayName || '').trim().split(/\s+/);
  return parts[0] || displayName || 'Coach';
}

function nameInitials(displayName) {
  const parts = String(displayName || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'W';
  const a = parts[0][0] || '';
  const b = (parts[1] || parts[0])[0] || '';
  return `${a}${b}`.toUpperCase();
}

const STAR_PATH = 'M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8 6.2 20.3l1.1-6.4L2.6 9.3l6.5-.9L12 2.5z';

/** 5 stars with fractional fill (e.g. 4.7 → four full + partial fifth). No review text. */
function FractionalStars({ value, size = 18 }) {
  const v = Math.min(5, Math.max(0, Number(value) || 0));
  const px = Number(size) || 18;
  return (
    <span className="biz-stars" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.min(1, Math.max(0, v - i));
        return (
          <span key={i} className="biz-star" style={{ width: px, height: px }}>
            <svg className="biz-star-base" viewBox="0 0 24 24" width={px} height={px} aria-hidden="true">
              <path fill="currentColor" d={STAR_PATH} />
            </svg>
            {fill > 0 ? (
              <span className="biz-star-clip" style={{ width: `${fill * 100}%` }}>
                <svg className="biz-star-fill" viewBox="0 0 24 24" width={px} height={px} aria-hidden="true">
                  <path fill="currentColor" d={STAR_PATH} />
                </svg>
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

/** Clickable 1–5 stars for visitors (no comments). */
function RateCoachStars({
  value = 0,
  disabled = false,
  onRate,
}) {
  const [hover, setHover] = useState(0);
  const shown = hover || value || 0;
  return (
    <div
      className="hero-rate-stars"
      role="group"
      aria-label="Rate this coach"
      onMouseLeave={() => setHover(0)}
    >
      {[1, 2, 3, 4, 5].map((star) => {
        const filled = shown >= star;
        return (
          <button
            key={star}
            type="button"
            className={`hero-rate-star${filled ? ' is-filled' : ''}`}
            disabled={disabled}
            aria-label={`${star} star${star === 1 ? '' : 's'}`}
            aria-pressed={value === star}
            onMouseEnter={() => setHover(star)}
            onFocus={() => setHover(star)}
            onBlur={() => setHover(0)}
            onClick={() => {
              if (disabled || typeof onRate !== 'function') return;
              onRate(star);
            }}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d={STAR_PATH} />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

export async function getServerSideProps({ params, req }) {
  const rawParts = Array.isArray(params?.slug)
    ? params.slug.map((p) => String(p || '').trim()).filter(Boolean)
    : String(params?.slug || '').trim().split('/').filter(Boolean);
  const parts = rawParts.map((p) => p.toLowerCase());

  // Old HTML used relative src="nutrition-centres/...". Browsers request
  // /coach/city/area/nutrition-centres/... which Passenger sends to Node.
  // .htaccess cannot override Passenger — redirect here to Apache /uploads.
  const nutritionIdx = parts.indexOf('nutrition-centres');
  if (nutritionIdx >= 0) {
    const key = rawParts.slice(nutritionIdx).join('/');
    if (/^nutrition-centres\/\d+\//i.test(key)) {
      return {
        redirect: {
          destination: `/uploads/${key}`,
          permanent: false,
        },
      };
    }
  }

  const proto = req.headers['x-forwarded-proto'] || (req.socket?.encrypted ? 'https' : 'http');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const baseUrl = `${proto}://${host}`;

  if (!isEnabled('ff.coach-portfolio') || parts.length === 0) {
    return { notFound: true };
  }

  // Legacy single segment → redirect to stored /coach/... path when possible
  if (parts.length === 1) {
    const leaf = parts[0];
    if (!isValidCoachSlug(leaf)) return { notFound: true };
    try {
      await submissionRepo.findSubmissionByUserId(0);
      const rows = await getPrisma().$queryRawUnsafe(
        `SELECT PublicSlug AS publicSlug
         FROM coach_portfolio_submissions_table
         WHERE IsPublished = 1 AND PublicSlug LIKE ?
         ORDER BY UpdatedAt DESC
         LIMIT 1`,
        `%/${leaf}`,
      );
      const publicSlug = Array.isArray(rows) && rows[0]?.publicSlug
        ? String(rows[0].publicSlug)
        : null;
      if (publicSlug && publicSlug.includes('/')) {
        return {
          redirect: {
            destination: `/coach/${publicSlug}`,
            permanent: false,
          },
        };
      }
    } catch {
      return { notFound: true };
    }
    return { notFound: true };
  }

  // v2: city/area/display-name · v1 legacy: city/name-area
  if (
    (parts.length !== 2 && parts.length !== 3)
    || !parts.every((p) => isValidCoachSlug(p))
  ) {
    return { notFound: true };
  }

  let row = null;
  try {
    row = await submissionRepo.findPublishedBySlugParts(parts);
  } catch {
    return { notFound: true };
  }

  if (!row || !canShowPublicPortfolio(row)) {
    return { notFound: true };
  }

  // Site-slot entitlements: if this submission has any paid rows, require an active year.
  // Legacy published sites with zero entitlement rows stay visible (§5.1).
  try {
    if (row.id != null) {
      const entRows = await entitlementsRepo.listEntitlementsBySubmissionId(row.id);
      if (entRows.length > 0) {
        const active = await entitlementsRepo.isSubmissionActive(row.id);
        if (!active) return { notFound: true };
      }
    }
  } catch {
    /* entitlement lookup best-effort — do not hide legacy sites on infra blip */
  }

  const page = toPublicPortfolioPage(row);
  const pathSlug = page.slug || parts.join('/');
  let teamMedia = emptyPublicTeamMedia();
  try {
    teamMedia = await getPublicTeamMediaForCoach(row.userId);
    // What We Say: coach + uplines first; downline shuffled per request.
    // What We Do: keep API order (|weight change| desc — collage/manual only).
    teamMedia = {
      ...teamMedia,
      whatWeSay: orderPublicMedia(teamMedia.whatWeSay),
      whatWeDo: Array.isArray(teamMedia.whatWeDo) ? teamMedia.whatWeDo : [],
    };
  } catch {
    teamMedia = emptyPublicTeamMedia();
  }
  // Prefer a sharp live face for the hero (Google HD when available).
  try {
    const appPhoto = await getAppPortfolioHeroPhotoUrl(row.userId);
    if (appPhoto) page.profilePhoto = appPhoto;
  } catch {
    /* keep FormJson photo if profile lookup fails */
  }

  // Live app intro: title + about (name already wins in toPublicPortfolioPage).
  try {
    const intro = await getProfileIntro(row.userId);
    applyLiveProfileToPublicPage(page, intro);
  } catch {
    /* keep FormJson title/about */
  }

  // Map: only the submission's linked club — never the owner's primary club fallback.
  // Freestyle (CenterId NULL) keeps FormJson City/Area and must not show Demo center 1.
  let hasClub = false;
  page.geoLatitude = null;
  page.geoLongitude = null;
  const linkedCenterId = row.centerId != null ? Number(row.centerId) : null;
  try {
    if (Number.isFinite(linkedCenterId) && linkedCenterId > 0) {
      const club = await getAppWorkingClubForPortfolio(row.userId, linkedCenterId);
      hasClub = Boolean(club?.hasClub)
        && Number(club.centerId) === linkedCenterId;
      if (hasClub) {
        page.locality = '';
        page.city = '';
        page.address = club.centerName || '';
        const lat = Number(club.latitude);
        const lng = Number(club.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          try {
            const place = await fetchCityVillage(lat, lng);
            const locality = String(place?.village || '').trim();
            const city = String(place?.city || '').trim();
            const label = [locality, city].filter(Boolean).join(', ');
            applyLiveClubToPublicPage(page, {
              ...club,
              locality,
              city,
              address: label || club.centerName || '',
            });
          } catch {
            applyLiveClubToPublicPage(page, {
              ...club,
              locality: '',
              city: '',
              address: club.centerName || '',
            });
          }
        } else {
          applyLiveClubToPublicPage(page, {
            ...club,
            locality: '',
            city: '',
            address: club.centerName || '',
          });
        }
      }
    }
    if (!hasClub) {
      page.centerName = '';
      // Keep FormJson city/area (SEO + freestyle place); map searches that query.
      const placeLabel = [page.locality, page.city].filter(Boolean).join(', ');
      page.address = placeLabel || '';
      page.mapsLink = buildGoogleMapsSearchUrl({
        locality: page.locality,
        city: page.city,
        address: page.address,
      });
    }
  } catch {
    hasClub = false;
    page.centerName = '';
    page.geoLatitude = null;
    page.geoLongitude = null;
    const placeLabel = [page.locality, page.city].filter(Boolean).join(', ');
    page.address = placeLabel || '';
    page.mapsLink = buildGoogleMapsSearchUrl({
      locality: page.locality,
      city: page.city,
      address: page.address,
    });
  }

  // Refresh SEO after live club place resolve (city/area may change from GPS).
  const seo = buildCoachPageSeo({
    displayName: page.displayName,
    title: page.title,
    city: page.city,
    locality: page.locality,
    centerName: page.centerName,
    offerings: page.offerings,
  });
  page.seoTitle = seo.seoTitle;
  page.seoDescription = seo.seoDescription;
  page.seoKeywords = seo.seoKeywords;

  let publicRating = null;
  try {
    publicRating = await publicRatingRepo.getPublicRatingSummary(row.id);
  } catch {
    publicRating = null;
  }

  sanitizeCentrePhotosOnPage(page);

  return {
    props: {
      page,
      coachUserId: Number(row.userId) || null,
      hasClub,
      teamMedia,
      publicRating,
      publicSlug: pathSlug,
      baseUrl,
      pageUrl: `${baseUrl}/coach/${pathSlug}`,
    },
  };
}

function Section({ id, title, eyebrow, children }) {
  if (!children) return null;
  return (
    <section id={id} className="section">
      {eyebrow ? <p className="section-eyebrow">{eyebrow}</p> : null}
      <h2>{title}</h2>
      <div className="section-body">{children}</div>
    </section>
  );
}

function uniqueMediaUrls(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const src = item?.src;
    if (!src || seen.has(src)) continue;
    seen.add(src);
    out.push(item);
  }
  return out;
}

function chunkTiles(items, size) {
  const out = [];
  for (let i = 0; i < (items || []).length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function GalleryTile({ tile, shape, onOpenVideo, onOpenPhoto }) {
  if (!tile) return null;
  const isVideo = tile.type === 'video';
  return (
    <button
      type="button"
      className={`gallery-tile ${shape}${isVideo ? ' is-video' : ''}`}
      onClick={() => {
        if (isVideo) onOpenVideo(tile);
        else onOpenPhoto();
      }}
    >
      {isVideo ? (
        <video
          className="gallery-tile-video"
          src={tile.src}
          muted
          playsInline
          preload="metadata"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={tile.cover || tile.src} alt={tile.label || ''} loading="lazy" />
      )}
      {isVideo ? (
        <span className="photo-album-play" aria-hidden="true">▶</span>
      ) : null}
    </button>
  );
}

/** Fisher–Yates copy shuffle for public media front order. */
/** Owner first, then uplines (as ordered by the service), then shuffled downline. */
function orderPublicMedia(items) {
  const list = Array.isArray(items) ? items : [];
  const owner = list.filter((item) => item?.band === 'owner');
  const uplines = list.filter((item) => item?.band === 'upline');
  const downline = list.filter((item) => item?.band !== 'owner' && item?.band !== 'upline');
  return [...owner, ...uplines, ...shuffleCopy(downline)];
}

function shuffleCopy(items) {
  const arr = Array.isArray(items) ? [...items] : [];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/** Max tiles in the homepage gallery strip (full set opens in the lightbox). */
const GALLERY_PREVIEW_MAX = 12;

/**
 * Scrollable carousel: every item is rendered in a swipeable (scroll-snap) track.
 * Items per view (`mobileSize` below 720px, `desktopSize` above) is pure CSS
 * (`--pv-m` / `--pv-d`), so the layout is correct on first paint and still
 * swipeable if client JS has not hydrated. Arrows (only when there is more to
 * scroll at that breakpoint) move one page and wrap around at the ends.
 */
function MediaCarousel({
  items,
  mobileSize = 1,
  desktopSize = 2,
  tone = 'light',
  label,
  renderItem,
}) {
  const trackRef = useRef(null);
  const total = Array.isArray(items) ? items.length : 0;
  const perViewMobile = Math.max(1, Math.min(Number(mobileSize) || 1, total));
  const perViewDesktop = Math.max(1, Math.min(Number(desktopSize) || 1, total));
  const hideArrowsMobile = total <= (Number(mobileSize) || 1);
  const hideArrowsDesktop = total <= (Number(desktopSize) || 1);
  const showArrows = !(hideArrowsMobile && hideArrowsDesktop);

  const scrollPage = (direction) => {
    const el = trackRef.current;
    if (!el) return;
    const maxLeft = el.scrollWidth - el.clientWidth;
    const atEnd = el.scrollLeft >= maxLeft - 4;
    const atStart = el.scrollLeft <= 4;
    if (direction > 0 && atEnd) {
      el.scrollTo({ left: 0, behavior: 'smooth' });
    } else if (direction < 0 && atStart) {
      el.scrollTo({ left: maxLeft, behavior: 'smooth' });
    } else {
      el.scrollBy({ left: direction * el.clientWidth, behavior: 'smooth' });
    }
  };
  const stepPrev = () => scrollPage(-1);
  const stepNext = () => scrollPage(1);

  if (!total) return null;

  return (
    <div
      className={`media-carousel media-carousel-${tone}${hideArrowsMobile ? ' no-arrows' : ''}${hideArrowsDesktop ? ' no-arrows-desktop' : ''}`}
    >
      {showArrows ? (
        <button
          type="button"
          className="media-carousel-btn"
          onClick={stepPrev}
          aria-label={`Previous ${label}`}
        >
          ‹
        </button>
      ) : null}
      <div
        className="media-carousel-track"
        ref={trackRef}
        style={{ '--pv-m': perViewMobile, '--pv-d': perViewDesktop }}
      >
        {items.map((item, idx) => renderItem(item, idx))}
      </div>
      {showArrows ? (
        <button
          type="button"
          className="media-carousel-btn"
          onClick={stepNext}
          aria-label={`Next ${label}`}
        >
          ›
        </button>
      ) : null}
    </div>
  );
}

export default function CoachPortfolioPage({
  page,
  coachUserId = null,
  hasClub: hasClubProp = false,
  teamMedia = null,
  publicRating: publicRatingProp = null,
  publicSlug = '',
  baseUrl,
  pageUrl,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [heroRating, setHeroRating] = useState(
    publicRatingProp && publicRatingProp.count > 0 ? publicRatingProp : null,
  );
  const [myRating, setMyRating] = useState(0);
  const [hasRated, setHasRated] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingNote, setRatingNote] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const [lightboxItems, setLightboxItems] = useState([]);
  const [videoSrc, setVideoSrc] = useState(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [activeAlbumId, setActiveAlbumId] = useState('all');
  const [faqOpen, setFaqOpen] = useState(0);
  const [bookOpen, setBookOpen] = useState(false);
  const [lbDataByDays, setLbDataByDays] = useState({});
  const [lbDays, setLbDays] = useState(1);

  const wellnessTop10 = lbDataByDays[lbDays]?.wellness || [];
  const weightLossTop10 = lbDataByDays[lbDays]?.weightLoss || [];
  const lbLoaded = Boolean(lbDataByDays[1] || lbDataByDays[10]);

  useEffect(() => {
    if (!coachUserId) return;
    let cancelled = false;
    const storageKey = `wv_coach_lb_v1_${coachUserId}`;
    try {
      const cached = window.sessionStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && typeof parsed === 'object') setLbDataByDays(parsed);
      }
    } catch { /* ignore storage errors */ }

    const fetchOne = async (days, retries = 1) => {
      const qs = `userId=${encodeURIComponent(coachUserId)}&topN=10&days=${days}`;
      const run = () => Promise.all([
        fetch(`/api/leaderboard/get-wellness-score-leaderboard?${qs}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch(`/api/leaderboard/get-global-leaderboard?${qs}`, { cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      let [wRes, lRes] = await run();
      if (!cancelled && retries > 0 && (!wRes?.success || !lRes?.success)) {
        await new Promise((res) => setTimeout(res, 1200));
        if (!cancelled) [wRes, lRes] = await run();
      }
      if (cancelled) return;
      setLbDataByDays((prev) => {
        const next = {
          ...prev,
          [days]: {
            wellness: Array.isArray(wRes?.data) ? wRes.data.slice(0, 10) : (prev[days]?.wellness || []),
            weightLoss: Array.isArray(lRes?.data) ? lRes.data.slice(0, 10) : (prev[days]?.weightLoss || []),
          },
        };
        try {
          window.sessionStorage.setItem(storageKey, JSON.stringify(next));
        } catch { /* ignore quota errors */ }
        return next;
      });
    };

    fetchOne(1, 1).finally(() => {
      if (cancelled) return;
      // Prefetch Last 10 Days in the background so switching tabs is instant.
      void fetchOne(10, 1);
    });
    return () => { cancelled = true; };
  }, [coachUserId]);
  const [bookName, setBookName] = useState('');
  const [bookPhone, setBookPhone] = useState('');
  const [bookNote, setBookNote] = useState('');
  const [bookBusy, setBookBusy] = useState(false);
  const [bookDone, setBookDone] = useState(false);
  const [bookError, setBookError] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const touchStartX = useRef(null);
  const photo = absoluteUrl(baseUrl, page.profilePhoto);
  const aboutPhoto = photo
    || absoluteUrl(baseUrl, (page.activityPhotos || [])[0])
    || absoluteUrl(baseUrl, (page.interiorPhotos || [])[0]);
  const logo = absoluteUrl(baseUrl, page.logo);
  // Same mark as the mobile app Header (icon only, transparent bg — no baked text / white card).
  const brandLogoUrl = baseUrl
    ? `${baseUrl}/wellness-valley-icon.png`
    : '/wellness-valley-icon.png';
  const brandMarkUrl = baseUrl
    ? `${baseUrl}/wellness-valley-mark.png`
    : '/wellness-valley-mark.png';
  const ogImage = photo || logo || brandLogoUrl;
  const wa = whatsappHref(page.whatsapp);
  const call = telHref(page.phone);
  const heroName = firstName(page.displayName);
  const placeShort = [page.locality, page.city].filter(Boolean).join(', ');
  // Hero pin: strip bureaucratic Ward/Zone noise so mobile stays one line.
  const heroPlace = (() => {
    let locality = String(page.locality || '').trim();
    const city = String(page.city || '').trim();
    locality = locality
      .replace(/\bWard\s*\d+\b[, ]*/gi, '')
      .replace(/\bZone\s*\d+\b[, ]*/gi, '')
      .replace(/^[,.\s]+|[,.\s]+$/g, '')
      .trim();
    return [locality, city].filter(Boolean).join(', ') || city || placeShort || null;
  })();
  const ratingStorageKey = `wv_coach_rated:${String(publicSlug || page?.slug || '').trim().toLowerCase()}`;
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ratingStorageKey);
      if (saved) {
        setHasRated(true);
        const n = Number(saved);
        if (Number.isFinite(n) && n >= 1 && n <= 5) setMyRating(n);
      }
    } catch {
      /* storage unavailable */
    }
  }, [ratingStorageKey]);

  const submitPublicRating = async (stars) => {
    const slug = String(publicSlug || page?.slug || '').trim();
    if (!slug || ratingBusy) return;
    if (hasRated) {
      setRatingNote('Already rated');
      return;
    }
    setRatingBusy(true);
    setRatingNote('');
    setMyRating(stars);
    try {
      const res = await fetch('/api/coach-portfolio/public-rating', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ publicSlug: slug, rating: stars }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.status === 409) {
        setHasRated(true);
        try { window.localStorage.setItem(ratingStorageKey, String(stars)); } catch { /* ignore */ }
        setRatingNote(json?.message || 'Already rated');
        return;
      }
      if (!res.ok || !json?.ok) {
        throw new Error(json?.message || 'Could not save rating');
      }
      const summary = json?.data?.summary || null;
      if (summary && summary.count > 0) setHeroRating(summary);
      setHasRated(true);
      try { window.localStorage.setItem(ratingStorageKey, String(stars)); } catch { /* ignore */ }
      setRatingNote('Thanks for your rating');
    } catch (err) {
      setRatingNote(err?.message || 'Could not save rating');
    } finally {
      setRatingBusy(false);
    }
  };

  const hasGallery = Boolean(
    page.entrancePhoto
    || page.nameBoardPhoto
    || (page.interiorPhotos || []).length
    || (page.activityPhotos || []).length,
  );
  const hasTransformations = Array.isArray(page.transformations) && page.transformations.length > 0;
  const whatWeSay = Array.isArray(teamMedia?.whatWeSay) ? teamMedia.whatWeSay : [];
  const whatWeDo = Array.isArray(teamMedia?.whatWeDo) ? teamMedia.whatWeDo : [];
  // Temporarily hidden — restore to `whatWeSay.length > 0` to re-enable What We Say.
  const hasWhatWeSay = false;
  const hasWhatWeDo = whatWeDo.length > 0;
  // Always coach profile name in hero (even when a centre is linked).
  const bizTitle = buildCoachVisibleHeading(page);
  const introVideoSrcs = uniqueMediaUrls(
    (Array.isArray(page.introVideos) && page.introVideos.length
      ? page.introVideos
      : (page.introVideoUrl ? [page.introVideoUrl] : [])
    )
      .map((u) => absoluteUrl(baseUrl, u))
      .filter(Boolean)
      .map((src) => ({ src })),
  ).map((item) => item.src);
  const introVideoSrc = introVideoSrcs[0] || null;
  const hasMedia = hasGallery || introVideoSrcs.length > 0 || hasTransformations;
  const basedIn = placeShort || page.city || null;
  const heroTag = page.title || 'Professional Wellness Coach';
  const aboutText = pickAboutText(page.background, page.uniqueApproach)
    || String(page.qualifications || '').trim()
    || [
      page.displayName || heroName,
      'is a',
      heroTag,
      basedIn ? `based in ${basedIn}` : null,
      page.yearsExperience ? `with ${page.yearsExperience} of experience` : null,
    ].filter(Boolean).join(' ') + '.';
  const hasAbout = Boolean(aboutText);
  const rawHeroBlurb = String(page.highlight || page.background || page.uniqueApproach || '').trim();
  const heroBlurb = rawHeroBlurb
    ? (rawHeroBlurb.length > 88
      ? `${rawHeroBlurb.slice(0, 85).replace(/\s+\S*$/, '').trim()}…`
      : rawHeroBlurb)
    : '';
  const showHeroTag = heroTag
    && heroTag.toLowerCase() !== 'wellness coach';
  const navItems = [
    { href: '#top', label: 'Home' },
    hasAbout ? { href: '#about', label: 'About' } : null,
    (page.offeringCards || []).length ? { href: '#services', label: 'Services' } : null,
    hasMedia ? { href: '#gallery', label: 'Gallery' } : null,
    { href: '#faq', label: 'FAQ' },
    { href: '#contact', label: 'Contact' },
  ].filter(Boolean);

  const FAQS = buildCoachPageFaqs(page, { heroName, basedIn });
  const placeAlt = [page.locality, page.city].filter(Boolean).join(', ');
  const profileAlt = [page.fullName || page.displayName || heroName, placeAlt]
    .filter(Boolean)
    .join(' — ') || 'Wellness Coach';

  const trustItems = [
    { title: 'Personalized Guidance', line: 'Plans that fit your day', icon: '🌿' },
    { title: 'Trusted Support', line: 'Kind, clear check-ins', icon: '💚' },
    { title: 'Holistic Approach', line: 'Food, movement, habits', icon: '🪷' },
  ];
  const resetBookForm = () => {
    setBookName('');
    setBookPhone('');
    setBookNote('');
    setBookBusy(false);
    setBookDone(false);
    setBookError('');
  };

  const openBook = () => {
    resetBookForm();
    setBookOpen(true);
  };

  const closeBook = () => {
    setBookOpen(false);
    resetBookForm();
  };

  const submitBookConsultation = async (e) => {
    e.preventDefault();
    if (bookBusy || bookDone) return;
    const slug = String(publicSlug || page?.slug || '').trim();
    const name = bookName.trim();
    const phone = bookPhone.trim();
    const note = bookNote.trim() || DEFAULT_BOOK_NOTE;
    if (!slug || !name || !phone) return;
    setBookBusy(true);
    setBookError('');
    try {
      const res = await fetch('/api/coach-portfolio/book-consultation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ publicSlug: slug, name, phone, note }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.ok) {
        throw new Error(json?.message || 'Could not send your request');
      }
      setBookDone(true);
      setBookName('');
      setBookPhone('');
      setBookNote('');
    } catch (err) {
      setBookError(err?.message || 'Could not send your request');
    } finally {
      setBookBusy(false);
    }
  };

  // yearsExperience / title / about copy are FormJson-only — reflect the CMS form.
  const coachTitle = String(page.title || '').trim();
  const coachDisplayName = String(page.displayName || page.fullName || heroName || '').trim() || 'Coach';

  const getSharePayload = () => {
    const url = String(pageUrl || (typeof window !== 'undefined' ? window.location.href : '')).trim();
    const title = String(page.seoTitle || coachDisplayName || 'Wellness Valley').trim();
    const text = `${title}\n${url}`.trim();
    return { url, title, text };
  };

  const openShareSheet = () => {
    setShareNote('');
    setShareOpen(true);
  };

  const closeShareSheet = () => {
    setShareOpen(false);
    setShareNote('');
  };

  const copyShareLink = async () => {
    const { url } = getSharePayload();
    if (!url) return false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        return true;
      }
    } catch {
      // fall through
    }
    try {
      if (typeof document === 'undefined') return false;
      const input = document.createElement('input');
      input.value = url;
      input.setAttribute('readonly', '');
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(input);
      return ok;
    } catch {
      return false;
    }
  };

  const shareVia = async (channel) => {
    const { url, title, text } = getSharePayload();
    if (!url) return;

    if (channel === 'whatsapp') {
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
      closeShareSheet();
      return;
    }
    if (channel === 'facebook') {
      window.open(
        `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
        '_blank',
        'noopener,noreferrer',
      );
      closeShareSheet();
      return;
    }
    if (channel === 'telegram') {
      window.open(
        `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(title)}`,
        '_blank',
        'noopener,noreferrer',
      );
      closeShareSheet();
      return;
    }
    if (channel === 'sms') {
      window.location.href = `sms:?&body=${encodeURIComponent(text)}`;
      closeShareSheet();
      return;
    }
    if (channel === 'instagram') {
      const copied = await copyShareLink();
      setShareNote(copied
        ? 'Link copied — open Instagram and paste it in a message or story.'
        : 'Copy the page link, then paste it in Instagram.');
      return;
    }
    if (channel === 'copy') {
      const copied = await copyShareLink();
      setShareNote(copied ? 'Link copied' : 'Could not copy the link');
      return;
    }
    if (channel === 'more') {
      try {
        if (typeof navigator !== 'undefined' && navigator.share) {
          await navigator.share({ title, url, text: title });
          closeShareSheet();
          return;
        }
      } catch {
        // cancelled or unsupported
      }
      const copied = await copyShareLink();
      setShareNote(copied ? 'Link copied' : 'Could not share from this browser');
    }
  };
  // Hero dashed line = form Professional Title (Other → professionalTitleOther via page.title).
  const heroRoleLabel = coachTitle || 'Wellness Coach';
  const aboutKicker = coachTitle || 'Wellness Coach';
  // About copy = Profile About me; years = Profile Date of joining (hydrated).
  const yearsLine = String(page.yearsExperience || '').trim();
  const aboutBullets = [
    yearsLine
      ? (/experience/i.test(yearsLine) ? yearsLine : `${yearsLine} of experience`)
      : null,
    page.qualifications || null,
    page.languages?.length ? `Languages: ${page.languages.slice(0, 3).join(', ')}` : null,
  ].filter(Boolean).slice(0, 3);

  const social = page.social || {};
  // Club → GPS mapsLink; freestyle → City/Area search mapsLink (set in getServerSideProps).
  const hasClub = Boolean(hasClubProp);
  const mapsLink = String(page.mapsLink || '').trim();
  const mapsEmbedSrc = mapsEmbedSrcFromLink(mapsLink);
  const showMap = Boolean(mapsEmbedSrc);
  // Use coach name in hero lead (centre code/name can look like RS02E02 on public pages).
  const heroSupport = page.highlight
    || [
      'Get personalized wellness guidance from',
      coachDisplayName,
      basedIn ? `at ${basedIn}` : null,
      '— Simple Habits, Clear Support, Lasting Results.',
    ].filter(Boolean).join(' ');
  const closeMenu = () => setMenuOpen(false);

  const entranceItems = uniqueMediaUrls([
    page.entrancePhoto
      ? { src: absoluteUrl(baseUrl, page.entrancePhoto), label: 'Entrance' }
      : null,
    page.nameBoardPhoto
      ? { src: absoluteUrl(baseUrl, page.nameBoardPhoto), label: 'Name board' }
      : null,
  ].filter((item) => item?.src));

  const interiorItems = uniqueMediaUrls(
    (page.interiorPhotos || []).map((u, i) => ({
      src: absoluteUrl(baseUrl, u),
      label: (page.interiorPhotos || []).length > 1 ? `Interior ${i + 1}` : 'Interior',
    })),
  );

  const activityItems = uniqueMediaUrls(
    (page.activityPhotos || []).map((u, i) => ({
      src: absoluteUrl(baseUrl, u),
      label: (page.activityPhotos || []).length > 1 ? `Activity ${i + 1}` : 'Activity',
    })),
  );

  const gallery = uniqueMediaUrls([
    ...entranceItems,
    ...interiorItems,
    ...activityItems,
  ]);

  const transformItems = uniqueMediaUrls(
    (page.transformations || []).flatMap((t, idx) => {
      const label = t.label || `Result ${idx + 1}`;
      return [
        t.beforePhotoUrl
          ? { src: absoluteUrl(baseUrl, t.beforePhotoUrl), label: `${label} · Before` }
          : null,
        t.afterPhotoUrl
          ? { src: absoluteUrl(baseUrl, t.afterPhotoUrl), label: `${label} · After` }
          : null,
      ];
    }),
  );

  const allViewerItems = uniqueMediaUrls([...gallery, ...transformItems]);

  const videoTiles = introVideoSrcs.map((src, i) => ({
    id: `intro-video-${i}`,
    type: 'video',
    // Use the video URL itself so the tile shows a real frame (not a stretched profile photo).
    src: src.includes('#') ? src : `${src}#t=0.1`,
    cover: null,
    label: introVideoSrcs.length > 1 ? `Intro video ${i + 1}` : 'Intro video',
  }));
  const videoTile = videoTiles[0] || null;

  const toPhotoTiles = (items) => (items || []).map((item, i) => ({
    id: `photo-${item.src.slice(0, 24)}-${i}`,
    type: 'photo',
    src: item.src,
    cover: item.src,
    label: item.label,
  }));

  const transformPairs = (page.transformations || [])
    .map((t, idx) => {
      const label = t.label || `Result ${idx + 1}`;
      const beforeSrc = absoluteUrl(baseUrl, t.beforePhotoUrl);
      const afterSrc = absoluteUrl(baseUrl, t.afterPhotoUrl);
      if (!beforeSrc && !afterSrc) return null;
      return { label, beforeSrc, afterSrc };
    })
    .filter(Boolean);

  const allPhotoCount = gallery.length;
  const videoCount = videoTiles.length;
  const galleryTabs = [
    {
      id: 'all',
      title: 'All',
      count: allPhotoCount + videoCount,
      countLabel: [
        allPhotoCount ? `${allPhotoCount} Photo${allPhotoCount === 1 ? '' : 's'}` : null,
        videoCount ? `${videoCount} Video${videoCount === 1 ? '' : 's'}` : null,
      ].filter(Boolean).join(' / ') || '0',
      cover: gallery[0]?.src || transformItems[0]?.src || photo || logo,
      tiles: [
        ...videoTiles,
        ...toPhotoTiles(gallery),
      ],
    },
    videoCount
      ? {
        id: 'video',
        title: 'Video',
        count: videoCount,
        countLabel: `${videoCount} Video${videoCount === 1 ? '' : 's'}`,
        cover: photo || gallery[0]?.src || logo,
        tiles: videoTiles,
      }
      : null,
    entranceItems.length
      ? {
        id: 'entrance',
        title: 'Entrance',
        count: entranceItems.length,
        countLabel: `${entranceItems.length} Photo${entranceItems.length === 1 ? '' : 's'}`,
        cover: entranceItems[0].src,
        tiles: toPhotoTiles(entranceItems),
      }
      : null,
    interiorItems.length
      ? {
        id: 'interior',
        title: 'Interior',
        count: interiorItems.length,
        countLabel: `${interiorItems.length} Photo${interiorItems.length === 1 ? '' : 's'}`,
        cover: interiorItems[0].src,
        tiles: toPhotoTiles(interiorItems),
      }
      : null,
    activityItems.length
      ? {
        id: 'activity',
        title: 'Activity',
        count: activityItems.length,
        countLabel: `${activityItems.length} Photo${activityItems.length === 1 ? '' : 's'}`,
        cover: activityItems[0].src,
        tiles: toPhotoTiles(activityItems),
      }
      : null,
    transformPairs.length
      ? {
        id: 'transformations',
        title: 'Transform',
        count: transformPairs.length,
        countLabel: `${transformPairs.length} Result${transformPairs.length === 1 ? '' : 's'}`,
        cover: transformPairs[0].afterSrc || transformPairs[0].beforeSrc,
        tiles: toPhotoTiles(transformItems),
        pairs: transformPairs,
      }
      : null,
  ].filter(Boolean);

  // Homepage strip: 3 portrait tiles (mockup) — Center · Sessions · Activities
  const photosPreviewPool = [
    entranceItems[0]?.src
      || (page.nameBoardPhoto ? absoluteUrl(baseUrl, page.nameBoardPhoto) : null),
    interiorItems[0]?.src,
    activityItems[0]?.src,
    interiorItems[1]?.src,
    activityItems[1]?.src,
    gallery[0]?.src,
    gallery[1]?.src,
    gallery[2]?.src,
    transformPairs[0]?.afterSrc || transformPairs[0]?.beforeSrc,
    // Rest of the gallery so the strip is scrollable beyond the first few tiles.
    ...gallery.map((g) => g.src),
    ...transformItems.map((t) => t.src),
  ].filter(Boolean);
  const photosPreview = [];
  for (const src of photosPreviewPool) {
    if (photosPreview.length >= GALLERY_PREVIEW_MAX) break;
    if (photosPreview.includes(src)) continue;
    photosPreview.push(src);
  }
  const photosPreviewCount = allPhotoCount + videoCount;
  const photosPreviewCaption = [
    (entranceItems.length || page.nameBoardPhoto || interiorItems.length) ? 'Center photos' : null,
    interiorItems.length || activityItems.length ? 'Coaching sessions' : null,
    activityItems.length || transformPairs.length ? 'Activities' : null,
  ].filter(Boolean);
  const photosCaptionText = (photosPreviewCaption.length
    ? photosPreviewCaption
    : ['Center photos', 'Coaching sessions', 'Activities']
  ).join(' · ');

  const activeTab = galleryTabs.find((t) => t.id === activeAlbumId) || galleryTabs[0] || null;
  const activeTiles = activeTab?.tiles || [];
  const activeVideoTiles = activeTiles.filter((t) => t.type === 'video');
  const activePhotoTiles = activeTiles.filter((t) => t.type === 'photo');

  const lightboxOpen = lightboxIndex != null && lightboxItems[lightboxIndex];
  const closeLightbox = () => {
    setLightboxIndex(null);
    setLightboxItems([]);
  };
  const openGallery = (albumId) => {
    setActiveAlbumId(albumId || 'all');
    setGalleryOpen(true);
  };
  const closeGallery = () => {
    closeLightbox();
    setGalleryOpen(false);
  };
  const openViewerFromList = (items, src) => {
    const mapped = (items || [])
      .map((item) => {
        if (!item) return null;
        if (item.type === 'video') return null;
        if (item.src) return { src: item.src, label: item.label || '' };
        return null;
      })
      .filter(Boolean);
    const useList = mapped.length ? mapped : allViewerItems;
    const idx = useList.findIndex((item) => item.src === src);
    if (idx < 0) return;
    setLightboxItems(useList);
    setLightboxIndex(idx);
  };
  const openViewer = (src) => openViewerFromList(allViewerItems, src);
  const showPrev = () => {
    if (!lightboxItems.length) return;
    setLightboxIndex((i) => (i == null ? 0 : (i - 1 + lightboxItems.length) % lightboxItems.length));
  };
  const showNext = () => {
    if (!lightboxItems.length) return;
    setLightboxIndex((i) => (i == null ? 0 : (i + 1) % lightboxItems.length));
  };

  useEffect(() => {
    if (!menuOpen && lightboxIndex == null && !videoSrc && !galleryOpen && !bookOpen && !shareOpen) {
      return undefined;
    }
    const total = lightboxItems.length;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (lightboxIndex != null) {
          closeLightbox();
          return;
        }
        if (bookOpen) {
          closeBook();
          return;
        }
        if (shareOpen) {
          closeShareSheet();
          return;
        }
        if (videoSrc) {
          setVideoSrc(null);
          return;
        }
        if (galleryOpen) {
          setGalleryOpen(false);
          return;
        }
        setMenuOpen(false);
        return;
      }
      if (lightboxIndex == null || total < 2) return;
      if (e.key === 'ArrowLeft') {
        setLightboxIndex((i) => (i == null ? 0 : (i - 1 + total) % total));
      }
      if (e.key === 'ArrowRight') {
        setLightboxIndex((i) => (i == null ? 0 : (i + 1) % total));
      }
    };
    const prevOverflow = document.body.style.overflow;
    if (menuOpen || lightboxIndex != null || videoSrc || galleryOpen || bookOpen || shareOpen) {
      document.body.style.overflow = 'hidden';
    }
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, lightboxIndex, lightboxItems.length, videoSrc, galleryOpen, bookOpen, shareOpen]);

  const jsonLd = buildCoachPageJsonLd(page, {
    pageUrl,
    imageUrl: ogImage,
    faqs: FAQS,
    hasClub,
  });
  const keywords = Array.isArray(page.seoKeywords) ? page.seoKeywords.join(', ') : '';

  return (
    <>
      <Head>
        <title>{page.seoTitle}</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="description" content={page.seoDescription} />
        {keywords ? <meta name="keywords" content={keywords} /> : null}
        <meta name="robots" content="index,follow" />
        <meta name="geo.region" content="IN" />
        {page.city ? <meta name="geo.placename" content={[page.locality, page.city].filter(Boolean).join(', ')} /> : null}
        <link rel="canonical" href={pageUrl} />
        <meta property="og:type" content="profile" />
        <meta property="og:site_name" content="Wellness Valley" />
        <meta property="og:title" content={page.seoTitle} />
        <meta property="og:description" content={page.seoDescription} />
        <meta property="og:url" content={pageUrl} />
        {ogImage ? <meta property="og:image" content={ogImage} /> : null}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={page.seoTitle} />
        <meta name="twitter:description" content={page.seoDescription} />
        {ogImage ? <meta name="twitter:image" content={ogImage} /> : null}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Great+Vibes&family=Manrope:wght@400;500;600;700;800&display=swap"
          rel="stylesheet"
        />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <style dangerouslySetInnerHTML={{ __html: PAGE_CSS }} />
      </Head>

      <div className="page" id="top">
        <header className="site-header">
          <div className="shell header-row">
            <a className="brand" href="#top" aria-label="Wellness Valley home" onClick={closeMenu}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandMarkUrl} alt="" className="brand-logo" width={48} height={48} />
              <span className="brand-text">
                <span className="brand-name">Wellness Valley</span>
                <span className="brand-tag">Tracking Wellness with Ease</span>
              </span>
            </a>
            <nav className="desk-nav" aria-label="Primary">
              {navItems.map((item) => (
                <a key={item.href} href={item.href}>{item.label}</a>
              ))}
            </nav>
            <button type="button" className="btn btn-primary header-cta" onClick={openBook}>
              Send Enquiry
            </button>
            <button
              type="button"
              className="header-share"
              aria-label="Share this page"
              title="Share"
              onClick={openShareSheet}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none">
                <circle cx="18" cy="5" r="2.6" stroke="currentColor" strokeWidth="1.8" />
                <circle cx="6" cy="12" r="2.6" stroke="currentColor" strokeWidth="1.8" />
                <circle cx="18" cy="19" r="2.6" stroke="currentColor" strokeWidth="1.8" />
                <path d="M8.4 10.8l7.2-4.2M8.4 13.2l7.2 4.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
            <button
              type="button"
              className="menu-btn"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <span className={menuOpen ? 'burger open' : 'burger'}><i /><i /><i /></span>
            </button>
          </div>
        </header>

        {menuOpen ? (
          <button type="button" className="menu-backdrop" aria-label="Close menu" onClick={closeMenu} />
        ) : null}
        <aside className={menuOpen ? 'side-menu open' : 'side-menu'} aria-hidden={!menuOpen}>
          <div className="side-menu-top">
            <div className="side-menu-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandMarkUrl} alt="" width={40} height={40} />
              <div>
                <p className="side-menu-title">Wellness Valley</p>
                <p className="side-menu-tag">Tracking Wellness with Ease</p>
              </div>
            </div>
            <button type="button" className="side-menu-close" onClick={closeMenu} aria-label="Close">✕</button>
          </div>
          <nav className="side-menu-nav">
            {navItems.map((item) => (
              <a key={item.href} href={item.href} onClick={closeMenu}>{item.label}</a>
            ))}
          </nav>
          <div className="side-menu-foot">
            <button type="button" className="btn btn-primary side-menu-cta" onClick={() => { closeMenu(); openBook(); }}>
              Send Enquiry
            </button>
          </div>
        </aside>

        <section className="hero">
          <div className="hero-wash" aria-hidden="true" />
          <div className="hero-wave" aria-hidden="true" />
          <div className="shell hero-grid">
            <div className="hero-brand" aria-label="Center listing">
              {bizTitle ? (
                <div className="biz-listing-title-row">
                  <p className="biz-listing-name">{bizTitle}</p>
                </div>
              ) : null}
              {aboutKicker ? (
                <p className="biz-listing-kicker">{aboutKicker}</p>
              ) : null}
              {(heroRating || heroPlace) ? (
                <div className="biz-listing-meta-row">
                  {heroRating ? (
                    <p
                      className="biz-listing-review biz-listing-review-inline"
                      aria-label={`Rated ${heroRating.label} out of 5 from ${heroRating.count} ${heroRating.count === 1 ? 'rating' : 'ratings'}`}
                    >
                      <span className="biz-rating-badge">
                        <span className="biz-listing-score">{heroRating.label}</span>
                        <svg className="biz-listing-score-star" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                          <path
                            fill="currentColor"
                            d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.8 6.2 20.3l1.1-6.4L2.6 9.3l6.5-.9L12 2.5z"
                          />
                        </svg>
                      </span>
                      <span className="biz-listing-count">{`(${heroRating.count})`}</span>
                    </p>
                  ) : null}
                  {heroPlace ? (
                <p className="biz-listing-place" title={basedIn || heroPlace}>
                  <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                    <path
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 21s7-5.4 7-11a7 7 0 1 0-14 0c0 5.6 7 11 7 11z"
                    />
                    <circle cx="12" cy="10" r="2.5" fill="none" stroke="currentColor" strokeWidth="2" />
                  </svg>
                  <span className="biz-listing-place-text">{heroPlace}</span>
                </p>
                  ) : null}
                </div>
              ) : null}
              <div className="hero-rate-wrap hero-rate-wrap-brand">
                <RateCoachStars
                  value={myRating}
                  disabled={ratingBusy}
                  onRate={submitPublicRating}
                />
                {ratingNote ? (
                  <p className="hero-rate-note" aria-live="polite">{ratingNote}</p>
                ) : null}
              </div>
              <div className="hero-actions">
                {wa ? (
                  <a className="btn btn-whatsapp" href={wa} target="_blank" rel="noreferrer" aria-label="Chat on WhatsApp">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M20.5 3.5A11 11 0 0 0 3.2 17.7L2 22l4.4-1.2A11 11 0 1 0 20.5 3.5zm-8.6 17a9.1 9.1 0 0 1-4.6-1.3l-.3-.2-2.7.7.7-2.6-.2-.3a9.1 9.1 0 1 1 7.1 3.7zm5-6.8c-.3-.1-1.6-.8-1.8-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.6.1a7.4 7.4 0 0 1-2.2-1.4 8.2 8.2 0 0 1-1.5-1.9c-.2-.3 0-.4.1-.6l.4-.5.1-.3a.5.5 0 0 0 0-.5l-.6-1.5c-.2-.4-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 2.9 2.9 0 0 0-.9 2.2 5 5 0 0 0 1.1 2.7 11.5 11.5 0 0 0 4.4 3.9 15 15 0 0 0 1.5.5 3.6 3.6 0 0 0 1.6.1 2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.2c-.1-.1-.3-.2-.6-.3z" /></svg>
                    <span className="btn-label-full">Chat on WhatsApp</span>
                    <span className="btn-label-short" aria-hidden="true">WhatsApp</span>
                  </a>
                ) : null}
                {call ? (
                  <a className="btn btn-call" href={call} aria-label="Call">
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none">
                      <path
                        d="M6.6 3.8c.5-.5 1.3-.6 1.9-.3l2.1 1.1c.6.3.9 1 .8 1.7l-.4 2.2a1.6 1.6 0 0 1-.9 1.2l-1 .5a11.5 11.5 0 0 0 5.4 5.4l.5-1a1.6 1.6 0 0 1 1.2-.9l2.2-.4c.7-.1 1.4.2 1.7.8l1.1 2.1c.3.6.2 1.4-.3 1.9l-1.3 1.3c-.5.5-1.2.7-1.9.6-3.4-.5-6.6-2.4-9.1-4.9S5 9.8 4.5 6.4c-.1-.7.1-1.4.6-1.9L6.6 3.8z"
                        stroke="currentColor"
                        strokeWidth="1.7"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="btn-label-full">Call</span>
                    <span className="btn-label-short" aria-hidden="true">Call</span>
                  </a>
                ) : null}
                <button type="button" className="btn btn-book" onClick={openBook} aria-label="Send Enquiry">
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none">
                    <path
                      d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7A2.5 2.5 0 0 1 16.5 16H11l-3.8 2.7c-.7.5-1.7 0-1.7-.85V6.5z"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                    <path d="M8.5 9h7M8.5 12h4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                  </svg>
                  <span className="btn-label-full">Send Enquiry</span>
                  <span className="btn-label-short" aria-hidden="true">Enquiry</span>
                </button>
              </div>
            </div>

            <div className={photo ? 'hero-visual' : 'hero-visual empty'}>
              <div className={photo ? 'hero-photo-wrap' : 'hero-photo-wrap placeholder'}>
                {photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo}
                    alt={profileAlt}
                    className="hero-photo"
                    decoding="async"
                    fetchPriority="high"
                  />
                ) : (
                  <span className="hero-mono" aria-hidden="true">{nameInitials(page.displayName || page.fullName || heroName)}</span>
                )}
              </div>
            </div>

            <div className="hero-copy">
              {(page.offeringCards || []).length ? (
                <div id="services" className="services-panel services-panel-hero">
                  <h2>Services</h2>
                  <p className="panel-sub">Comprehensive guidance for a healthier you</p>
                  <div className="services-grid">
                    {(page.offeringCards || []).map((item) => (
                      <article key={item.label} className="service-card">
                        <span className="service-icon-wrap" aria-hidden="true">
                          <span className="service-emoji">{item.emoji}</span>
                        </span>
                        <h3>{item.label}</h3>
                      </article>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="trust-row">
                {trustItems.map((item) => (
                  <div key={item.title} className="trust-item">
                    <span className="trust-icon" aria-hidden="true">{item.icon}</span>
                    <div className="trust-copy">
                      <p className="trust-title">{item.title}</p>
                      <p className="trust-line">{item.line}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <main>
          {(hasAbout || (page.offeringCards || []).length || (hasMedia && photosPreview.length)) ? (
            <div className="mid-botany-band">
              <div className="page-botany" aria-hidden="true">
                <svg className="page-leaf page-leaf-tl" viewBox="0 0 120 140" fill="none">
                  <path d="M58 132c-18-28-34-52-38-86 22 8 40 28 52 52-8 12-12 24-14 34z" fill="#2f6b4f" opacity="0.34" />
                  <path d="M62 128c8-30 28-54 52-74-6 34-22 58-40 78-4-2-8-2-12-4z" fill="#3d8f68" opacity="0.38" />
                  <path d="M54 118c-4-36 6-64 28-96-26 18-40 48-36 88-4 4-4 6 8 8z" fill="#1f5a42" opacity="0.28" />
                </svg>
                <svg className="page-leaf page-leaf-tr" viewBox="0 0 120 140" fill="none">
                  <path d="M58 132c-18-28-34-52-38-86 22 8 40 28 52 52-8 12-12 24-14 34z" fill="#2f6b4f" opacity="0.30" />
                  <path d="M62 128c8-30 28-54 52-74-6 34-22 58-40 78-4-2-8-2-12-4z" fill="#3d8f68" opacity="0.34" />
                  <path d="M54 118c-4-36 6-64 28-96-26 18-40 48-36 88-4 4-4 6 8 8z" fill="#1f5a42" opacity="0.24" />
                </svg>
                <svg className="page-leaf page-leaf-bl" viewBox="0 0 120 140" fill="none">
                  <path d="M58 132c-18-28-34-52-38-86 22 8 40 28 52 52-8 12-12 24-14 34z" fill="#2f6b4f" opacity="0.28" />
                  <path d="M62 128c8-30 28-54 52-74-6 34-22 58-40 78-4-2-8-2-12-4z" fill="#3d8f68" opacity="0.32" />
                </svg>
                <div className="page-glow" />
                <div className="page-wave-foot" />
              </div>

              {hasAbout ? (
                <section id="about" className="section about-services-section">
                  <div className="shell about-services-grid">
                    <div className="about-col">
                        <div className="about-photo-wrap">
                          <div className="about-media">
                            {aboutPhoto ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={aboutPhoto} alt={profileAlt} />
                            ) : (
                              <span className="about-fallback">{nameInitials(page.displayName || heroName)}</span>
                            )}
                          </div>
                        </div>
                        <div className="about-intro">
                          <h2>Hi, I’m {page.displayName || page.fullName || heroName}</h2>
                        </div>
                        <p className="about-text">{aboutText}</p>
                        {aboutBullets.length ? (
                          <ul className="about-bullets">
                            {aboutBullets.map((b) => (
                              <li key={b}><span className="check" aria-hidden="true">✓</span>{b}</li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                  </div>
                </section>
              ) : null}

              {hasMedia && photosPreview.length ? (
                <section id="gallery" className="section gallery-section">
                  <div className="shell">
                    <div className="section-head center">
                      <h2>Our Wellness Centre</h2>
                      <p className="panel-sub">A calm and welcoming space for your wellness journey</p>
                    </div>
                    <div className="photos-preview">
                      <MediaCarousel
                        items={photosPreview}
                        mobileSize={2}
                        desktopSize={3}
                        tone="light"
                        label="photos"
                        renderItem={(src, idx) => (
                          <button
                            key={`${src}-${idx}`}
                            type="button"
                            className="photos-preview-tile"
                            onClick={() => openGallery('all')}
                            aria-label={`Open photo gallery, ${photosPreviewCount} items`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={centrePhotoPublicPath(src) || src}
                              alt={`${page.centerName || page.displayName || 'Wellness'} centre photo${placeAlt ? ` in ${placeAlt}` : ''}`}
                              loading="lazy"
                            />
                          </button>
                        )}
                      />
                    </div>
                    <div className="section-cta">
                      <button type="button" className="btn btn-primary" onClick={() => openGallery('all')}>
                        View Gallery <span aria-hidden="true">→</span>
                      </button>
                    </div>
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {hasWhatWeSay ? (
            <section id="what-we-say" className="section reviews-section">
              <div className="reviews-leaves" aria-hidden="true" />
              <div className="shell">
                <div className="section-head center light">
                  <h2>What We Say</h2>
                  <p className="reviews-gold">Health journeys from our community</p>
                </div>
                <MediaCarousel
                  items={whatWeSay}
                  mobileSize={1}
                  desktopSize={2}
                  tone="dark"
                  label="videos"
                  renderItem={(item, idx) => (
                    <article
                      key={`say-${item.userId}-${item.healthVideoUrl}-${idx}`}
                      className="say-video-card"
                    >
                      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                      <video
                        className="say-video"
                        controls
                        playsInline
                        preload="metadata"
                        src={item.healthVideoUrl}
                      />
                      {item.memberName ? (
                        <p className="say-video-name">{item.memberName}</p>
                      ) : null}
                    </article>
                  )}
                />
              </div>
            </section>
          ) : null}

          {hasWhatWeDo ? (
            <section id="what-we-do" className="section what-we-do-section">
              <div className="do-wash" aria-hidden="true" />
              <div className="shell what-we-do-inner">
                <div className="section-head center">
                  <p className="do-kicker">Transformations</p>
                  <h2>What We Do</h2>
                  <p className="panel-sub do-sub">Real results from our community</p>
                </div>
                <MediaCarousel
                  items={whatWeDo}
                  mobileSize={1}
                  desktopSize={2}
                  tone="light"
                  label="transformations"
                  renderItem={(item, idx) => (
                    <article
                      key={`do-${item.userId}-${item.imageUrl}-${idx}`}
                      className="do-transform-card"
                    >
                      {item.imageUrl ? (
                        <figure className="do-shot do-shot-single">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={item.imageUrl}
                            alt={`Transformation${item.livingCity ? ` — ${item.livingCity}` : ''}${placeAlt ? ` — ${placeAlt}` : ''}`}
                            loading="lazy"
                          />
                        </figure>
                      ) : null}
                      {item.livingCity && !/^other\s*city$/i.test(String(item.livingCity).trim()) ? (
                        <div className="do-transform-meta">
                          <div className="do-transform-who">
                            <p className="do-transform-city">{`From ${item.livingCity}`}</p>
                          </div>
                        </div>
                      ) : null}
                    </article>
                  )}
                />
                <aside className="do-disclaimer" aria-label="Disclaimer">
                  <p className="do-disclaimer-title">DISCLAIMER</p>
                  <p>
                    The before-and-after photographs &amp; testimony videos displayed on this website are shared with the explicit consent and authorization of the individuals concerned. All images are used for illustrative, educational, and promotional purposes only. Any unauthorized reproduction, distribution, or use of these photographs is strictly prohibited.
                  </p>
                  <p>
                    Individual results and experiences may vary. The photographs represent personal outcomes and should not be interpreted as a guarantee or assurance that others will achieve similar results.
                  </p>
                </aside>
              </div>
            </section>
          ) : null}

          {lbLoaded && ((lbDataByDays[1]?.wellness?.length || 0) + (lbDataByDays[1]?.weightLoss?.length || 0) + (lbDataByDays[10]?.wellness?.length || 0) + (lbDataByDays[10]?.weightLoss?.length || 0) > 0) ? (
            <section id="leaderboards" className="section lb-section">
              <div className="shell">
                <div className="section-head center">
                  <p className="do-kicker">Live Community Rankings</p>
                  <h2>Top 10 Performers</h2>
                  <p className="panel-sub">Updated live from our daily community tracking</p>
                  <div className="lb-tabs" role="tablist" aria-label="Leaderboard period">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={lbDays === 1}
                      className={`lb-tab${lbDays === 1 ? ' is-active' : ''}`}
                      onClick={() => setLbDays(1)}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={lbDays === 10}
                      className={`lb-tab${lbDays === 10 ? ' is-active' : ''}`}
                      onClick={() => setLbDays(10)}
                    >
                      Last 10 Days
                    </button>
                  </div>
                </div>
                <div className="lb-grid">
                  {weightLossTop10.length > 0 ? (
                    <div className="lb-card">
                      <div className="lb-card-head">
                        <span className="lb-badge" aria-hidden="true">
                          <svg viewBox="0 0 28 28" width="24" height="24" fill="none">
                            <rect x="3" y="4" width="22" height="20" rx="5" fill="#2d6a4f" />
                            <rect x="4.5" y="5.5" width="19" height="17" rx="3.8" fill="#3d8f68" />
                            <path d="M8.5 13.5a5.5 5.5 0 0 1 11 0H8.5Z" fill="#ffffff" />
                            <path d="M14 13.5l2.6-3.2" stroke="#d97706" strokeWidth="1.8" strokeLinecap="round" />
                            <circle cx="14" cy="13.5" r="1.3" fill="#1b4d3e" />
                            <rect x="7.5" y="17.5" width="4.5" height="2" rx="1" fill="#d8f3dc" opacity="0.85" />
                            <rect x="16" y="17.5" width="4.5" height="2" rx="1" fill="#d8f3dc" opacity="0.85" />
                          </svg>
                        </span>
                        <div>
                          <h3>Top 10 Weight Loss</h3>
                          <p>{lbDays === 1 ? 'Today vs yesterday progress' : 'Last 10 days weight loss'}</p>
                        </div>
                      </div>
                      <ol className="lb-list">
                        {weightLossTop10.map((entry, i) => {
                          const r = Number(entry.rank) || i + 1;
                          const kg = Number(entry.weightLoss);
                          const metric = Number.isFinite(kg) ? `-${kg.toFixed(1)} kg` : '—';
                          return (
                            <li key={`wl-${entry.userId || i}`} className="lb-row">
                              <span className={`lb-rank${r <= 3 ? ` lb-rank-${r}` : ''}`}>{r}</span>
                              <span className="lb-name">{entry.userName || 'Member'}</span>
                              <span className="lb-val lb-val-loss">{metric}</span>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  ) : null}
                  {wellnessTop10.length > 0 ? (
                    <div className="lb-card">
                      <div className="lb-card-head">
                        <span className="lb-badge" aria-hidden="true">🏆</span>
                        <div>
                          <h3>Top 10 Wellness Score</h3>
                          <p>{lbDays === 1 ? 'Today’s highest wellness scores' : 'Last 10 days cumulative scores'}</p>
                        </div>
                      </div>
                      <ol className="lb-list">
                        {wellnessTop10.map((entry, i) => {
                          const r = Number(entry.rank) || i + 1;
                          const metric = `${Math.round(Number(entry.totalEarned) || 0)}/${Math.round(Number(entry.totalPossible) || 0)}`;
                          return (
                            <li key={`ws-${entry.userId || i}`} className="lb-row">
                              <span className={`lb-rank${r <= 3 ? ` lb-rank-${r}` : ''}`}>{r}</span>
                              <span className="lb-name">{entry.userName || 'Member'}</span>
                              <span className="lb-val lb-val-score">{metric}</span>
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          <section id="faq" className="section faq-contact-section">
            <div className={`shell faq-contact-grid${showMap ? '' : ' no-map'}`}>
              <div className="faq-panel">
                <h2>FAQ</h2>
                <div className="faq-list">
                  {FAQS.map((item, idx) => (
                    <div key={item.q} className={faqOpen === idx ? 'faq-item open' : 'faq-item'}>
                      <button type="button" className="faq-q" onClick={() => setFaqOpen(faqOpen === idx ? -1 : idx)}>
                        <span>{item.q}</span>
                        <span className="faq-plus" aria-hidden="true">{faqOpen === idx ? '−' : '+'}</span>
                      </button>
                      {faqOpen === idx ? (
                        item.waCta && wa ? (
                          <p className="faq-a">
                            <a
                              className="faq-wa-cta"
                              href={`${wa}?text=${encodeURIComponent('Hi')}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                                <path fill="currentColor" d="M20.5 3.5A11 11 0 0 0 3.2 17.7L2 22l4.4-1.2A11 11 0 1 0 20.5 3.5zm-8.6 17a9.1 9.1 0 0 1-4.6-1.3l-.3-.2-2.7.7.7-2.6-.2-.3a9.1 9.1 0 1 1 7.1 3.7zm5-6.8c-.3-.1-1.6-.8-1.8-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.6.1a7.4 7.4 0 0 1-2.2-1.4 8.2 8.2 0 0 1-1.5-1.9c-.2-.3 0-.4.1-.6l.4-.5.1-.3a.5.5 0 0 0 0-.5l-.6-1.5c-.2-.4-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 2.9 2.9 0 0 0-.9 2.2 5 5 0 0 0 1.1 2.7 11.5 11.5 0 0 0 4.4 3.9 15 15 0 0 0 1.5.5 3.6 3.6 0 0 0 1.6.1 2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.2c-.1-.1-.3-.2-.6-.3z" />
                              </svg>
                              Click here to say hi
                            </a>
                            . You will get clear next steps for your goals.
                          </p>
                        ) : item.mapCta && page.mapsLink ? (
                          <p className="faq-a">
                            {item.placeBit ? `The centre is at ${item.placeBit}. ` : ''}
                            <a
                              className="faq-wa-cta"
                              href={page.mapsLink}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Click here for exact location
                            </a>
                          </p>
                        ) : (
                          <p className="faq-a">{item.a}</p>
                        )
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              <div id="contact" className="contact-panel">
                <p className="section-kicker">Get in Touch</p>
                <h2>Contact</h2>
                <ul className="contact-list">
                  {page.phone ? (
                    <li>
                      <span className="contact-ico" aria-hidden="true">📞</span>
                      <div>
                        <span className="contact-label">Phone</span>
                        <a href={call}>{page.phone}</a>
                      </div>
                    </li>
                  ) : null}
                  {page.email ? (
                    <li>
                      <span className="contact-ico" aria-hidden="true">✉️</span>
                      <div>
                        <span className="contact-label">Email</span>
                        <a href={`mailto:${page.email}`}>{page.email}</a>
                      </div>
                    </li>
                  ) : null}
                  {(page.locality || page.city) ? (
                    <li>
                      <span className="contact-ico" aria-hidden="true">📍</span>
                      <div>
                        <span className="contact-label">Location</span>
                        <p>{[page.locality, page.city].filter(Boolean).join(', ')}</p>
                      </div>
                    </li>
                  ) : null}
                  {hasClub && (page.openingTime || page.closingTime || (page.workingDays || []).length) ? (
                    <li>
                      <span className="contact-ico" aria-hidden="true">🕒</span>
                      <div>
                        <span className="contact-label">Hours</span>
                        {(page.openingTime || page.closingTime) ? (
                          <p>{page.openingTime || '—'} – {page.closingTime || '—'}</p>
                        ) : null}
                        {(page.workingDays || []).length ? (
                          <p className="contact-sub">{formatWorkingDaysLabel(page.workingDays)}</p>
                        ) : null}
                      </div>
                    </li>
                  ) : null}
                </ul>
              </div>

              {showMap ? (
                <div className="map-panel">
                  <div className="map-frame">
                    <iframe
                      title={hasClub ? 'Wellness centre location' : 'Location'}
                      src={mapsEmbedSrc}
                      loading="lazy"
                      referrerPolicy="no-referrer-when-downgrade"
                    />
                  </div>
                  <a className="btn btn-primary map-directions" href={mapsLink} target="_blank" rel="noreferrer">
                    Get Directions
                  </a>
                </div>
              ) : null}
            </div>
          </section>
        </main>

        <footer className="site-footer">
          <div className="shell footer-grid">
            <div className="footer-brand-block">
              <div className="footer-logo-row" aria-label="Wellness Valley">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={brandMarkUrl} alt="" className="footer-logo-mark" width={48} height={48} />
                <div className="footer-logo-copy">
                  <p className="footer-logo-name">Wellness Valley</p>
                  <p className="footer-logo-tag">Tracking Wellness with Ease</p>
                </div>
              </div>
              <p className="footer-copy">© {new Date().getFullYear()} Wellness Valley. All rights reserved.</p>
            </div>
            {(social.instagram || social.youtube || social.linkedin || social.facebook) ? (
              <div>
                <p className="footer-label">Follow Us</p>
                <div className="footer-social">
                  {social.instagram ? (
                    <a href={social.instagram} target="_blank" rel="noreferrer" aria-label="Instagram" className="social-ico" title="Instagram">
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7zm11 1.5a1.2 1.2 0 1 1 0 2.4 1.2 1.2 0 0 1 0-2.4zM12 7.5A4.5 4.5 0 1 1 12 16.5 4.5 4.5 0 0 1 12 7.5zm0 2A2.5 2.5 0 1 0 12 14.5 2.5 2.5 0 0 0 12 9.5z" /></svg>
                    </a>
                  ) : null}
                  {social.youtube ? (
                    <a href={social.youtube} target="_blank" rel="noreferrer" aria-label="YouTube" className="social-ico" title="YouTube">
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M23 12.2s0-3.2-.4-4.7c-.2-.9-.9-1.6-1.8-1.8C19.3 5.3 12 5.3 12 5.3s-7.3 0-8.8.4c-.9.2-1.6.9-1.8 1.8C1 9 1 12.2 1 12.2s0 3.2.4 4.7c.2.9.9 1.6 1.8 1.8 1.5.4 8.8.4 8.8.4s7.3 0 8.8-.4c.9-.2 1.6-.9 1.8-1.8.4-1.5.4-4.7.4-4.7zM9.8 15.5v-6.6l6.2 3.3-6.2 3.3z" /></svg>
                    </a>
                  ) : null}
                  {social.linkedin ? (
                    <a href={social.linkedin} target="_blank" rel="noreferrer" aria-label="LinkedIn" className="social-ico social-ico-linkedin" title="LinkedIn">
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M6.5 8.5H3.7V21h2.8V8.5zM5.1 3A1.6 1.6 0 1 0 5.1 6.2 1.6 1.6 0 0 0 5.1 3zM20.3 21h-2.8v-6.1c0-1.7-.7-2.3-1.7-2.3s-1.9.8-1.9 2.4V21H11V8.5h2.7v1.5c.5-.9 1.7-1.8 3.5-1.8 2.4 0 3.1 1.4 3.1 4.1V21z" /></svg>
                    </a>
                  ) : null}
                  {social.facebook ? (
                    <a href={social.facebook} target="_blank" rel="noreferrer" aria-label="Facebook" className="social-ico" title="Facebook">
                      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M14 8h3V5h-3c-2.2 0-4 1.8-4 4v2H8v3h2v7h3v-7h2.6l.4-3H13V9c0-.6.4-1 1-1z" /></svg>
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        </footer>

        {(wa || call) ? (
          <div className={`float-actions${bookOpen || shareOpen ? ' float-actions-hidden' : ''}`}>
            {wa ? (
              <a className="float-wa" href={wa} target="_blank" rel="noreferrer" aria-label="Chat on WhatsApp" title="WhatsApp">
                <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M20.5 3.5A11 11 0 0 0 3.2 17.7L2 22l4.4-1.2A11 11 0 1 0 20.5 3.5zm-8.6 17a9.1 9.1 0 0 1-4.6-1.3l-.3-.2-2.7.7.7-2.6-.2-.3a9.1 9.1 0 1 1 7.1 3.7zm5-6.8c-.3-.1-1.6-.8-1.8-.9s-.4-.1-.6.1-.7.9-.8 1-.3.2-.6.1a7.4 7.4 0 0 1-2.2-1.4 8.2 8.2 0 0 1-1.5-1.9c-.2-.3 0-.4.1-.6l.4-.5.1-.3a.5.5 0 0 0 0-.5l-.6-1.5c-.2-.4-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 2.9 2.9 0 0 0-.9 2.2 5 5 0 0 0 1.1 2.7 11.5 11.5 0 0 0 4.4 3.9 15 15 0 0 0 1.5.5 3.6 3.6 0 0 0 1.6.1 2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.2c-.1-.1-.3-.2-.6-.3z" /></svg>
              </a>
            ) : null}
            {call ? (
              <a className="float-call" href={call} aria-label="Call" title="Call">
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none">
                  <path
                    d="M6.6 3.8c.5-.5 1.3-.6 1.9-.3l2.1 1.1c.6.3.9 1 .8 1.7l-.4 2.2a1.6 1.6 0 0 1-.9 1.2l-1 .5a11.5 11.5 0 0 0 5.4 5.4l.5-1a1.6 1.6 0 0 1 1.2-.9l2.2-.4c.7-.1 1.4.2 1.7.8l1.1 2.1c.3.6.2 1.4-.3 1.9l-1.3 1.3c-.5.5-1.2.7-1.9.6-3.4-.5-6.6-2.4-9.1-4.9S5 9.8 4.5 6.4c-.1-.7.1-1.4.6-1.9L6.6 3.8z"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
              </a>
            ) : null}
          </div>
        ) : null}

        {shareOpen ? (
          <div className="share-sheet" role="dialog" aria-modal="true" aria-label="Share this page">
            <button type="button" className="share-backdrop" aria-label="Close" onClick={closeShareSheet} />
            <div className="share-panel">
              <div className="share-panel-head">
                <h3>Share</h3>
                <button type="button" className="book-close" onClick={closeShareSheet} aria-label="Close">✕</button>
              </div>
              <p className="share-lead">Choose where to share this coach page</p>
              <div className="share-grid">
                <button type="button" className="share-option share-wa" onClick={() => shareVia('whatsapp')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M20.5 3.5A11 11 0 0 0 3.2 17.7L2 22l4.4-1.2A11 11 0 1 0 20.5 3.5zm-8.6 17a9.1 9.1 0 0 1-4.6-1.3l-.3-.2-2.7.7.7-2.6-.2-.3a9.1 9.1 0 1 1 7.1 3.7z" /></svg>
                  </span>
                  <span>WhatsApp</span>
                </button>
                <button type="button" className="share-option share-ig" onClick={() => shareVia('instagram')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                      <rect x="3.5" y="3.5" width="17" height="17" rx="5" stroke="currentColor" strokeWidth="1.8" />
                      <circle cx="12" cy="12" r="4.2" stroke="currentColor" strokeWidth="1.8" />
                      <circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" />
                    </svg>
                  </span>
                  <span>Instagram</span>
                </button>
                <button type="button" className="share-option share-fb" onClick={() => shareVia('facebook')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M14.5 8.5V7.2c0-.7.5-1.2 1.2-1.2H17V3.5h-2.1C12.4 3.5 11 5 11 7.1v1.4H9v2.8h2V20.5h3.5v-9.2h2.3l.4-2.8h-2.7z" /></svg>
                  </span>
                  <span>Facebook</span>
                </button>
                <button type="button" className="share-option share-tg" onClick={() => shareVia('telegram')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22"><path fill="currentColor" d="M20.6 4.3 3.9 10.7c-1.1.4-1.1 1.1-.2 1.4l4.3 1.3 1.6 5c.2.6.1.8.7.8.5 0 .7-.2 1-.5l2.3-2.2 4.5 3.3c.8.5 1.4.2 1.6-.8L21.8 5.6c.3-1.1-.4-1.6-1.2-1.3zM9.7 13.9l7.8-4.9c.4-.2.7 0 .4.3l-6.3 5.7-.2 2.5-1.7-3.6z" /></svg>
                  </span>
                  <span>Telegram</span>
                </button>
                <button type="button" className="share-option share-sms" onClick={() => shareVia('sms')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                      <path d="M5 5.5h14a2 2 0 0 1 2 2V14a2 2 0 0 1-2 2H9l-4 3v-3H5a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                    </svg>
                  </span>
                  <span>Message</span>
                </button>
                <button type="button" className="share-option share-copy" onClick={() => shareVia('copy')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                      <rect x="8" y="8" width="11" height="11" rx="2" stroke="currentColor" strokeWidth="1.8" />
                      <path d="M6 16V6.5A1.5 1.5 0 0 1 7.5 5H16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  </span>
                  <span>Copy link</span>
                </button>
                <button type="button" className="share-option share-more" onClick={() => shareVia('more')}>
                  <span className="share-ico" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
                      <circle cx="6" cy="12" r="1.6" fill="currentColor" />
                      <circle cx="12" cy="12" r="1.6" fill="currentColor" />
                      <circle cx="18" cy="12" r="1.6" fill="currentColor" />
                    </svg>
                  </span>
                  <span>More</span>
                </button>
              </div>
              {shareNote ? <p className="share-note" role="status">{shareNote}</p> : null}
            </div>
          </div>
        ) : null}

        {bookOpen ? (
          <div className="book-modal" role="dialog" aria-modal="true" aria-label="Send enquiry">
            <button type="button" className="book-backdrop" aria-label="Close" onClick={closeBook} />
            <div className="book-panel">
              <div className="book-panel-head">
                <h3>Send Enquiry</h3>
                <button type="button" className="book-close" onClick={closeBook} aria-label="Close">✕</button>
              </div>
              {bookDone ? (
                <div className="book-success" role="status">
                  <p className="book-success-title">Your request submitted</p>
                  <p className="book-success-lead">
                    The coach will contact you soon on the phone number you shared.
                  </p>
                  <button type="button" className="btn btn-primary book-submit" onClick={closeBook}>
                    Done
                  </button>
                </div>
              ) : (
                <>
                  <p className="book-lead">
                    Share a few details. We will email your request to the coach.
                  </p>
                  <form className="book-form" onSubmit={submitBookConsultation}>
                    <label className="book-field">
                      <span>Your name</span>
                      <input
                        type="text"
                        required
                        maxLength={60}
                        value={bookName}
                        onChange={(e) => setBookName(e.target.value)}
                        placeholder="Full name"
                        disabled={bookBusy}
                      />
                    </label>
                    <label className="book-field">
                      <span>Phone</span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        required
                        maxLength={15}
                        value={bookPhone}
                        onChange={(e) => setBookPhone(e.target.value.replace(/\D/g, ''))}
                        placeholder="10-digit mobile"
                        autoComplete="tel"
                        disabled={bookBusy}
                      />
                    </label>
                    <label className="book-field">
                      <span>Message</span>
                      <textarea
                        rows={3}
                        maxLength={240}
                        value={bookNote}
                        onChange={(e) => setBookNote(e.target.value)}
                        placeholder={BOOK_NOTE_PLACEHOLDER}
                        disabled={bookBusy}
                      />
                    </label>
                    {bookError ? <p className="book-error" role="alert">{bookError}</p> : null}
                    <button type="submit" className="btn btn-primary book-submit" disabled={bookBusy}>
                      {bookBusy ? 'Sending…' : 'Send Enquiry'}
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        ) : null}

        {galleryOpen ? (
          <div className="gallery-shell" role="dialog" aria-modal="true" aria-label="Photo gallery">
            <div className="gallery-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brandLogoUrl} alt="" className="gallery-brand-logo" width={36} height={36} />
              <p className="gallery-brand-name">Wellness Valley</p>
              <button type="button" className="gallery-close" aria-label="Close gallery" onClick={closeGallery}>
                ✕
              </button>
            </div>
            <div className="gallery-top">
              <div className="gallery-tabs" role="tablist">
                {galleryTabs.map((tab) => (
                  <button
                    type="button"
                    key={tab.id}
                    role="tab"
                    aria-selected={activeTab?.id === tab.id}
                    className={activeTab?.id === tab.id ? 'gallery-tab active' : 'gallery-tab'}
                    onClick={() => setActiveAlbumId(tab.id)}
                  >
                    {tab.title} ({tab.count})
                  </button>
                ))}
              </div>
            </div>
            {activeTab?.id === 'transformations' ? (
              <div className="gallery-transforms">
                {(activeTab.pairs || []).map((pair, idx) => (
                  <article key={`xf-${idx}`} className="gallery-transform-card">
                    {pair.label ? <p className="gallery-transform-label">{pair.label}</p> : null}
                    <div className="transform-pair">
                      {pair.beforeSrc ? (
                        <button
                          type="button"
                          className="transform-shot"
                          onClick={() => openViewerFromList(activePhotoTiles, pair.beforeSrc)}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={pair.beforeSrc}
                            alt={`${pair.label || 'Transformation'} before${placeAlt ? ` — ${placeAlt}` : ''}`}
                            loading="lazy"
                          />
                          <span>Before</span>
                        </button>
                      ) : null}
                      {pair.afterSrc ? (
                        <button
                          type="button"
                          className="transform-shot"
                          onClick={() => openViewerFromList(activePhotoTiles, pair.afterSrc)}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={pair.afterSrc}
                            alt={`${pair.label || 'Transformation'} after${placeAlt ? ` — ${placeAlt}` : ''}`}
                            loading="lazy"
                          />
                          <span>After</span>
                        </button>
                      ) : null}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="gallery-masonry">
                {activeVideoTiles.length ? (
                  <div className="gallery-videos">
                    {activeVideoTiles.map((tile) => (
                      <GalleryTile
                        key={tile.id}
                        tile={tile}
                        shape="wide"
                        onOpenVideo={(t) => setVideoSrc(t?.src || null)}
                        onOpenPhoto={() => {}}
                      />
                    ))}
                  </div>
                ) : null}
                {chunkTiles(activePhotoTiles, 3).map((group, groupIdx) => (
                  group.length === 1 ? (
                    <div className="gallery-bento single" key={`bento-${groupIdx}`}>
                      <GalleryTile
                        tile={group[0]}
                        shape="wide"
                        onOpenVideo={(tile) => setVideoSrc(tile?.src || null)}
                        onOpenPhoto={() => openViewerFromList(activePhotoTiles, group[0].src)}
                      />
                    </div>
                  ) : (
                    <div className="gallery-bento" key={`bento-${groupIdx}`}>
                      <GalleryTile
                        tile={group[0]}
                        shape="tall"
                        onOpenVideo={(tile) => setVideoSrc(tile?.src || null)}
                        onOpenPhoto={() => openViewerFromList(activePhotoTiles, group[0].src)}
                      />
                      <div className="gallery-bento-right">
                        {group.slice(1).map((tile, i) => (
                          <GalleryTile
                            key={tile.id}
                            tile={tile}
                            shape={i === 0 ? 'wide' : 'square'}
                            onOpenVideo={(t) => setVideoSrc(t?.src || null)}
                            onOpenPhoto={() => openViewerFromList(activePhotoTiles, tile.src)}
                          />
                        ))}
                      </div>
                    </div>
                  )
                ))}
              </div>
            )}
          </div>
        ) : null}

        {lightboxOpen ? (
          <div
            className="lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={lightboxOpen.label || 'Photo'}
          >
            <button
              type="button"
              className="lightbox-backdrop"
              aria-label="Close"
              onClick={closeLightbox}
            />
            <div
              className="lightbox-panel"
              onTouchStart={(e) => {
                touchStartX.current = e.changedTouches?.[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const start = touchStartX.current;
                const end = e.changedTouches?.[0]?.clientX;
                touchStartX.current = null;
                if (start == null || end == null || lightboxItems.length < 2) return;
                const delta = end - start;
                if (Math.abs(delta) < 48) return;
                if (delta < 0) showNext();
                else showPrev();
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lightboxOpen.src} alt={lightboxOpen.label || ''} />
              <div className="lightbox-bar">
                {lightboxItems.length > 1 ? (
                  <button type="button" className="lightbox-nav" onClick={showPrev} aria-label="Previous photo">
                    ‹ Prev
                  </button>
                ) : <span />}
                <div className="lightbox-meta">
                  {lightboxOpen.label ? <p className="lightbox-cap">{lightboxOpen.label}</p> : null}
                  <p className="lightbox-count">
                    {lightboxIndex + 1} / {lightboxItems.length}
                  </p>
                </div>
                {lightboxItems.length > 1 ? (
                  <button type="button" className="lightbox-nav" onClick={showNext} aria-label="Next photo">
                    Next ›
                  </button>
                ) : <span />}
              </div>
              <button type="button" className="lightbox-close" onClick={closeLightbox}>
                Close
              </button>
            </div>
          </div>
        ) : null}

        {videoSrc ? (
          <div className="lightbox" role="dialog" aria-modal="true" aria-label="Intro video">
            <button
              type="button"
              className="lightbox-backdrop"
              aria-label="Close"
              onClick={() => setVideoSrc(null)}
            />
            <div className="lightbox-panel video-lightbox">
              <video
                key={videoSrc}
                controls
                autoPlay
                playsInline
                preload="metadata"
                poster={photo || gallery[0]?.src || undefined}
                src={videoSrc}
                className="intro-video"
              />
              <button type="button" className="lightbox-close" onClick={() => setVideoSrc(null)}>
                Close
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}

const PAGE_CSS = `:root {
  --forest: #1b4d3e;
  --forest-deep: #143628;
  --botanical: #2d6a4f;
  --sage: #e8f0ea;
  --sage-deep: #d7e6db;
  --cream: #f7f3eb;
  --cream-warm: #f3eee4;
  --offwhite: #fafaf8;
  --ink: #1a2a22;
  --muted: #5c6b62;
  --gold: #c4a574;
  --line: rgba(27, 77, 62, 0.12);
  --card: #ffffff;
  --shadow: 0 12px 32px rgba(20, 54, 40, 0.08);
  --radius: 20px;
  --header-h: 76px;
  --serif: "Cormorant Garamond", Georgia, serif;
  --sans: Manrope, system-ui, sans-serif;
  --script: "Great Vibes", cursive;
}
*, *::before, *::after { box-sizing: border-box; }
html {
  scroll-behavior: smooth;
  scroll-padding-top: calc(var(--header-h) + 12px);
}
body {
  margin: 0;
  font-family: var(--sans);
  color: var(--ink);
  background: var(--offwhite);
  -webkit-font-smoothing: antialiased;
}
a { color: inherit; }
img { max-width: 100%; }
.shell {
  width: min(1140px, calc(100% - 40px));
  margin: 0 auto;
}
.page {
  position: relative;
  min-width: 0;
  overflow-x: clip;
  background: var(--offwhite);
  padding-top: var(--header-h);
}
.mid-botany-band {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: linear-gradient(180deg, #f4efe3 0%, #eef6f0 48%, #e5f0e9 100%);
}
.mid-botany-band > .section {
  position: relative;
  z-index: 1;
}
.page-botany {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
}
.page-leaf {
  position: absolute;
  width: min(28vw, 200px);
  height: auto;
  opacity: 1;
}
.page-leaf-tl { top: 4%; left: 0; }
.page-leaf-tr {
  top: 8%;
  right: 0;
  transform: scaleX(-1);
  width: min(24vw, 170px);
}
.page-leaf-bl {
  bottom: 8%;
  left: 0;
  width: min(26vw, 180px);
  opacity: 0.85;
}
.page-glow {
  position: absolute;
  top: 10%;
  left: 6%;
  width: min(56vw, 480px);
  height: min(48vw, 400px);
  border-radius: 50%;
  background: radial-gradient(ellipse at center, rgba(45, 106, 79, 0.16) 0%, rgba(45, 106, 79, 0) 72%);
  filter: blur(2px);
}
.page-wave-foot {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 72px;
  background:
    radial-gradient(120% 90% at 10% 100%, rgba(47, 107, 79, 0.18) 0%, transparent 55%),
    radial-gradient(100% 80% at 70% 120%, rgba(61, 143, 104, 0.14) 0%, transparent 50%),
    linear-gradient(180deg, transparent 0%, rgba(47, 107, 79, 0.10) 100%);
}

.site-header {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 60;
  background: rgba(250, 250, 248, 0.96);
  border-bottom: 1px solid var(--line);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.header-row {
  display: flex;
  align-items: center;
  gap: 18px;
  min-height: var(--header-h);
  overflow: visible;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  text-decoration: none;
  /* Never shrink — old bug was alt text clipped inside a tiny img box. */
  flex: 0 0 auto;
  min-width: max-content;
  max-width: none;
  overflow: visible;
}
.brand-logo {
  width: 48px;
  height: 48px;
  max-width: none;
  object-fit: contain;
  display: block;
  flex: 0 0 auto;
  background: transparent;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.brand-text {
  display: grid;
  gap: 1px;
  min-width: 0;
}
.brand-name {
  font-family: var(--sans);
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--botanical);
  white-space: nowrap;
  line-height: 1.15;
  flex: 0 0 auto;
  overflow: visible;
}
.brand-tag {
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 500;
  color: #3d8f68;
  white-space: nowrap;
  line-height: 1.2;
}
.desk-nav {
  display: none;
  flex: 1;
  justify-content: center;
  gap: 22px;
}
.desk-nav a {
  text-decoration: none;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  opacity: 0.78;
}
.desk-nav a:hover { color: var(--botanical); opacity: 1; }
.btn.header-cta { display: none; }
.header-share {
  margin-left: auto;
  appearance: none;
  border: 0;
  background: rgba(45, 106, 79, 0.08);
  color: var(--botanical);
  width: 42px;
  height: 42px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex: 0 0 auto;
}
.header-share:hover { background: rgba(45, 106, 79, 0.14); }
.header-share svg { display: block; }
.menu-btn {
  margin-left: 0;
  appearance: none;
  border: 0;
  background: transparent;
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.burger { width: 20px; height: 14px; position: relative; display: block; }
.burger i {
  position: absolute; left: 0; width: 100%; height: 2px;
  background: var(--ink); border-radius: 2px; transition: 0.18s ease;
}
.burger i:nth-child(1) { top: 0; }
.burger i:nth-child(2) { top: 6px; }
.burger i:nth-child(3) { top: 12px; }
.burger.open i:nth-child(1) { top: 6px; transform: rotate(45deg); }
.burger.open i:nth-child(2) { opacity: 0; }
.burger.open i:nth-child(3) { top: 6px; transform: rotate(-45deg); }

.menu-backdrop {
  position: fixed; inset: 0; z-index: 70;
  border: 0;
  background: rgba(10, 20, 14, 0.42);
  backdrop-filter: blur(2px);
}
.side-menu {
  position: fixed !important;
  top: 0;
  right: 0;
  bottom: 0;
  left: auto;
  z-index: 80;
  width: min(300px, 86vw);
  background: #fff;
  transform: translateX(105%);
  transition: transform 0.24s ease;
  padding: calc(14px + env(safe-area-inset-top, 0px)) 18px calc(18px + env(safe-area-inset-bottom, 0px));
  box-shadow: -18px 0 48px rgba(0,0,0,0.16);
  display: flex;
  flex-direction: column;
  gap: 8px;
  visibility: hidden;
  pointer-events: none;
}
.side-menu.open {
  transform: translateX(0);
  visibility: visible;
  pointer-events: auto;
}
@media (min-width: 720px) {
  .side-menu,
  .menu-backdrop {
    display: none !important;
  }
}
.side-menu-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.side-menu-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.side-menu-brand img {
  width: 36px;
  height: 36px;
  object-fit: contain;
  flex: 0 0 auto;
}
.side-menu-title {
  margin: 0;
  font-family: var(--sans);
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--forest-deep);
}
.side-menu-tag {
  margin: 2px 0 0;
  font-family: var(--sans);
  font-size: 11px;
  font-weight: 500;
  color: #3d8f68;
  line-height: 1.2;
}
.side-menu-close {
  border: 0;
  background: var(--sage);
  width: 36px;
  height: 36px;
  border-radius: 999px;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  color: var(--forest-deep);
  flex: 0 0 auto;
}
.side-menu-nav {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  margin-top: 16px;
  flex: 0 1 auto;
  overflow-y: auto;
  padding: 4px 0 8px;
}
.side-menu-nav a {
  display: block;
  text-decoration: none;
  font-weight: 700;
  font-size: 17px;
  line-height: 1.3;
  padding: 14px 12px;
  border-radius: 12px;
  color: var(--ink);
  background: transparent;
  border-bottom: 0;
}
.side-menu-nav a:active,
.side-menu-nav a:hover {
  background: var(--sage);
  color: var(--forest-deep);
}
.side-menu-foot {
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.side-menu-cta {
  width: 100%;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-decoration: none;
  border-radius: 999px;
  padding: 13px 22px;
  font-size: 13px;
  font-weight: 700;
  border: 0;
  cursor: pointer;
  white-space: nowrap;
  font-family: var(--sans);
  transition: transform 0.15s ease, background 0.15s ease;
}
.btn:hover { transform: translateY(-1px); }
.btn-primary { background: var(--botanical); color: #fff; }
.btn-primary:hover { background: var(--forest); }
.btn-outline {
  background: transparent;
  color: var(--botanical);
  border: 1.5px solid rgba(45, 106, 79, 0.45);
}
.btn-outline-light {
  background: transparent;
  color: #fff;
  border: 1.5px solid rgba(255,255,255,0.45);
}
.btn-whatsapp { background: #25d366; color: #fff; }
.btn-call { background: var(--botanical); color: #fff; }
.btn-call:hover { background: var(--forest); }
.btn-book {
  background: #2f6bff;
  color: #fff;
  border: 1.5px solid #2f6bff;
}
.btn-book:hover { background: #1f56e0; border-color: #1f56e0; }

.hero {
  position: relative;
  background: #f7f4ec;
  padding: 28px 0 0;
  overflow: hidden;
  isolation: isolate;
}
.hero-wash {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background:
    radial-gradient(ellipse 55% 70% at 78% 42%, rgba(232, 240, 234, 0.75) 0%, transparent 68%),
    radial-gradient(ellipse 40% 50% at 18% 35%, rgba(45, 106, 79, 0.08) 0%, transparent 70%),
    linear-gradient(105deg, transparent 0%, transparent 46%, rgba(247,244,236,0.35) 62%, rgba(232,240,234,0.25) 100%);
}
.hero-wave {
  position: absolute;
  right: -8%;
  bottom: -18%;
  width: min(52vw, 520px);
  height: min(42vw, 360px);
  z-index: 2;
  pointer-events: none;
  background:
    radial-gradient(ellipse at 30% 40%, rgba(45, 106, 79, 0.28), transparent 62%),
    radial-gradient(ellipse at 70% 70%, rgba(31, 107, 69, 0.22), transparent 58%);
  border-radius: 60% 40% 55% 45%;
  filter: blur(1px);
  transform: rotate(-12deg);
}
.hero-grid {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 16px;
  align-items: stretch;
  min-height: 0;
}
.hero-brand {
  position: relative;
  z-index: 3;
  display: grid;
  gap: 10px;
  padding-top: 10px;
  max-width: 40rem;
}
.biz-listing-title-row {
  display: flex;
  align-items: baseline;
  gap: 8px 10px;
  min-width: 0;
  width: 100%;
  flex-wrap: wrap;
  justify-content: flex-start;
}
.biz-leaf-mark {
  flex: 0 0 auto;
  display: inline-flex;
  align-self: center;
  color: var(--botanical);
}
.biz-listing-name {
  position: relative;
  margin: 0;
  min-width: 0;
  flex: 0 1 auto;
  font-family: var(--serif);
  font-size: clamp(28px, 6vw, 42px);
  font-weight: 600;
  font-style: normal;
  text-transform: uppercase;
  line-height: 1.08;
  letter-spacing: 0.02em;
  color: var(--forest-deep);
  text-wrap: balance;
}
.biz-listing-kicker {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  margin: 6px 0 12px;
  font-family: var(--serif);
  font-size: clamp(16px, 2.8vw, 20px);
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--forest-deep);
  line-height: 1.3;
}
.biz-listing-kicker::before,
.biz-listing-kicker::after {
  content: "–";
  font-family: var(--serif);
  font-size: 0.95em;
  font-weight: 500;
  color: var(--botanical);
}
.biz-listing-meta-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  flex-wrap: wrap;
  gap: 8px 10px;
  margin: 0;
  max-width: 100%;
}
.biz-listing-review-inline {
  margin: 0;
  flex: 0 0 auto;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding-top: 0;
}
.biz-rating-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--botanical);
  color: #fff;
  line-height: 1;
}
.biz-rating-badge .biz-listing-score {
  color: #fff;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: -0.02em;
}
.biz-listing-score-star {
  flex: 0 0 auto;
  width: 11px;
  height: 11px;
  color: #fff;
  display: block;
}
.biz-listing-review-inline .biz-listing-count {
  color: var(--muted);
  font-size: 13px;
  font-weight: 600;
  line-height: 1;
}
.biz-listing-name::after {
  content: "";
  display: block;
  width: min(56%, 8.5rem);
  height: 8px;
  margin: 4px 0 0;
  background:
    radial-gradient(ellipse at center, rgba(45, 106, 79, 0.38) 0%, rgba(45, 106, 79, 0) 72%);
  border-radius: 999px;
}
.hero-copy {
  position: relative;
  z-index: 3;
  padding: 4px 0 36px;
}
.biz-listing-review {
  margin: 0;
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.biz-stars {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  line-height: 0;
}
.biz-star {
  position: relative;
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  color: rgba(196, 165, 116, 0.28);
}
.biz-star-base,
.biz-star-fill {
  display: block;
}
.biz-star-clip {
  position: absolute;
  inset: 0 auto 0 0;
  overflow: hidden;
  color: var(--gold);
}
.biz-listing-score {
  font-size: 15px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--forest-deep);
  line-height: 1;
}
.biz-listing-count {
  font-size: 13px;
  font-weight: 600;
  color: var(--muted);
  line-height: 1;
}
.biz-listing-place {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: min(100%, 22rem);
  padding: 6px 12px;
  border-radius: 999px;
  background: rgba(45, 106, 79, 0.08);
  border: 1px solid rgba(45, 106, 79, 0.12);
  font-size: 13px;
  font-weight: 600;
  color: var(--forest-deep);
  line-height: 1.25;
}
.biz-listing-place svg {
  flex: 0 0 auto;
  color: var(--botanical);
}
.biz-listing-place-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hero-role-line {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 10px;
  font-family: var(--serif);
  font-size: clamp(14px, 2.2vw, 16px);
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--forest-deep);
  line-height: 1.3;
}
.hero-role-line::before,
.hero-role-line::after {
  content: "–";
  font-family: var(--serif);
  font-size: 0.95em;
  font-weight: 500;
  color: rgba(45, 106, 79, 0.45);
  line-height: 1;
}
.hero-tagline {
  margin: 0;
  display: grid;
  gap: 2px;
}
.hero-h1-main {
  font-family: var(--serif);
  font-size: clamp(28px, 5.2vw, 44px);
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: -0.015em;
  color: var(--forest-deep);
}
.hero-h1-script {
  font-family: var(--serif);
  font-size: clamp(28px, 5.2vw, 44px);
  font-weight: 600;
  line-height: 1.12;
  letter-spacing: -0.015em;
  color: var(--botanical);
}
.hero-lead {
  margin: 14px 0 0;
  color: var(--muted);
  font-size: 15px;
  line-height: 1.6;
  max-width: 44ch;
}
.hero-coach-row {
  margin-top: 16px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 14px;
}
.hero-coach-chip {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  max-width: 100%;
  padding: 8px 14px 8px 8px;
  border-radius: 999px;
  background: rgba(45, 106, 79, 0.10);
  border: 1px solid rgba(45, 106, 79, 0.22);
  box-shadow: 0 6px 16px rgba(27, 67, 50, 0.06);
}
.hero-rate-wrap {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  min-width: 0;
}
.hero-rate-wrap-brand {
  margin-top: 2px;
}
.hero-rate-stars {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.hero-rate-star {
  appearance: none;
  border: 0;
  background: transparent;
  padding: 2px;
  margin: 0;
  line-height: 0;
  cursor: pointer;
  color: rgba(196, 165, 116, 0.32);
  transition: color 0.12s ease, transform 0.12s ease;
}
.hero-rate-star.is-filled {
  color: var(--gold);
}
.hero-rate-star:hover:not(:disabled),
.hero-rate-star:focus-visible:not(:disabled) {
  color: var(--gold);
  transform: translateY(-1px);
  outline: none;
}
.hero-rate-star:disabled {
  cursor: default;
  opacity: 0.7;
}
.hero-rate-note {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--botanical);
  line-height: 1.2;
}
.hero-coach-icon {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  background: var(--botanical);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
}
.hero-coach-text {
  margin: 0;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--forest-deep);
  line-height: 1.3;
}
.hero-coach-text strong {
  font-weight: 800;
  color: var(--forest-deep);
}
.hero-actions {
  margin-top: 14px;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.btn-label-short { display: none; }
.trust-row {
  margin-top: 26px;
  display: grid;
  gap: 12px;
}
.trust-item {
  display: flex;
  gap: 10px;
  align-items: center;
  min-width: 0;
}
.trust-icon {
  width: 36px;
  height: 36px;
  border-radius: 999px;
  background: rgba(255,255,255,0.75);
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  line-height: 1;
  flex: 0 0 auto;
  box-shadow: none;
}
.trust-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
}
.trust-title {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--forest);
}
.trust-line {
  margin: 0;
  font-size: 12px;
  line-height: 1.3;
  color: var(--muted);
}

.hero-visual {
  position: relative;
  z-index: 1;
  justify-self: center;
  align-self: center;
  width: min(100%, 240px);
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
}
.hero-visual.empty { min-height: 220px; }
.hero-photo-wrap {
  position: relative;
  z-index: 1;
  width: 100%;
  /* Same frame on mobile + desktop so the crop matches. */
  aspect-ratio: 4 / 5;
  background: #fff;
  border-radius: 28px;
  overflow: hidden;
  border: 3px solid rgba(255, 255, 255, 0.95);
  box-shadow:
    0 18px 40px rgba(27, 67, 50, 0.16),
    0 0 0 1px rgba(45, 106, 79, 0.08);
}
.hero-photo-wrap.placeholder {
  display: grid;
  place-items: center;
  background: transparent;
  box-shadow: none;
}
.hero-photo-wrap::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 2;
  pointer-events: none;
  background: linear-gradient(180deg, transparent 88%, rgba(247, 244, 236, 0.35) 100%);
}
.hero-photo {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center 18%;
  display: block;
  border-radius: 0;
  box-shadow: none;
  filter: none;
}
.hero-mono {
  position: relative; z-index: 1;
  font-family: var(--serif);
  font-size: 56px; font-weight: 600; color: var(--forest); opacity: 0.45;
}

.section { padding: 48px 0; }
.section-kicker {
  margin: 0 0 8px;
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  font-weight: 700;
  color: var(--botanical);
}
.section-head.center { text-align: center; margin-bottom: 28px; }
.section-head h2,
.about-intro h2,
.services-panel h2,
.contact-panel h2,
.faq-panel h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(26px, 4vw, 34px);
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--forest-deep);
}
.section-head.light h2 { color: #f7f3eb; }
.section-cta, .panel-cta { margin-top: 18px; text-align: center; }
.panel-sub {
  margin: 6px 0 16px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.45;
}
.lined-kicker {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 8px;
  color: var(--botanical);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.lined-kicker::before,
.lined-kicker::after {
  content: "";
  height: 1px;
  flex: 0 0 22px;
  background: rgba(45, 106, 79, 0.35);
}
.lined-kicker span { white-space: nowrap; }

.about-services-section { background: transparent; }
.about-photo-wrap::before {
  content: "";
  position: absolute;
  inset: -18px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(45, 106, 79, 0.10) 0%, rgba(45, 106, 79, 0) 70%);
  z-index: 0;
  pointer-events: none;
}
.about-services-grid {
  display: grid;
  gap: 22px;
  align-items: start;
}
.about-col {
  display: grid;
  grid-template-columns: 88px minmax(0, 1fr);
  grid-template-areas:
    "photo intro"
    "body body"
    "bullets bullets";
  column-gap: 14px;
  row-gap: 10px;
  align-items: start;
}
.about-photo-wrap {
  grid-area: photo;
  position: relative;
  width: 88px;
  height: 88px;
  margin: 0;
  align-self: start;
}
.about-media {
  position: relative;
  z-index: 1;
  width: 88px;
  height: 88px;
  border-radius: 999px;
  overflow: hidden;
  aspect-ratio: 1 / 1;
  background: rgba(45, 106, 79, 0.08);
  box-shadow: 0 8px 20px rgba(20, 54, 40, 0.1);
  border: 3px solid #fff;
}
.about-media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center top;
  display: block;
  border-radius: 999px;
}
.about-fallback {
  width: 100%; height: 100%; display: grid; place-items: center;
  font-family: var(--serif); font-size: 26px; font-weight: 600; color: var(--botanical);
  background: rgba(45, 106, 79, 0.08);
  border-radius: 999px;
}
.about-intro {
  grid-area: intro;
  min-width: 0;
  text-align: left;
  align-self: center;
}
.about-intro h2 {
  margin: 4px 0 0;
  font-size: clamp(22px, 4vw, 30px);
  line-height: 1.2;
}
.about-intro .lined-kicker {
  margin: 0 0 4px;
  justify-content: flex-start;
}
.about-text {
  grid-area: body;
  margin: 0;
  color: var(--ink);
  line-height: 1.6;
  font-size: 14.5px;
  font-weight: 500;
}
.about-bullets {
  grid-area: bullets;
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.about-bullets li {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 13px;
  color: var(--ink);
  line-height: 1.4;
}
.about-bullets .check {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: var(--botanical);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 10px;
  flex: 0 0 auto;
  margin-top: 1px;
}
.services-panel-solo {
  max-width: 920px;
  margin: 0 auto;
  height: auto;
}

.services-panel {
  background: linear-gradient(180deg, #eaf3ed 0%, #e3efe7 100%);
  border-radius: 22px;
  padding: 20px 16px 18px;
  border: 0;
  height: auto;
  display: flex;
  flex-direction: column;
}
.services-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  flex: 1;
}
.service-card {
  background: rgba(255,255,255,0.88);
  border: 0;
  border-radius: 14px;
  padding: 14px 10px;
  text-align: center;
  min-height: 92px;
  box-shadow: none;
}
.service-icon-wrap {
  width: 34px;
  height: 34px;
  margin: 0 auto 8px;
  border-radius: 999px;
  background: rgba(45, 106, 79, 0.1);
  display: grid;
  place-items: center;
}
.service-emoji { font-size: 19px; line-height: 1; }
.service-card h3 {
  margin: 0;
  font-size: 15px;
  line-height: 1.3;
  font-weight: 700;
  color: var(--forest-deep);
}

.gallery-section { background: transparent; }
.gallery-section .section-head.center { margin-bottom: 22px; }
.gallery-section .panel-sub {
  margin: 8px auto 0;
  max-width: 42ch;
  text-align: center;
}
.photos-preview {
  padding: 0; margin: 0;
  width: 100%; display: block; text-align: left;
  position: relative;
}
.photos-preview-tile {
  appearance: none; border: 0; padding: 0; margin: 0; cursor: pointer; display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4;
  max-height: 170px;
  border-radius: 14px;
  overflow: hidden;
  background: rgba(45, 106, 79, 0.06);
  box-shadow: none;
  justify-self: stretch;
}
.photos-preview-tile img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  border-radius: inherit;
}

.reviews-section {
  position: relative;
  background: linear-gradient(160deg, var(--forest-deep), var(--forest) 55%, #1f5a46);
  color: #fff;
  overflow: hidden;
}
.reviews-leaves {
  position: absolute;
  inset: 0;
  opacity: 0.12;
  background-image:
    radial-gradient(circle at 12% 20%, rgba(255,255,255,0.35) 0 1px, transparent 2px),
    radial-gradient(circle at 80% 30%, rgba(255,255,255,0.25) 0 1.5px, transparent 3px),
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cpath fill='%23ffffff' d='M40 20c8 22 6 40-4 56-12 18-28 30-42 36 16-5 32-16 41-34 8-15 10-32 5-58zm50 24c14 16 24 24 42 30-16 1-30-5-43-18-6-6-10-12-12-20 5 2 8 5 13 8z'/%3E%3C/svg%3E");
  background-size: 24px 24px, 36px 36px, 160px 160px;
  pointer-events: none;
}
.reviews-gold {
  margin: 8px 0 0;
  color: var(--gold);
  font-size: 14px;
  font-weight: 600;
}
.review-carousel {
  position: relative;
  display: grid;
  grid-template-columns: 36px 1fr 36px;
  gap: 8px;
  align-items: center;
}
.carousel-btn {
  appearance: none;
  border: 1px solid rgba(255,255,255,0.28);
  background: rgba(255,255,255,0.08);
  color: #fff;
  width: 36px;
  height: 36px;
  border-radius: 999px;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}
.review-track {
  display: grid;
  grid-template-columns: 1fr;
  gap: 12px;
}
.review-card {
  background: #fff;
  color: var(--ink);
  border-radius: 16px;
  padding: 18px 14px 14px;
  box-shadow: 0 12px 28px rgba(0,0,0,0.14);
  position: relative;
  text-align: left;
}
.review-card:nth-child(n + 2) { display: none; }
.review-mark {
  position: absolute;
  top: 4px;
  left: 12px;
  font-family: var(--serif);
  font-size: 42px;
  line-height: 1;
  color: var(--botanical);
  opacity: 0.45;
}
.review-row {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  margin-top: 10px;
}
.review-avatar {
  width: 48px;
  height: 48px;
  margin: 0;
  border-radius: 999px;
  background: var(--sage);
  color: var(--forest);
  display: grid;
  place-items: center;
  font-family: var(--serif);
  font-size: 16px;
  font-weight: 600;
  border: 2px solid #fff;
  box-shadow: 0 4px 12px rgba(20,54,40,0.1);
  flex: 0 0 auto;
}
.review-body { min-width: 0; }
.review-quote {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
}
.review-name {
  margin: 8px 0 0;
  font-size: 12px;
  font-weight: 700;
  color: var(--forest);
}
.review-dots {
  display: flex;
  justify-content: center;
  gap: 6px;
  margin-top: 16px;
  position: relative;
}
.review-dots .dot {
  appearance: none;
  border: 0;
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: rgba(255,255,255,0.35);
  padding: 0;
  cursor: pointer;
}
.review-dots .dot.active {
  width: 22px;
  background: var(--gold);
}
.media-carousel {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) 40px;
  gap: 10px;
  align-items: center;
  margin-top: 8px;
}
.media-carousel.no-arrows {
  grid-template-columns: minmax(0, 1fr);
}
.media-carousel.no-arrows .media-carousel-btn { display: none; }
.media-carousel-track {
  --media-gap: 16px;
  /* Items per view is CSS-only: --pv-m (mobile) / --pv-d (≥720px) set inline. */
  --per-view: var(--pv-m, 1);
  display: flex;
  gap: var(--media-gap);
  min-width: 0;
  /* Room so card shadows are not clipped by the scroll container. */
  padding: 6px 4px 30px;
  margin: -6px -4px -30px;
  scroll-padding-inline: 4px;
  overflow-x: auto;
  overflow-y: hidden;
  scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}
.media-carousel-track::-webkit-scrollbar { display: none; }
.media-carousel-track > * {
  flex: 0 0 calc((100% - (var(--per-view, 1) - 1) * var(--media-gap)) / var(--per-view, 1));
  min-width: 0;
  scroll-snap-align: start;
}
@media (min-width: 720px) {
  .media-carousel-track { --per-view: var(--pv-d, 2); }
  .media-carousel.no-arrows-desktop { grid-template-columns: minmax(0, 1fr); }
  .media-carousel.no-arrows-desktop .media-carousel-btn { display: none; }
}
.media-carousel-btn {
  appearance: none;
  border: 1px solid rgba(45, 106, 79, 0.28);
  background: #fff;
  color: var(--forest-deep);
  width: 40px;
  height: 40px;
  border-radius: 999px;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
  display: grid;
  place-items: center;
  box-shadow: 0 6px 16px rgba(20, 54, 40, 0.08);
  flex: 0 0 auto;
}
.media-carousel-btn:hover { background: var(--sage); }
.media-carousel-dark .media-carousel-btn {
  background: rgba(255,255,255,0.1);
  border-color: rgba(255,255,255,0.28);
  color: #fff;
  box-shadow: none;
}
.media-carousel-dark .media-carousel-btn:hover {
  background: rgba(255,255,255,0.18);
}
.say-video-card {
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.14);
  border-radius: 18px;
  overflow: hidden;
  padding: 10px;
  min-width: 0;
}
.say-video {
  width: 100%;
  max-height: 320px;
  border-radius: 12px;
  background: #000;
  display: block;
}
.say-video-name {
  margin: 10px 4px 2px;
  color: #f3e6c8;
  font-size: 13px;
  font-weight: 700;
}

.what-we-do-section {
  position: relative;
  background:
    linear-gradient(180deg, #f3efe6 0%, #faf7f1 48%, #eef5f0 100%);
  overflow: hidden;
}
.do-wash {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background:
    radial-gradient(ellipse 50% 40% at 12% 20%, rgba(45, 106, 79, 0.08), transparent 70%),
    radial-gradient(ellipse 45% 35% at 88% 75%, rgba(196, 165, 116, 0.14), transparent 72%);
}
.what-we-do-inner { position: relative; z-index: 1; }
.do-disclaimer {
  max-width: 46rem;
  margin: 28px auto 0;
  padding: 16px 20px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.6);
  border: 1px solid rgba(45, 106, 79, 0.18);
  text-align: center;
  color: var(--forest-deep);
  font-size: 13px;
  line-height: 1.6;
}
.do-disclaimer p { margin: 0 0 8px; }
.do-disclaimer p:not(.do-disclaimer-title) { text-align: justify; }
.do-disclaimer p:last-child { margin-bottom: 0; }
.do-disclaimer-title {
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #8a6d2f;
}
.lb-section {
  background: linear-gradient(180deg, #eef5f0 0%, #f8f6f0 100%);
}
.lb-tabs {
  display: inline-flex;
  gap: 8px;
  margin-top: 14px;
  padding: 4px;
  border-radius: 999px;
  background: rgba(27, 77, 62, 0.08);
}
.lb-tab {
  border: 0;
  background: transparent;
  color: var(--forest-deep);
  font-size: 13px;
  font-weight: 600;
  padding: 7px 16px;
  border-radius: 999px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.lb-tab.is-active {
  background: var(--forest-deep);
  color: #fff;
}
.lb-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
  gap: 20px;
  margin-top: 24px;
}
.lb-card {
  background: #fff;
  border-radius: 18px;
  padding: 20px;
  border: 1px solid rgba(45, 106, 79, 0.14);
  box-shadow: 0 10px 28px rgba(15, 42, 34, 0.06);
}
.lb-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
  padding-bottom: 12px;
  border-bottom: 1px solid rgba(45, 106, 79, 0.12);
}
.lb-badge {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: #edf6f0;
  display: grid;
  place-items: center;
  font-size: 20px;
  flex-shrink: 0;
}
.lb-card-head h3 {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--forest-deep);
}
.lb-card-head p {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: var(--muted);
}
.lb-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.lb-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #f9faf8;
}
.lb-rank {
  width: 26px;
  height: 26px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  background: #e6eee9;
  color: var(--forest-deep);
  flex-shrink: 0;
}
.lb-rank-1 { background: #f5c542; color: #3d2c00; }
.lb-rank-2 { background: #d4dce0; color: #2b3438; }
.lb-rank-3 { background: #dfab7e; color: #3f2108; }
.lb-name {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--forest-deep);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lb-val {
  font-size: 13px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  flex-shrink: 0;
}
.lb-val-score {
  background: #e6f4ec;
  color: #1b5e3c;
}
.lb-val-loss {
  background: #fef2e8;
  color: #b45309;
}
.do-kicker {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--botanical);
}
.do-sub {
  margin-left: auto;
  margin-right: auto;
  max-width: 40ch;
  text-align: center;
}
.do-transform-card {
  background: #fff;
  border: 1px solid rgba(27, 77, 62, 0.1);
  border-radius: 22px;
  padding: 12px 12px 14px;
  box-shadow: 0 14px 34px rgba(20, 54, 40, 0.08);
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.do-shot {
  position: relative;
  margin: 0;
  border-radius: 16px;
  overflow: hidden;
  background: rgba(45, 106, 79, 0.06);
}
.do-shot-single {
  width: 100%;
  height: 360px;
  display: flex;
  align-items: center;
  justify-content: center;
}
.do-shot-single img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
}
.do-transform-meta {
  margin-top: 12px;
  padding: 0 4px;
}
.do-transform-who {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
}
.do-transform-city {
  margin: 0;
  font-weight: 700;
  color: var(--forest-deep);
  font-size: 14px;
  letter-spacing: 0.02em;
  text-align: center;
}

.ratings-section {
  background: linear-gradient(180deg, #fafaf8 0%, #f3efe6 100%);
}
.ratings-kicker {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--botanical);
}
.ratings-sub {
  margin-left: auto;
  margin-right: auto;
  max-width: 40ch;
  text-align: center;
}
.rating-summary {
  text-align: center;
  margin: 8px auto 22px;
}
.rating-score {
  margin: 0;
  font-family: var(--serif);
  font-size: clamp(40px, 7vw, 52px);
  font-weight: 600;
  line-height: 1;
  color: var(--forest-deep);
}
.rating-stars {
  margin: 8px 0 0;
  color: var(--gold);
  font-size: 22px;
  letter-spacing: 0.08em;
  line-height: 1;
}
.rating-count {
  margin: 8px 0 0;
  color: var(--muted);
  font-size: 13px;
}
.ratings-empty {
  margin: 0 auto 18px;
  text-align: center;
  color: var(--muted);
  font-size: 14px;
}
.rating-card {
  background: #fff;
  border: 1px solid rgba(27, 77, 62, 0.1);
  border-radius: 18px;
  padding: 18px 16px 16px;
  box-shadow: 0 12px 28px rgba(20, 54, 40, 0.06);
  min-width: 0;
  text-align: left;
  height: 100%;
}
.rating-card-stars {
  margin: 0 0 10px;
  color: var(--gold);
  font-size: 16px;
  letter-spacing: 0.06em;
  line-height: 1;
}
.rating-card-quote {
  margin: 0;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.55;
}
.rating-card-name {
  margin: 14px 0 0;
  font-size: 13px;
  font-weight: 700;
  color: var(--forest-deep);
}
.ratings-cta {
  margin-top: 22px;
  text-align: center;
}
.ratings-cta .btn {
  min-width: 200px;
}

.faq-contact-section { background: var(--sage); }
.faq-contact-grid {
  display: grid;
  gap: 28px;
}
.faq-list { margin-top: 16px; display: grid; gap: 10px; }
.faq-item {
  border: 1px solid var(--line);
  border-radius: 14px;
  background: #fff;
  overflow: hidden;
  box-shadow: 0 6px 16px rgba(20,54,40,0.04);
}
.faq-q {
  width: 100%;
  appearance: none; border: 0; background: transparent;
  display: flex; justify-content: space-between; gap: 12px; align-items: center;
  text-align: left; padding: 16px 16px; font: inherit; font-weight: 700;
  cursor: pointer; color: var(--forest-deep);
}
.faq-plus {
  width: 28px; height: 28px; border-radius: 999px;
  background: var(--sage); color: var(--botanical);
  display: grid; place-items: center; flex: 0 0 auto; font-size: 18px;
}
.faq-a {
  margin: 0;
  padding: 0 16px 16px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.55;
}
.faq-wa-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #128C7E;
  font-weight: 700;
  text-decoration: none;
}
.faq-wa-cta:hover { text-decoration: underline; }
.faq-wa-cta svg { flex: 0 0 auto; }
.contact-list {
  list-style: none;
  margin: 18px 0 20px;
  padding: 0;
  display: grid;
  gap: 14px;
}
.contact-list li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}
.contact-ico {
  width: 36px; height: 36px; border-radius: 999px;
  background: #fff; border: 1px solid var(--line);
  display: grid; place-items: center; flex: 0 0 auto;
}
.contact-label {
  display: block;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--botanical);
  margin-bottom: 3px;
}
.contact-list a, .contact-list p {
  margin: 0;
  text-decoration: none;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.4;
  font-size: 14px;
}
.contact-sub {
  margin-top: 4px !important;
  font-weight: 500 !important;
  color: var(--muted) !important;
  font-size: 12px !important;
}
.faq-panel,
.contact-panel {
  min-width: 0;
}
.contact-panel {
  display: flex;
  flex-direction: column;
}
.contact-panel .btn {
  align-self: flex-start;
}
.map-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
}
.map-frame {
  position: relative;
  border-radius: 20px;
  overflow: hidden;
  min-height: 240px;
  flex: 1;
  background: #fff;
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
}
.map-frame iframe {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}
.map-directions {
  width: 100%;
  justify-content: center;
  text-align: center;
}
.map-fallback {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  text-align: center;
  gap: 6px;
  color: var(--muted);
  font-weight: 600;
  padding: 16px;
}

.site-footer {
  background: var(--forest-deep);
  color: #dceee4;
  padding: 42px 0 34px;
}
.footer-grid {
  display: grid;
  gap: 28px;
}
.footer-brand-block {
  display: grid;
  gap: 14px;
  justify-items: start;
}
.footer-logo-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.footer-logo-mark {
  display: block;
  width: 48px;
  height: 48px;
  object-fit: contain;
  background: transparent !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  padding: 0;
  flex: 0 0 auto;
}
.footer-logo-copy {
  min-width: 0;
  display: grid;
  gap: 2px;
}
.footer-logo-name {
  margin: 0;
  font-family: var(--sans);
  font-size: 20px;
  font-weight: 800;
  line-height: 1.15;
  letter-spacing: -0.01em;
  color: #fff;
}
.footer-logo-tag {
  margin: 0;
  font-family: var(--sans);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  color: rgba(220, 238, 228, 0.88);
}
.footer-copy { margin: 0; font-size: 12px; opacity: 0.7; }
.footer-label {
  margin: 0 0 12px;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--gold);
}
.footer-social { display: flex; flex-wrap: wrap; gap: 10px; }
.social-ico {
  width: 38px; height: 38px; border-radius: 999px;
  background: rgba(255,255,255,0.08);
  border: 1px solid rgba(255,255,255,0.16);
  display: grid; place-items: center;
  text-decoration: none;
  color: #fff;
}
.social-ico svg { display: block; }
.social-ico-linkedin {
  background: #0a66c2;
  border-color: #0a66c2;
  color: #fff;
}
.footer-muted { opacity: 0.7; font-size: 14px; }

.float-actions {
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 55;
  display: flex;
  flex-direction: column-reverse;
  gap: 12px;
  pointer-events: none;
}
.float-actions-hidden { display: none; }
.float-wa,
.float-call {
  width: 58px;
  height: 58px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  text-decoration: none;
  pointer-events: auto;
}
.float-wa {
  background: #25d366;
  color: #08381c;
  box-shadow: 0 14px 30px rgba(37,211,102,0.42);
}
.float-call {
  background: var(--botanical);
  color: #fff;
  box-shadow: 0 14px 30px rgba(45,106,79,0.35);
}

.share-sheet {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: grid;
  align-items: end;
  justify-items: center;
  padding: 12px;
}
.share-backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(10, 20, 14, 0.55);
  cursor: pointer;
}
.share-panel {
  position: relative;
  z-index: 1;
  width: min(440px, 100%);
  background: #fff;
  border-radius: 22px 22px 18px 18px;
  padding: 18px 18px 20px;
  box-shadow: 0 24px 60px rgba(0,0,0,0.22);
}
.share-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.share-panel-head h3 {
  margin: 0;
  font-family: var(--serif);
  font-size: 26px;
  font-weight: 600;
  color: var(--forest-deep);
}
.share-lead {
  margin: 8px 0 14px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.45;
}
.share-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.share-option {
  appearance: none;
  border: 1px solid var(--line);
  background: var(--offwhite);
  border-radius: 14px;
  padding: 12px 8px;
  display: grid;
  justify-items: center;
  gap: 8px;
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  color: var(--ink);
}
.share-option:hover { background: #fff; border-color: rgba(45, 106, 79, 0.28); }
.share-ico {
  width: 42px;
  height: 42px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  color: #fff;
}
.share-wa .share-ico { background: #25d366; color: #08381c; }
.share-ig .share-ico {
  background: linear-gradient(135deg, #f58529 0%, #dd2a7b 45%, #8134af 100%);
}
.share-fb .share-ico { background: #1877f2; }
.share-tg .share-ico { background: #2aabee; }
.share-sms .share-ico { background: var(--botanical); }
.share-copy .share-ico { background: #4b5d54; }
.share-more .share-ico { background: #1a2a22; }
.share-note {
  margin: 12px 0 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--forest);
  text-align: center;
}

.book-modal {
  position: fixed; inset: 0; z-index: 90;
  display: grid; place-items: center; padding: 16px;
}
.book-backdrop {
  position: absolute; inset: 0; border: 0;
  background: rgba(10, 20, 14, 0.55); cursor: pointer;
}
.book-panel {
  position: relative; z-index: 1;
  width: min(440px, 100%);
  background: #fff;
  border-radius: 22px;
  padding: 22px;
  box-shadow: 0 24px 60px rgba(0,0,0,0.22);
}
.book-panel-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.book-panel-head h3 {
  margin: 0;
  font-family: var(--serif);
  font-size: 28px;
  font-weight: 600;
  color: var(--forest-deep);
}
.book-close {
  appearance: none; border: 0; background: var(--sage);
  width: 34px; height: 34px; border-radius: 999px; cursor: pointer;
}
.book-lead { margin: 10px 0 16px; color: var(--muted); font-size: 14px; line-height: 1.5; }
.book-form { display: grid; gap: 12px; }
.book-field { display: grid; gap: 6px; font-size: 12px; font-weight: 700; color: var(--forest); }
.book-field input,
.book-field textarea {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 11px 12px;
  font: inherit;
  font-weight: 500;
  background: var(--offwhite);
}
.book-field input:disabled,
.book-field textarea:disabled { opacity: 0.7; }
.book-submit { width: 100%; margin-top: 4px; }
.book-error {
  margin: 0;
  color: #9b1c1c;
  font-size: 13px;
  line-height: 1.4;
}
.book-success { display: grid; gap: 10px; margin-top: 8px; }
.book-success-title {
  margin: 0;
  font-family: var(--serif);
  font-size: 24px;
  font-weight: 600;
  color: var(--forest-deep);
}
.book-success-lead {
  margin: 0 0 8px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.5;
}

/* Gallery / lightbox */
.photo-album-play {
  width: 52px; height: 52px; border-radius: 999px;
  background: rgba(15, 22, 18, 0.72); color: #fff;
  border: 2px solid rgba(255,255,255,0.88);
  display: grid; place-items: center; font-size: 16px; padding-left: 3px;
  box-shadow: 0 8px 24px rgba(0,0,0,0.35);
  pointer-events: none;
}
.gallery-videos {
  display: grid;
  gap: 10px;
  margin-bottom: 4px;
}
.gallery-tile.is-video {
  aspect-ratio: 16 / 9;
  min-height: 0;
  width: 100%;
  background: #0a100e;
}
.gallery-tile-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  background: #0a100e;
}
.gallery-shell {
  position: fixed; inset: 0; z-index: 70;
  background: #0f1612; color: #fff;
  display: flex; flex-direction: column;
  overflow: auto;
}
.gallery-brand {
  display: flex; align-items: center; gap: 10px;
  padding: 14px 16px; border-bottom: 1px solid rgba(255,255,255,0.08);
}
.gallery-brand-logo { width: 32px; height: 32px; object-fit: contain; }
.gallery-brand-name { margin: 0; font-family: var(--serif); font-weight: 600; flex: 1; font-size: 20px; }
.gallery-close, .lightbox-close {
  appearance: none; border: 0; background: rgba(255,255,255,0.1);
  color: #fff; border-radius: 999px; padding: 8px 12px; cursor: pointer; font-weight: 700;
}
.gallery-top { padding: 12px 12px 0; }
.gallery-tabs {
  display: flex; gap: 8px; overflow-x: auto; padding-bottom: 8px;
}
.gallery-tab {
  appearance: none; border: 0; background: rgba(255,255,255,0.08);
  color: #fff; border-radius: 999px; padding: 8px 12px; white-space: nowrap;
  font-weight: 600; cursor: pointer;
}
.gallery-tab.active { background: #25d366; color: #08381c; }
.gallery-masonry {
  padding: 12px;
  display: grid;
  gap: 8px;
  width: min(720px, 100%);
  margin: 0 auto;
}
.gallery-bento {
  display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 8px;
}
.gallery-bento.single { grid-template-columns: 1fr; }
.gallery-bento-right { display: grid; gap: 8px; }
.gallery-tile {
  appearance: none; border: 0; padding: 0; margin: 0;
  position: relative; overflow: hidden; border-radius: 12px;
  background: #1b2620; cursor: pointer; min-height: 88px;
}
.gallery-tile img { width: 100%; height: 100%; object-fit: cover; display: block; min-height: 88px; }
.gallery-tile.tall { min-height: 160px; }
.gallery-tile.wide { min-height: 96px; }
.gallery-tile.is-video.wide { min-height: 0; }
.gallery-tile .photo-album-play { position: absolute; inset: 0; margin: auto; }
.gallery-transforms { padding: 12px; display: grid; gap: 14px; }
.gallery-transform-card {
  background: rgba(255,255,255,0.05); border-radius: 16px; padding: 12px;
}
.gallery-transform-label { margin: 0 0 10px; font-weight: 700; }
.transform-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.transform-shot {
  appearance: none; border: 0; padding: 0; background: transparent; color: #fff;
  border-radius: 12px; overflow: hidden; cursor: pointer; text-align: left;
}
.transform-shot img { width: 100%; aspect-ratio: 3/4; object-fit: cover; display: block; }
.transform-shot span {
  display: block; padding: 8px 4px 2px; font-size: 12px; font-weight: 700; opacity: 0.85;
}
.lightbox {
  position: fixed; inset: 0; z-index: 80;
  display: grid; place-items: center;
}
.lightbox-backdrop {
  position: absolute; inset: 0; border: 0; background: rgba(0,0,0,0.72); cursor: pointer;
}
.lightbox-panel {
  position: relative; z-index: 1;
  width: min(560px, calc(100% - 32px));
  background: #0f1612; border-radius: 16px; overflow: hidden;
}
.lightbox-panel img, .intro-video {
  width: 100%; max-height: min(52vh, 420px); object-fit: contain; display: block; background: #000; margin: 0 auto;
}
.lightbox-bar {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 10px 12px;
}
.lightbox-nav {
  appearance: none; border: 0; background: rgba(255,255,255,0.1); color: #fff;
  border-radius: 999px; padding: 8px 12px; font-weight: 700; cursor: pointer;
}
.lightbox-meta { text-align: center; color: #fff; }
.lightbox-cap, .lightbox-count { margin: 0; font-size: 12px; }
.lightbox-close { position: absolute; top: 10px; right: 10px; }

@media (min-width: 720px) {
  .desk-nav { display: flex; }
  .btn.header-cta { display: inline-flex; margin-left: auto; }
  .menu-btn { display: none; }
  .hero { padding: 20px 0 0; }
  .hero-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(260px, 320px);
    gap: 12px 36px;
    align-items: start;
    min-height: 460px;
  }
  .hero-brand {
    grid-column: 1;
    grid-row: 1;
    padding-top: 28px;
  }
  .hero-copy {
    grid-column: 1;
    grid-row: 2;
    padding: 8px 0 48px;
  }
  .hero-visual {
    grid-column: 2;
    grid-row: 1 / span 2;
    width: 100%;
    max-width: 300px;
    margin: 28px auto 48px;
    justify-self: center;
    align-self: center;
  }
  .hero-photo-wrap {
    aspect-ratio: 4 / 5;
    max-height: 380px;
    border-radius: 32px;
  }
  .hero-wave {
    /* Keep wash subtle so it doesn’t look like a blur around the portrait. */
    right: -6%;
    bottom: -18%;
    width: min(36vw, 380px);
    height: min(28vw, 280px);
    opacity: 0.45;
    filter: blur(2px);
  }
  .trust-row {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0;
    align-items: center;
  }
  .trust-item {
    gap: 10px;
    padding: 0 14px;
    border-right: 1px solid rgba(45, 106, 79, 0.14);
  }
  .trust-item:first-child { padding-left: 0; }
  .trust-item:last-child {
    padding-right: 0;
    border-right: 0;
  }
  /* Keep About + Services stacked until wide desktop — tablet side-by-side was too tight */
  .about-services-grid {
    grid-template-columns: 1fr;
    gap: 24px;
    align-items: start;
  }
  .about-col {
    grid-template-columns: 104px minmax(0, 1fr);
    grid-template-areas:
      "photo intro"
      "photo body"
      "photo bullets";
    column-gap: 18px;
    row-gap: 8px;
  }
  .about-photo-wrap,
  .about-media { width: 104px; height: 104px; }
  .about-intro { align-self: start; padding-top: 4px; }
  .services-panel { height: auto; }
  .services-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .services-panel .panel-cta { margin-top: 14px; }
  .photos-preview {
    max-width: 560px;
    margin-left: auto;
    margin-right: auto;
  }
  .photos-preview-tile {
    max-height: none;
    aspect-ratio: auto;
    height: 168px;
    border-radius: 14px;
  }
  .review-track { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
  .media-carousel-track { --media-gap: 18px; }
  .review-card:nth-child(n + 2) { display: block; }
  .faq-contact-grid {
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
    gap: 28px;
    align-items: start;
  }
  .map-panel {
    grid-column: 1 / -1;
  }
  .map-frame {
    min-height: 280px;
    height: 280px;
    flex: 0 0 auto;
  }
  .footer-grid { grid-template-columns: 1.4fr 1fr; gap: 28px; align-items: start; }
}

/* Web (≥720px): cap What We Say / What We Do card size so a single item
   doesn't stretch across the whole shell. Mobile sizes are unchanged. */
@media (min-width: 720px) {
  .media-carousel-track > .say-video-card,
  .media-carousel-track > .do-transform-card {
    max-width: 520px;
    margin-inline: auto;
  }
  .say-video { max-height: 250px; object-fit: contain; }
  .say-video-card { padding: 8px; }
  .do-transform-card { padding: 10px 10px 12px; }
  /* Uniform height across all cards; object-fit: contain avoids cropping. */
  .do-shot-single { height: 380px; }
}

@media (min-width: 980px) {
  .about-services-grid {
    grid-template-columns: 1fr;
    gap: 36px;
    align-items: start;
  }
  .about-col {
    grid-template-columns: 120px minmax(0, 1fr);
    grid-template-areas:
      "photo intro"
      "photo body"
      "photo bullets";
    column-gap: 20px;
    row-gap: 10px;
  }
  .about-photo-wrap,
  .about-media { width: 120px; height: 120px; }
  .about-fallback { font-size: 32px; }
  .about-intro h2 { font-size: 30px; }
  .services-panel {
    height: auto;
    padding: 24px 22px 20px;
    align-self: start;
  }
  .photos-preview { max-width: 600px; }
  .photos-preview-tile { height: 180px; border-radius: 14px; }
  .gallery-masonry { width: min(760px, 100%); }
  .gallery-tile.tall { min-height: 180px; }
  .gallery-tile.wide { min-height: 108px; }
  .lightbox-panel { width: min(600px, calc(100% - 40px)); }
  .faq-contact-grid {
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr) minmax(0, 1fr);
    gap: 28px;
    align-items: stretch;
  }
  .faq-contact-grid.no-map {
    grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.95fr);
  }
  .faq-panel,
  .contact-panel,
  .map-panel {
    height: 100%;
  }
  .contact-panel .btn {
    margin-top: auto;
  }
  .map-panel {
    grid-column: auto;
    min-height: 0;
    height: auto;
    align-self: stretch;
  }
  .map-frame {
    min-height: 0;
    height: auto;
    flex: 1 1 auto;
  }
}

@media (max-width: 719px) {
  .shell { width: min(1140px, calc(100% - 28px)); }
  :root { --header-h: 64px; }
  .header-row { gap: 10px; }
  .brand-logo { width: 40px; height: 40px; }
  .brand-name { font-size: 15px; }
  .brand-tag { font-size: 10.5px; }
  .section { padding: 36px 0; }
  .section-head.center { margin-bottom: 20px; }
  .section-head h2,
  .services-panel h2,
  .contact-panel h2,
  .faq-panel h2 {
    font-size: clamp(24px, 7vw, 30px);
  }

  .hero { padding: 8px 0 0; }
  .hero-grid {
    grid-template-columns: 1fr;
    align-items: center;
    gap: 2px;
  }
  .hero-visual {
    order: -1;
    width: min(58%, 210px);
    margin: 8px auto 0;
  }
  .hero-photo-wrap {
    aspect-ratio: 4 / 5;
    border-radius: 26px;
  }
  .hero-brand {
    gap: 8px;
    margin: 0 auto;
    justify-items: center;
    text-align: center;
    max-width: 100%;
    padding-top: 6px;
  }
  .hero-copy {
    text-align: center;
    padding: 10px 0 26px;
  }
  .hero-coach-row {
    justify-content: center;
  }
  .hero-rate-wrap,
  .hero-rate-wrap-brand {
    align-items: center;
    width: 100%;
  }
  .biz-listing-title-row {
    justify-content: center;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 6px 8px;
  }
  .biz-listing-name {
    flex: 0 1 auto;
    min-width: 0;
  }
  .biz-listing-name::after {
    margin-left: auto;
    margin-right: auto;
  }
  .biz-listing-kicker { justify-content: center; text-align: center; }
  .biz-listing-meta-row { gap: 6px 8px; justify-content: center; }
  .biz-listing-review-inline {
    margin: 0;
  }
  .biz-listing-name {
    font-family: var(--serif);
    font-size: clamp(30px, 8.2vw, 38px);
    font-weight: 600;
    font-style: normal;
    letter-spacing: -0.01em;
    color: var(--forest-deep);
    line-height: 1.08;
  }
  .biz-listing-name::after {
    width: min(68%, 8rem);
    height: 9px;
    margin-left: auto;
    margin-right: auto;
  }
  .biz-listing-review { justify-content: center; gap: 6px; }
  .biz-listing-review-inline {
    justify-content: flex-start;
    gap: 7px;
    flex-wrap: nowrap;
  }
  .biz-rating-badge {
    padding: 4px 9px;
  }
  .biz-rating-badge .biz-listing-score {
    font-size: 12.5px;
  }
  .biz-listing-review-inline .biz-listing-count {
    font-size: 12.5px;
  }
  .biz-listing-place {
    justify-content: center;
    max-width: min(100%, 22rem);
    padding: 0;
    border: 0;
    background: transparent;
    font-size: 15px;
    font-weight: 700;
    color: var(--forest-deep);
  }
  .biz-listing-place svg { width: 16px; height: 16px; }
  .biz-listing-score { font-size: 16px; }
  .biz-listing-count { font-size: 14px; color: var(--forest-deep); }
  .biz-star { width: 20px; height: 20px; }
  .hero-role-line {
    font-size: 17px;
    margin-bottom: 12px;
  }
  .hero-tagline { gap: 4px; }
  .hero-h1-main {
    font-size: clamp(28px, 7.6vw, 36px);
    line-height: 1.14;
  }
  .hero-h1-script {
    font-size: clamp(28px, 7.6vw, 36px);
    line-height: 1.14;
  }
  .trust-row { display: none; }
  .hero-lead {
    margin: 12px auto 0;
    font-size: 15.5px;
    line-height: 1.55;
    max-width: 34ch;
    color: var(--ink);
  }
  .hero-coach-text { font-size: 15px; }
  .hero-actions {
    margin-top: 12px;
    width: 100%;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    align-items: stretch;
    gap: 8px;
  }
  .hero-actions .btn {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 44px;
    height: 44px;
    margin: 0;
    padding: 0 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    font-size: 13px;
    font-weight: 700;
    line-height: 1;
    border-radius: 999px;
    border-width: 1.5px;
    border-style: solid;
    white-space: nowrap;
    transform: none;
  }
  .hero-actions .btn:hover { transform: none; }
  .hero-actions .btn-whatsapp,
  .hero-actions .btn-call,
  .hero-actions .btn-book {
    border-color: transparent;
  }
  .hero-actions .btn svg {
    width: 15px;
    height: 15px;
    flex: 0 0 auto;
    display: block;
  }
  .hero-actions .btn-label-full { display: none; }
  .hero-actions .btn-label-short {
    display: inline;
    line-height: 1;
  }
  .hero-actions .btn-book {
    background: #2f6bff;
    color: #fff;
  }
  /* Same photo fade as base — do not swap crop/vignette on mobile. */
  /* Keep floating WhatsApp / Call on mobile for quick contact. */
  .float-actions {
    right: 14px;
    bottom: 16px;
  }
  .float-wa,
  .float-call {
    width: 54px;
    height: 54px;
  }

  /* Soften leaf band so About copy stays readable on phones. */
  .page-leaf {
    opacity: 0.18;
    width: min(30vw, 110px);
  }
  .page-glow { opacity: 0.28; }
  .page-wave-foot { opacity: 0.45; }
  .about-photo-wrap::before { opacity: 0.45; }

  /* About mobile: avatar | title row, then full-width text + bullets */
  .about-services-grid { gap: 18px; }
  .about-col {
    grid-template-columns: 72px minmax(0, 1fr);
    grid-template-areas:
      "photo intro"
      "body body"
      "bullets bullets";
    column-gap: 12px;
    row-gap: 10px;
    background: rgba(250, 250, 248, 0.94);
    border: 1px solid rgba(45, 106, 79, 0.08);
    border-radius: 18px;
    padding: 14px 12px 14px;
  }
  .about-photo-wrap,
  .about-media {
    width: 72px;
    height: 72px;
    margin: 0;
  }
  .about-fallback { font-size: 22px; }
  .about-intro { align-self: center; }
  .about-intro h2 { font-size: 22px; }
  .about-intro .lined-kicker {
    font-size: 11px;
    gap: 6px;
  }
  .about-intro .lined-kicker::before,
  .about-intro .lined-kicker::after {
    flex: 0 0 10px;
  }
  .about-text {
    font-size: 15px;
    color: var(--ink);
    line-height: 1.65;
  }
  .about-bullets { gap: 8px; }
  .about-bullets li { font-size: 14px; }

  .services-panel {
    height: auto;
    padding: 18px 14px 16px;
    border-radius: 18px;
  }
  .services-grid {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .service-card {
    min-height: 0;
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    text-align: left;
    padding: 14px 14px;
  }
  .service-icon-wrap { margin: 0; }
  .service-card h3 { font-size: 16px; }

  /* Gallery mobile: keep compact strip — do not inherit desktop fill/blend */
  .media-carousel-track { --media-gap: 10px; }
  .photos-preview-tile {
    max-height: 148px;
    aspect-ratio: 3 / 4;
    border-radius: 14px;
  }

  .media-carousel {
    grid-template-columns: 34px minmax(0, 1fr) 34px;
    gap: 6px;
  }
  .media-carousel.no-arrows { grid-template-columns: minmax(0, 1fr); }
  .media-carousel-btn { width: 34px; height: 34px; font-size: 20px; }
  .say-video { max-height: 240px; }

  .faq-contact-section { padding: 36px 0; }
  .faq-contact-grid { gap: 18px; }
  .faq-panel,
  .contact-panel {
    background: #fff;
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 18px 16px 16px;
    box-shadow: 0 8px 20px rgba(20, 54, 40, 0.04);
  }
  .faq-q {
    padding: 14px 14px;
    font-size: 14px;
    gap: 10px;
  }
  .faq-a { font-size: 13px; padding: 0 14px 14px; }
  .contact-list { margin: 14px 0 0; gap: 12px; }
  .map-panel { gap: 10px; }
  .map-frame {
    min-height: 220px;
    height: 220px;
    flex: 0 0 auto;
    border-radius: 16px;
  }
  .map-directions {
    padding: 13px 18px;
    font-size: 13px;
  }

  .site-footer { padding: 32px 0 88px; }
  .footer-grid { gap: 22px; text-align: center; }
  .footer-brand-block {
    display: grid;
    justify-items: center;
  }
  .footer-logo-row {
    justify-content: center;
    text-align: left;
  }
  .footer-social { justify-content: center; }
  .share-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .share-option { padding: 10px 6px; font-size: 11.5px; }
  .share-ico { width: 40px; height: 40px; }
}

@media (max-width: 560px) {
  .shell { width: calc(100% - 24px); }
  .hero-visual { width: min(56%, 200px); }
  .about-col {
    grid-template-columns: 64px minmax(0, 1fr);
    column-gap: 10px;
  }
  .about-photo-wrap,
  .about-media {
    width: 64px;
    height: 64px;
  }
  .about-intro h2 { font-size: 20px; }
  .about-text { font-size: 14.5px; color: var(--ink); }
  .photos-preview-tile { max-height: 132px; }
}

`;
