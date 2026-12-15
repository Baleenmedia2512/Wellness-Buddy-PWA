/**
 * Pure metadata, MIME-first file-type detection, formatting, and security guards
 * for WhatsApp-style file attachment previews across Wellness Valley.
 */

export const ATTACHMENT_CATEGORIES = Object.freeze({
  IMAGE: 'image',
  PDF: 'pdf',
  VIDEO: 'video',
  AUDIO: 'audio',
  DOCUMENT: 'document',
  SPREADSHEET: 'spreadsheet',
  PRESENTATION: 'presentation',
  TEXT: 'text',
  ARCHIVE: 'archive',
  APK: 'apk',
  GENERIC: 'generic',
});

export const PREVIEW_BYTE_LIMITS = Object.freeze({
  image: 12 * 1024 * 1024,
  pdf: 10 * 1024 * 1024,
  document: 6 * 1024 * 1024,
  presentation: 8 * 1024 * 1024,
  spreadsheet: 4 * 1024 * 1024,
  text: 1024 * 1024,
});

const MIME_MAP = Object.freeze({
  'application/pdf': ATTACHMENT_CATEGORIES.PDF,
  'application/msword': ATTACHMENT_CATEGORIES.DOCUMENT,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ATTACHMENT_CATEGORIES.DOCUMENT,
  'application/vnd.ms-excel': ATTACHMENT_CATEGORIES.SPREADSHEET,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ATTACHMENT_CATEGORIES.SPREADSHEET,
  'text/csv': ATTACHMENT_CATEGORIES.SPREADSHEET,
  'application/csv': ATTACHMENT_CATEGORIES.SPREADSHEET,
  'application/vnd.ms-powerpoint': ATTACHMENT_CATEGORIES.PRESENTATION,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ATTACHMENT_CATEGORIES.PRESENTATION,
  'application/vnd.android.package-archive': ATTACHMENT_CATEGORIES.APK,
  'application/vnd.rar': ATTACHMENT_CATEGORIES.ARCHIVE,
  'application/x-rar-compressed': ATTACHMENT_CATEGORIES.ARCHIVE,
  'application/x-7z-compressed': ATTACHMENT_CATEGORIES.ARCHIVE,
  'application/x-executable': ATTACHMENT_CATEGORIES.GENERIC,
  'application/x-msdownload': ATTACHMENT_CATEGORIES.GENERIC,
  'image/jpeg': ATTACHMENT_CATEGORIES.IMAGE,
  'image/jpg': ATTACHMENT_CATEGORIES.IMAGE,
  'image/png': ATTACHMENT_CATEGORIES.IMAGE,
  'image/webp': ATTACHMENT_CATEGORIES.IMAGE,
  'image/gif': ATTACHMENT_CATEGORIES.IMAGE,
  'video/mp4': ATTACHMENT_CATEGORIES.VIDEO,
  'video/quicktime': ATTACHMENT_CATEGORIES.VIDEO,
  'video/webm': ATTACHMENT_CATEGORIES.VIDEO,
  'video/x-m4v': ATTACHMENT_CATEGORIES.VIDEO,
  'audio/mpeg': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/mp3': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/wav': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/x-wav': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/wave': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/mp4': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/x-m4a': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/m4a': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/aac': ATTACHMENT_CATEGORIES.AUDIO,
  'audio/ogg': ATTACHMENT_CATEGORIES.AUDIO,
});

const EXT_MAP = Object.freeze({
  pdf: ATTACHMENT_CATEGORIES.PDF,
  doc: ATTACHMENT_CATEGORIES.DOCUMENT,
  docx: ATTACHMENT_CATEGORIES.DOCUMENT,
  xls: ATTACHMENT_CATEGORIES.SPREADSHEET,
  xlsx: ATTACHMENT_CATEGORIES.SPREADSHEET,
  csv: ATTACHMENT_CATEGORIES.SPREADSHEET,
  ppt: ATTACHMENT_CATEGORIES.PRESENTATION,
  pptx: ATTACHMENT_CATEGORIES.PRESENTATION,
  jpg: ATTACHMENT_CATEGORIES.IMAGE,
  jpeg: ATTACHMENT_CATEGORIES.IMAGE,
  png: ATTACHMENT_CATEGORIES.IMAGE,
  webp: ATTACHMENT_CATEGORIES.IMAGE,
  gif: ATTACHMENT_CATEGORIES.IMAGE,
  mp4: ATTACHMENT_CATEGORIES.VIDEO,
  mov: ATTACHMENT_CATEGORIES.VIDEO,
  webm: ATTACHMENT_CATEGORIES.VIDEO,
  m4v: ATTACHMENT_CATEGORIES.VIDEO,
  mp3: ATTACHMENT_CATEGORIES.AUDIO,
  wav: ATTACHMENT_CATEGORIES.AUDIO,
  m4a: ATTACHMENT_CATEGORIES.AUDIO,
  ogg: ATTACHMENT_CATEGORIES.AUDIO,
  aac: ATTACHMENT_CATEGORIES.AUDIO,
  zip: ATTACHMENT_CATEGORIES.ARCHIVE,
  rar: ATTACHMENT_CATEGORIES.ARCHIVE,
  '7z': ATTACHMENT_CATEGORIES.ARCHIVE,
  txt: ATTACHMENT_CATEGORIES.TEXT,
  apk: ATTACHMENT_CATEGORIES.APK,
});

const CONTAINER_OR_GENERIC_MIMES = new Set([
  '',
  'application/octet-stream',
  'binary/octet-stream',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-ole-storage',
]);

const OOXML_OR_ZIP_EXTS = new Set(['docx', 'xlsx', 'pptx', 'apk', 'zip']);
const OLE2_EXTS = new Set(['doc', 'xls', 'ppt']);

export function extractExtension({ extension, fileName } = {}) {
  const explicit = String(extension || '').trim().toLowerCase().replace(/^\./, '');
  if (explicit) return explicit;
  const name = String(fileName || '').trim().split('?')[0];
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeMimeType(mimeType) {
  return String(mimeType || '').split(';')[0].trim().toLowerCase();
}

/**
 * Determine attachment preview category using MIME type as primary detection
 * and file extension as fallback / container disambiguation.
 */
export function detectAttachmentType({ mimeType, extension, fileName } = {}) {
  const mime = normalizeMimeType(mimeType);
  const ext = extractExtension({ extension, fileName });

  if (mime === 'text/plain') {
    return {
      category: ext === 'csv' ? ATTACHMENT_CATEGORIES.SPREADSHEET : ATTACHMENT_CATEGORIES.TEXT,
      mimeType: mime,
      extension: ext || 'txt',
      detectedBy: 'mime',
      isExecutablePackage: false,
    };
  }

  if (mime && MIME_MAP[mime]) {
    const category = MIME_MAP[mime];
    return {
      category,
      mimeType: mime,
      extension: ext,
      detectedBy: 'mime',
      isExecutablePackage: category === ATTACHMENT_CATEGORIES.APK,
    };
  }

  if (mime && mime.startsWith('video/')) {
    return {
      category: ATTACHMENT_CATEGORIES.VIDEO,
      mimeType: mime,
      extension: ext,
      detectedBy: 'mime',
      isExecutablePackage: false,
    };
  }

  if (mime && mime.startsWith('audio/')) {
    return {
      category: ATTACHMENT_CATEGORIES.AUDIO,
      mimeType: mime,
      extension: ext,
      detectedBy: 'mime',
      isExecutablePackage: false,
    };
  }

  if (mime && mime.startsWith('image/') && !mime.includes('svg')) {
    return {
      category: ATTACHMENT_CATEGORIES.IMAGE,
      mimeType: mime,
      extension: ext,
      detectedBy: 'mime',
      isExecutablePackage: false,
    };
  }

  // Container / generic MIMEs use extension only for their known safe family.
  if (mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    const zipFamily = OOXML_OR_ZIP_EXTS.has(ext) ? EXT_MAP[ext] : ATTACHMENT_CATEGORIES.ARCHIVE;
    return {
      category: zipFamily,
      mimeType: mime,
      extension: ext || 'zip',
      detectedBy: 'mime+ext',
      isExecutablePackage: zipFamily === ATTACHMENT_CATEGORIES.APK,
    };
  }

  if (mime === 'application/x-ole-storage') {
    const oleFamily = OLE2_EXTS.has(ext) ? EXT_MAP[ext] : ATTACHMENT_CATEGORIES.DOCUMENT;
    return {
      category: oleFamily,
      mimeType: mime,
      extension: ext || 'doc',
      detectedBy: 'mime+ext',
      isExecutablePackage: false,
    };
  }

  // Unknown non-generic MIME (never let an arbitrary binary/script MIME pretend to be image/pdf).
  if (mime && !CONTAINER_OR_GENERIC_MIMES.has(mime)) {
    return {
      category: ATTACHMENT_CATEGORIES.GENERIC,
      mimeType: mime,
      extension: ext,
      detectedBy: 'mime',
      isExecutablePackage: false,
    };
  }

  // Extension fallback when MIME is absent or application/octet-stream.
  const fallbackCategory = EXT_MAP[ext] || ATTACHMENT_CATEGORIES.GENERIC;
  return {
    category: fallbackCategory,
    mimeType: mime || 'application/octet-stream',
    extension: ext,
    detectedBy: ext ? 'extension' : 'fallback',
    isExecutablePackage: fallbackCategory === ATTACHMENT_CATEGORIES.APK,
  };
}

export function formatAttachmentBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n === 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatMediaDuration(seconds) {
  const total = Number(seconds);
  if (!Number.isFinite(total) || total <= 0) return '';
  const rounded = Math.round(total);
  const hrs = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Guard against fetching huge files solely to build card thumbnails.
 */
export function shouldAutoFetchPreviewBytes({ category, extension, fileSizeBytes }) {
  const size = Number(fileSizeBytes);
  if (Number.isFinite(size) && size <= 0) return false;

  const limit = PREVIEW_BYTE_LIMITS[category];
  if (!limit) return false;
  if (Number.isFinite(size) && size > limit) return false;

  const ext = String(extension || '').toLowerCase();
  if (category === ATTACHMENT_CATEGORIES.DOCUMENT && ext === 'doc') return false;
  if (category === ATTACHMENT_CATEGORIES.PRESENTATION && ext === 'ppt') return false;
  if (category === ATTACHMENT_CATEGORIES.SPREADSHEET && ext === 'xls') return false;
  return true;
}

/**
 * Normalize either a Repository file row or a generic chat/message attachment object.
 */
export function normalizeAttachmentMeta(rawFile) {
  const item = rawFile && typeof rawFile === 'object' ? rawFile : {};
  const fileName = String(
    item.originalFileName || item.fileName || item.name || item.title || '',
  ).trim() || 'Untitled file';

  const typeInfo = detectAttachmentType({
    mimeType: item.mimeType || item.contentType || item.type,
    extension: item.extension,
    fileName,
  });

  const fileSizeBytes = Number(item.fileSizeBytes ?? item.sizeBytes ?? item.size);
  const pageCount = Number(item.pageCount);
  const slideCount = Number(item.slideCount);
  const durationSeconds = Number(item.durationSeconds ?? item.duration);

  return {
    id: item.id ?? null,
    fileName,
    extension: typeInfo.extension,
    extensionLabel: typeInfo.extension ? typeInfo.extension.toUpperCase() : 'FILE',
    mimeType: typeInfo.mimeType,
    category: typeInfo.category,
    isExecutablePackage: typeInfo.isExecutablePackage,
    fileSizeBytes: Number.isFinite(fileSizeBytes) && fileSizeBytes >= 0 ? fileSizeBytes : null,
    fileSizeLabel: Number.isFinite(fileSizeBytes) && fileSizeBytes >= 0
      ? formatAttachmentBytes(fileSizeBytes)
      : '',
    description: String(item.description || '').trim(),
    ownerName: item.ownerName ? String(item.ownerName).trim() : '',
    createdAt: item.createdAt || null,
    pageCount: Number.isFinite(pageCount) && pageCount > 0 ? Math.round(pageCount) : null,
    slideCount: Number.isFinite(slideCount) && slideCount > 0 ? Math.round(slideCount) : null,
    durationSeconds: Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : null,
    durationLabel: formatMediaDuration(durationSeconds),
    previewUrl: item.previewUrl || item.thumbnailUrl || item.url || item.src || null,
  };
}

export function getAttachmentBadgeTheme(category) {
  switch (category) {
    case ATTACHMENT_CATEGORIES.PDF:
      return { label: 'PDF', bg: 'bg-rose-50', text: 'text-rose-700', border: 'border-rose-200', accent: 'bg-rose-600' };
    case ATTACHMENT_CATEGORIES.DOCUMENT:
      return { label: 'DOC', bg: 'bg-blue-50', text: 'text-blue-700', border: 'border-blue-200', accent: 'bg-blue-600' };
    case ATTACHMENT_CATEGORIES.SPREADSHEET:
      return { label: 'SHEET', bg: 'bg-emerald-50', text: 'text-emerald-700', border: 'border-emerald-200', accent: 'bg-emerald-600' };
    case ATTACHMENT_CATEGORIES.PRESENTATION:
      return { label: 'SLIDES', bg: 'bg-amber-50', text: 'text-amber-700', border: 'border-amber-200', accent: 'bg-amber-600' };
    case ATTACHMENT_CATEGORIES.IMAGE:
      return { label: 'IMAGE', bg: 'bg-teal-50', text: 'text-teal-700', border: 'border-teal-200', accent: 'bg-teal-600' };
    case ATTACHMENT_CATEGORIES.VIDEO:
      return { label: 'VIDEO', bg: 'bg-indigo-50', text: 'text-indigo-700', border: 'border-indigo-200', accent: 'bg-indigo-600' };
    case ATTACHMENT_CATEGORIES.AUDIO:
      return { label: 'AUDIO', bg: 'bg-violet-50', text: 'text-violet-700', border: 'border-violet-200', accent: 'bg-violet-600' };
    case ATTACHMENT_CATEGORIES.ARCHIVE:
      return { label: 'ARCHIVE', bg: 'bg-orange-50', text: 'text-orange-700', border: 'border-orange-200', accent: 'bg-orange-600' };
    case ATTACHMENT_CATEGORIES.TEXT:
      return { label: 'TEXT', bg: 'bg-slate-100', text: 'text-slate-700', border: 'border-slate-200', accent: 'bg-slate-600' };
    case ATTACHMENT_CATEGORIES.APK:
      return { label: 'APK', bg: 'bg-lime-50', text: 'text-lime-800', border: 'border-lime-200', accent: 'bg-lime-700' };
    default:
      return { label: 'FILE', bg: 'bg-slate-100', text: 'text-slate-700', border: 'border-slate-200', accent: 'bg-slate-600' };
  }
}
