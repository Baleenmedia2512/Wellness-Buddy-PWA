/**
 * Repository — shared materials for coach/admin upload, team view/download.
 * Pure rules only (no I/O).
 */

import {
  canonicalizePositionCode,
  LEGACY_COMMUNITY_POSITIONS,
} from '../../user/domain/communityPosition.rules.js';

export const REPOSITORY_FLAG = 'ff.repository';

/** Fixed per-uploader pool (not monthly refill). */
export const REPOSITORY_QUOTA_BYTES = 100 * 1024 * 1024;

/** Single file ceiling (still within the 100 MB pool). */
export const REPOSITORY_MAX_FILE_BYTES = 50 * 1024 * 1024;

export const REPOSITORY_MAX_DESCRIPTION = 500;

export const ACCESS_MODE_MIN = 'min';
export const ACCESS_MODE_EXACT = 'exact';

/** Default access: ASSOCIATE & above. */
export const DEFAULT_ACCESS_POSITION = 'ASSOCIATE';

/** Lowest catalog role — “All & above” = every community position. */
export const ALL_ACCESS_POSITION = 'GUEST';

const PRESET_LABELS = Object.freeze({
  GUEST: 'All & above',
  PC: 'PC & above',
  ASSOCIATE: 'Assoc & above',
  SV: 'SV & above',
  WT: 'WT & above',
  AWT: 'AWT & above',
  GET: 'GET & above',
  'GET 2500': 'GET 2500 & above',
  MILL: 'MILL & above',
  'MILL 7500': 'MILL 7500 & above',
  PT: 'PT', // highest catalog rank — nothing above
});

export const ACCESS_PRESETS = Object.freeze(
  LEGACY_COMMUNITY_POSITIONS.map((row) => ({
    id: `${String(row.code).toLowerCase().replace(/\s+/g, '-')}-above`,
    label: PRESET_LABELS[row.code] || `${row.label} & above`,
    mode: ACCESS_MODE_MIN,
    code: row.code,
  })),
);

const POSITION_SORT = new Map(
  LEGACY_COMMUNITY_POSITIONS.map((row) => [row.code, row.sortOrder]),
);

const ALLOWED_EXTENSIONS = Object.freeze({
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
});

/**
 * Upload gate for now: admin / developer only (admin-config / premium later).
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function canUploadRepository(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'admin' || r === 'developer';
}

/**
 * Admin/developer uploads are org-wide (position filter only).
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function skipsHierarchyVisibility(role) {
  return canUploadRepository(role);
}

export function extensionFromFileName(fileName) {
  const name = String(fileName || '').trim();
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

export function isAllowedRepositoryExtension(ext) {
  return Object.prototype.hasOwnProperty.call(ALLOWED_EXTENSIONS, String(ext || '').toLowerCase());
}

export function mimeForExtension(ext) {
  return ALLOWED_EXTENSIONS[String(ext || '').toLowerCase()] || 'application/octet-stream';
}

export function normalizeDescription(value) {
  return String(value ?? '').trim().slice(0, REPOSITORY_MAX_DESCRIPTION);
}

/**
 * Parse one or many community position codes (CSV / array / single).
 * @param {unknown} value
 * @returns {string[]}
 */
export function parseAccessPositionCodes(value) {
  const raw = Array.isArray(value)
    ? value
    : String(value ?? '')
      .split(/[,|]/)
      .map((part) => part.trim())
      .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const code = canonicalizePositionCode(item);
    if (!code || !POSITION_SORT.has(code) || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
  }
  return out;
}

/**
 * @param {{ mode?: string, positionCode?: string, positionCodes?: unknown, presetId?: string }} input
 * @returns {{ ok: true, mode: string, positionCode: string, positionCodes: string[] } | { ok: false, message: string }}
 */
export function normalizeAccessRule(input = {}) {
  const presetId = String(input.presetId || '').trim();
  if (presetId) {
    const preset = ACCESS_PRESETS.find((row) => row.id === presetId);
    if (!preset) return { ok: false, message: 'Unknown access preset' };
    return {
      ok: true,
      mode: preset.mode,
      positionCode: preset.code,
      positionCodes: [preset.code],
    };
  }

  const modeRaw = String(input.mode || ACCESS_MODE_MIN).trim().toLowerCase();
  const mode = modeRaw === ACCESS_MODE_EXACT ? ACCESS_MODE_EXACT : ACCESS_MODE_MIN;

  if (mode === ACCESS_MODE_EXACT) {
    const codes = parseAccessPositionCodes(
      input.positionCodes != null ? input.positionCodes : input.positionCode,
    );
    if (codes.length === 0) {
      return { ok: false, message: 'Select at least one Community Position' };
    }
    return {
      ok: true,
      mode,
      positionCode: codes.join(','),
      positionCodes: codes,
    };
  }

  const code = canonicalizePositionCode(input.positionCode || DEFAULT_ACCESS_POSITION);
  if (!code || !POSITION_SORT.has(code)) {
    return { ok: false, message: 'Access level must be a known Community Position' };
  }
  return { ok: true, mode, positionCode: code, positionCodes: [code] };
}

export function sortOrderForPosition(code) {
  const key = canonicalizePositionCode(code);
  if (!key) return 0;
  return POSITION_SORT.has(key) ? POSITION_SORT.get(key) : 0;
}

/**
 * Does the viewer's community position satisfy the file access rule?
 * Exact mode supports multi-select (CSV / array of codes).
 * @param {string|null|undefined} viewerPositionCode
 * @param {{ accessMode: string, accessPositionCode?: string, accessPositionCodes?: unknown }} rule
 * @returns {boolean}
 */
export function positionAllowsAccess(viewerPositionCode, rule) {
  const viewerCode = canonicalizePositionCode(viewerPositionCode || 'GUEST') || 'GUEST';
  const mode = String(rule?.accessMode || ACCESS_MODE_MIN).toLowerCase();
  if (mode === ACCESS_MODE_EXACT) {
    const codes = parseAccessPositionCodes(
      rule?.accessPositionCodes != null
        ? rule.accessPositionCodes
        : rule?.accessPositionCode,
    );
    if (codes.length === 0) return false;
    return codes.includes(viewerCode);
  }
  const requiredCode = canonicalizePositionCode(
    rule?.accessPositionCode || DEFAULT_ACCESS_POSITION,
  );
  if (!requiredCode) return false;
  return sortOrderForPosition(viewerCode) >= sortOrderForPosition(requiredCode);
}

/**
 * @param {number} usedBytes
 * @param {number} incomingBytes
 * @param {number} [quotaBytes]
 * @returns {{ ok: true } | { ok: false, message: string, remainingBytes: number }}
 */
export function assertQuotaAllows(usedBytes, incomingBytes, quotaBytes = REPOSITORY_QUOTA_BYTES) {
  const used = Math.max(0, Number(usedBytes) || 0);
  const incoming = Math.max(0, Number(incomingBytes) || 0);
  const quota = Math.max(0, Number(quotaBytes) || 0);
  const remaining = Math.max(0, quota - used);
  if (incoming <= 0) return { ok: false, message: 'File is empty', remainingBytes: remaining };
  if (incoming > REPOSITORY_MAX_FILE_BYTES) {
    return {
      ok: false,
      message: `File must be ${Math.floor(REPOSITORY_MAX_FILE_BYTES / (1024 * 1024))} MB or smaller`,
      remainingBytes: remaining,
    };
  }
  if (used + incoming > quota) {
    return {
      ok: false,
      message: `Only ${formatMb(remaining)} MB left of your ${formatMb(quota)} MB Repository space. Delete files to free space.`,
      remainingBytes: remaining,
    };
  }
  return { ok: true, remainingBytes: remaining - incoming };
}

function formatMb(bytes) {
  return (Math.max(0, Number(bytes) || 0) / (1024 * 1024)).toFixed(1);
}

/**
 * Build storage key under repository/{ownerId}/...
 * Optional `uniqueId` ensures repeated uploads of identical file bytes
 * receive distinct storage keys instead of colliding or overwriting.
 * @param {{ ownerUserId: number, hash: string, extension: string, uniqueId?: string }} args
 */
export function buildRepositoryStorageKey({ ownerUserId, hash, extension, uniqueId = '' }) {
  const id = Number(ownerUserId);
  const safeHash = String(hash || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
  const safeUnique = String(uniqueId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const ext = String(extension || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
  if (!Number.isFinite(id) || id <= 0 || !safeHash) return null;
  const fileBase = safeUnique ? `${safeHash}-${safeUnique}` : safeHash;
  return `repository/${id}/${fileBase}.${ext}`;
}

export function toPublicRepositoryFile(row, extras = {}) {
  if (!row) return null;
  return {
    id: Number(row.id),
    ownerUserId: Number(row.ownerUserId),
    ownerName: row.ownerName || extras.ownerName || null,
    originalFileName: row.originalFileName,
    extension: row.extension,
    mimeType: row.mimeType,
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
    description: row.description || '',
    accessMode: row.accessMode,
    accessPositionCode: row.accessPositionCode,
    accessPositionCodes: parseAccessPositionCodes(row.accessPositionCode),
    createdAt: row.createdAt || null,
    canDelete: Boolean(extras.canDelete),
  };
}

export function listAllowedExtensions() {
  return Object.keys(ALLOWED_EXTENSIONS);
}
