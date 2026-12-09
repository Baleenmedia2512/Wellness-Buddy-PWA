export const REPOSITORY_FLAG = 'ff.repository';

/** Match backend ACCESS_PRESETS — every catalog level as “& above”. */
export const ACCESS_PRESETS = Object.freeze([
  { id: 'guest-above', label: 'All' },
  { id: 'pc-above', label: 'PC & above' },
  { id: 'associate-above', label: 'Assoc & above' },
  { id: 'sv-above', label: 'SV & above' },
  { id: 'wt-above', label: 'WT & above' },
  { id: 'awt-above', label: 'AWT & above' },
  { id: 'get-above', label: 'GET & above' },
  { id: 'get-2500-above', label: 'GET 2500 & above' },
  { id: 'mill-above', label: 'MILL & above' },
  { id: 'mill-7500-above', label: 'MILL 7500 & above' },
  { id: 'pt-above', label: 'PT' }, // highest catalog rank — nothing above
]);

/** Individual exact-level options (Community Position catalog) — multi-select. */
export const INDIVIDUAL_POSITIONS = Object.freeze([
  'GUEST',
  'PC',
  'ASSOCIATE',
  'SV',
  'WT',
  'AWT',
  'GET',
  'GET 2500',
  'MILL',
  'MILL 7500',
  'PT',
]);

export const SORT_OPTIONS = Object.freeze([
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'name', label: 'Name' },
  { id: 'size', label: 'Size' },
]);

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

const IMAGE_PREVIEW_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO_PREVIEW_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v']);

/**
 * Determine whether a file can be previewed inline inside the Repository modal.
 * @param {string|null|undefined} ext
 * @returns {'image'|'video'|'pdf'|'text'|null}
 */
export function previewKindForExtension(ext) {
  const e = String(ext || '').trim().toLowerCase();
  if (IMAGE_PREVIEW_EXTS.has(e)) return 'image';
  if (VIDEO_PREVIEW_EXTS.has(e)) return 'video';
  if (e === 'pdf') return 'pdf';
  if (e === 'txt') return 'text';
  if (e === 'csv' || e === 'xlsx') return 'sheet';
  return null;
}
