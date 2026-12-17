import {
  ATTACHMENT_CATEGORIES,
  detectAttachmentType,
} from '../../../shared/utils/fileAttachmentMeta.js';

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

/** Must match backend REPOSITORY_PAGE_SIZES. */
export const PAGE_SIZE_OPTIONS = Object.freeze([5, 10, 20]);
export const DEFAULT_PAGE_SIZE = 5;

/** Autocomplete debounce + result cap (matches backend). */
export const REPOSITORY_SUGGEST_DEBOUNCE_MS = 300;
export const REPOSITORY_SUGGEST_LIMIT = 10;

/**
 * Local name/description matches for autocomplete (current list page / cache).
 * Used for instant UI and as fallback when suggest API is unavailable.
 * @param {Array<{ id?: number, originalFileName?: string, description?: string }>} files
 * @param {string} rawQuery
 * @param {number} [limit]
 * @returns {Array<{ id: number, originalFileName: string, description: string }>}
 */
export function matchRepositoryNameSuggestions(files, rawQuery, limit = REPOSITORY_SUGGEST_LIMIT) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (!q || !Array.isArray(files) || files.length === 0) return [];
  const max = Math.min(Math.max(Number(limit) || REPOSITORY_SUGGEST_LIMIT, 1), REPOSITORY_SUGGEST_LIMIT);
  const out = [];
  for (const file of files) {
    const id = Number(file?.id);
    const name = String(file?.originalFileName || '').trim();
    const description = String(file?.description || '').trim();
    if (!Number.isFinite(id) || id <= 0 || !name) continue;
    const haystack = `${name} ${description}`.toLowerCase();
    if (!haystack.includes(q)) continue;
    out.push({ id, originalFileName: name, description });
    if (out.length >= max) break;
  }
  return out;
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function isRepositoryLink(file) {
  return String(file?.resourceType || '').toLowerCase() === 'link'
    || String(file?.extension || '').toLowerCase() === 'url';
}

export function repositoryLinkHost(url) {
  try {
    return new URL(String(url || '').trim()).hostname || '';
  } catch {
    return '';
  }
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

/**
 * Determine whether a file can be previewed inline inside the Repository modal.
 * @param {string|null|undefined} ext
 * @param {string|null|undefined} [mimeType]
 * @returns {'image'|'video'|'audio'|'pdf'|'text'|'sheet'|'document'|'presentation'|null}
 */
export function previewKindForExtension(ext, mimeType = '') {
  const info = detectAttachmentType({ extension: ext, mimeType });
  switch (info.category) {
    case ATTACHMENT_CATEGORIES.IMAGE:
      return 'image';
    case ATTACHMENT_CATEGORIES.VIDEO:
      return 'video';
    case ATTACHMENT_CATEGORIES.AUDIO:
      return 'audio';
    case ATTACHMENT_CATEGORIES.PDF:
      return 'pdf';
    case ATTACHMENT_CATEGORIES.TEXT:
      return 'text';
    case ATTACHMENT_CATEGORIES.SPREADSHEET:
      return info.extension === 'xls' ? null : 'sheet';
    case ATTACHMENT_CATEGORIES.DOCUMENT:
      return info.extension === 'docx' ? 'document' : null;
    case ATTACHMENT_CATEGORIES.PRESENTATION:
      return info.extension === 'pptx' ? 'presentation' : null;
    default:
      return null;
  }
}

/**
 * Compact signature for silent real-time sync comparison so unchanged polls do
 * not trigger redundant list re-renders.
 */
export function buildRepositoryListSignature(files) {
  if (!Array.isArray(files) || files.length === 0) return '';
  return files
    .map((f) => [
      f?.id ?? '',
      f?.fileSizeBytes ?? '',
      f?.description ?? '',
      f?.resourceType ?? '',
      f?.externalUrl ?? '',
      f?.accessMode ?? '',
      f?.accessPositionCode ?? '',
      f?.createdAt ?? '',
    ].join(':'))
    .join('|');
}

export function hasRepositoryListChanged(prevFiles, nextFiles) {
  return buildRepositoryListSignature(prevFiles) !== buildRepositoryListSignature(nextFiles);
}

/**
 * Optimistically insert a freshly uploaded file into the current list when
 * active filters permit it, so the uploader sees it immediately.
 */
export function mergeUploadedRepositoryFile(
  prevFiles,
  uploadedFile,
  { sort = 'newest', search = '', extension = '' } = {},
) {
  const list = Array.isArray(prevFiles) ? prevFiles : [];
  if (!uploadedFile || uploadedFile.id == null) return list;

  const extFilter = String(extension || '').trim().toLowerCase();
  const fileExt = String(uploadedFile.extension || '').trim().toLowerCase();
  if (extFilter && fileExt !== extFilter) return list;

  const q = String(search || '').trim().toLowerCase();
  if (q) {
    const haystack = [
      uploadedFile.originalFileName,
      uploadedFile.description,
      uploadedFile.ownerName,
    ].map((v) => String(v || '').toLowerCase()).join(' ');
    if (!haystack.includes(q)) return list;
  }

  const deduped = list.filter((item) => Number(item?.id) !== Number(uploadedFile.id));
  if (String(sort || 'newest').toLowerCase() === 'oldest') {
    return [...deduped, uploadedFile];
  }
  return [uploadedFile, ...deduped];
}

export function removeDeletedRepositoryFile(prevFiles, deletedId) {
  if (!Array.isArray(prevFiles)) return [];
  const targetId = Number(deletedId);
  return prevFiles.filter((item) => Number(item?.id) !== targetId);
}
