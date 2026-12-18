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

export const REPOSITORY_MAX_EXTERNAL_URL = 2048;
export const REPOSITORY_MAX_LINK_TITLE = 255;

export const REPOSITORY_RESOURCE_FILE = 'file';
export const REPOSITORY_RESOURCE_LINK = 'link';
export const REPOSITORY_LINK_EXTENSION = 'url';
export const REPOSITORY_LINK_MIME = 'text/uri-list';

/** Allowed client page sizes for Repository list pagination. */
export const REPOSITORY_PAGE_SIZES = Object.freeze([5, 10, 20]);
export const REPOSITORY_DEFAULT_PAGE_SIZE = 5;
/** Legacy clients that omit page/pageSize still get this many rows. */
export const REPOSITORY_LEGACY_LIST_LIMIT = 100;
export const REPOSITORY_HARD_MAX_LIST_LIMIT = 200;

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
 * Org-wide Library operators (always upload; see all files).
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function isRepositoryOrgUploader(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'admin' || r === 'developer';
}

/**
 * Roles that may upload when Premium or the shared free trial is active.
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function isRepositoryPremiumUploadRole(role) {
  const r = String(role || '').trim().toLowerCase();
  return r === 'coach' || r === 'upline';
}

/**
 * Whether this role may attempt upload (org free, or premium-gated coach).
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function isRepositoryUploadEligible(role) {
  return isRepositoryOrgUploader(role) || isRepositoryPremiumUploadRole(role);
}

/**
 * May upload right now.
 * Admin/developer always. Coach/upline only with Premium or active trial.
 * @param {string|null|undefined} role
 * @param {{ entitled?: boolean }} [opts]
 * @returns {boolean}
 */
export function canUploadRepository(role, { entitled = false } = {}) {
  if (isRepositoryOrgUploader(role)) return true;
  if (isRepositoryPremiumUploadRole(role)) return entitled === true;
  return false;
}

/**
 * Whether Library docs uploaded by this owner stay visible today.
 * Admin/developer uploads always show. Coach/upline uploads show only while
 * Premium or free trial is active (`entitled`); otherwise they are hidden.
 * @param {string|null|undefined} ownerRole
 * @param {{ entitled?: boolean }} [opts]
 * @returns {boolean}
 */
export function isRepositoryOwnerLibraryVisible(ownerRole, { entitled = false } = {}) {
  if (isRepositoryOrgUploader(ownerRole)) return true;
  if (isRepositoryPremiumUploadRole(ownerRole)) return entitled === true;
  return false;
}

/**
 * Admin/developer uploads are org-wide (position filter only).
 * Premium coach uploads stay hierarchy-scoped.
 * @param {string|null|undefined} role
 * @returns {boolean}
 */
export function skipsHierarchyVisibility(role) {
  return isRepositoryOrgUploader(role);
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
 * Normalize Repository list paging.
 * New clients send page + pageSize (5|10|20). Missing both → legacy limit 100
 * so older apps are not silently truncated to 5.
 * @param {{ page?: unknown, pageSize?: unknown, limit?: unknown, offset?: unknown }} input
 */
export function normalizeRepositoryPagination(input = {}) {
  const hasPagedParams = input.page != null || input.pageSize != null;
  if (!hasPagedParams) {
    const limitRaw = Number(input.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(Math.max(Math.floor(limitRaw), 1), REPOSITORY_HARD_MAX_LIST_LIMIT)
      : REPOSITORY_LEGACY_LIST_LIMIT;
    const offset = Math.max(Math.floor(Number(input.offset) || 0), 0);
    const page = Math.floor(offset / limit) + 1;
    return {
      mode: 'legacy',
      page,
      pageSize: limit,
      limit,
      offset,
    };
  }

  let pageSize = Number(input.pageSize);
  if (!REPOSITORY_PAGE_SIZES.includes(pageSize)) {
    pageSize = REPOSITORY_DEFAULT_PAGE_SIZE;
  }
  const page = Math.max(1, Math.floor(Number(input.page) || 1));
  return {
    mode: 'paged',
    page,
    pageSize,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  };
}

export function buildRepositoryPaginationMeta({ page, pageSize, total }) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.max(1, Number(pageSize) || REPOSITORY_DEFAULT_PAGE_SIZE);
  const safeTotal = Math.max(0, Number(total) || 0);
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / safeSize);
  const currentPage = totalPages === 0 ? 1 : Math.min(safePage, totalPages);
  return {
    page: currentPage,
    pageSize: safeSize,
    total: safeTotal,
    totalPages,
    hasNextPage: currentPage < totalPages,
    hasPreviousPage: currentPage > 1 && totalPages > 0,
  };
}

/**
 * SQL CASE rank for community position codes (min-access comparisons).
 * @param {string} columnSql
 */
export function sqlRepositoryPositionRankExpr(columnSql) {
  const col = String(columnSql || '').trim();
  if (!col) return '0';
  const whens = LEGACY_COMMUNITY_POSITIONS.map((row) => {
    const code = String(row.code || '').replace(/'/g, "''");
    return `WHEN '${code}' THEN ${Number(row.sortOrder) || 0}`;
  }).join(' ');
  return `(CASE UPPER(TRIM(${col})) ${whens} ELSE 0 END)`;
}

/**
 * Extra WHERE + params so LIMIT/OFFSET match rows the viewer may actually see.
 * Uploaders skip position rules; owners always see their own rows.
 * @param {{ viewerUserId: number, viewerPositionCode?: string, skipPositionFilter?: boolean }} args
 */
export function buildRepositoryViewerAccessSql({
  viewerUserId,
  viewerPositionCode,
  skipPositionFilter = false,
} = {}) {
  if (skipPositionFilter) {
    return { sql: '', params: [] };
  }
  const viewerId = Number(viewerUserId);
  if (!Number.isFinite(viewerId) || viewerId <= 0) {
    return { sql: ' AND 1=0', params: [] };
  }
  const code = canonicalizePositionCode(viewerPositionCode || 'GUEST') || 'GUEST';
  const viewerRank = sortOrderForPosition(code);
  const exactLike = `%,${code},%`;
  const sql = ` AND (
    f.OwnerUserId = ?
    OR (
      LOWER(f.AccessMode) = 'exact'
      AND CONCAT(',', f.AccessPositionCode, ',') LIKE ?
    )
    OR (
      LOWER(IFNULL(f.AccessMode, 'min')) <> 'exact'
      AND ${sqlRepositoryPositionRankExpr('f.AccessPositionCode')} <= ?
    )
  )`;
  return { sql, params: [viewerId, exactLike, viewerRank] };
}

export function isRepositoryLinkRow(row) {
  const type = String(row?.resourceType || row?.ResourceType || REPOSITORY_RESOURCE_FILE)
    .trim()
    .toLowerCase();
  return type === REPOSITORY_RESOURCE_LINK;
}

/**
 * Normalize and validate an external resource URL for Repository links.
 * Only http(s) URLs are accepted.
 * @param {unknown} raw
 * @returns {{ ok: true, url: string, host: string } | { ok: false, message: string }}
 */
export function normalizeExternalUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: false, message: 'A link URL is required' };
  }
  if (trimmed.length > REPOSITORY_MAX_EXTERNAL_URL) {
    return { ok: false, message: `Link must be ${REPOSITORY_MAX_EXTERNAL_URL} characters or fewer` };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, message: 'Enter a valid http(s) link' };
  }
  const protocol = String(parsed.protocol || '').toLowerCase();
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, message: 'Only http and https links are allowed' };
  }
  const host = String(parsed.hostname || '').trim().toLowerCase();
  if (!host) {
    return { ok: false, message: 'Enter a valid http(s) link' };
  }
  return { ok: true, url: parsed.toString(), host };
}

/**
 * Display title for a link resource (optional user title, else hostname).
 * @param {unknown} title
 * @param {string} [fallbackHost]
 */
export function normalizeLinkTitle(title, fallbackHost = '') {
  const named = String(title ?? '').trim().slice(0, REPOSITORY_MAX_LINK_TITLE);
  if (named) return named;
  const host = String(fallbackHost || '').trim().slice(0, REPOSITORY_MAX_LINK_TITLE);
  return host || 'Link';
}

/**
 * Storage key placeholder for link rows (no FTP object).
 * @param {{ ownerUserId: number, uniqueId: string }} args
 */
export function buildRepositoryLinkStorageKey({ ownerUserId, uniqueId }) {
  const id = Number(ownerUserId);
  const safeUnique = String(uniqueId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  if (!Number.isFinite(id) || id <= 0 || !safeUnique) return null;
  return `repository/${id}/link-${safeUnique}.url`;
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
      message: `Only ${formatMb(remaining)} MB left of your ${formatMb(quota)} MB Library space. Delete files to free space.`,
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
  const resourceType = isRepositoryLinkRow(row)
    ? REPOSITORY_RESOURCE_LINK
    : REPOSITORY_RESOURCE_FILE;
  const externalUrl = resourceType === REPOSITORY_RESOURCE_LINK
    ? (String(row.externalUrl || '').trim() || null)
    : null;
  return {
    id: Number(row.id),
    ownerUserId: Number(row.ownerUserId),
    ownerName: row.ownerName || extras.ownerName || null,
    originalFileName: row.originalFileName,
    extension: row.extension,
    mimeType: row.mimeType,
    fileSizeBytes: Number(row.fileSizeBytes) || 0,
    description: row.description || '',
    resourceType,
    externalUrl,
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

/** Autocomplete lookup — names + ids (description optional), never full list rows. */
export const REPOSITORY_SUGGEST_LIMIT = 10;
export const REPOSITORY_SUGGEST_MIN_CHARS = 1;
export const REPOSITORY_SUGGEST_MAX_QUERY = 100;

/**
 * Normalize Library autocomplete query.
 * @param {unknown} raw
 * @returns {{ q: string, limit: number }|null} null when too short / empty
 */
export function normalizeRepositorySuggestQuery(raw) {
  const q = String(raw ?? '').trim().slice(0, REPOSITORY_SUGGEST_MAX_QUERY);
  if (q.length < REPOSITORY_SUGGEST_MIN_CHARS) return null;
  return { q, limit: REPOSITORY_SUGGEST_LIMIT };
}

/**
 * Evaluate whether `viewerUserId` may delete a Repository file owned by `ownerUserId`.
 * Admin/developer may delete any file. Otherwise only the uploader (`owner`) or an
 * upline ancestor on the uploader's CoachId chain (`upline`) can delete; downlines
 * and sidelines are always denied.
 *
 * @param {{
 *   viewerUserId: number,
 *   ownerUserId: number,
 *   uplineUserIds?: Iterable<number>,
 *   viewerRole?: string|null,
 * }} args
 * @returns {{ allowed: boolean, reason: 'owner'|'upline'|'admin'|'forbidden', notifyOwner: boolean }}
 */
export function evaluateRepositoryDeleteAccess({
  viewerUserId,
  ownerUserId,
  uplineUserIds = [],
  viewerRole = null,
} = {}) {
  if (isRepositoryOrgUploader(viewerRole)) {
    return { allowed: true, reason: 'admin', notifyOwner: false };
  }
  const viewerId = Number(viewerUserId);
  const ownerId = Number(ownerUserId);
  if (!Number.isFinite(viewerId) || viewerId <= 0 || !Number.isFinite(ownerId) || ownerId <= 0) {
    return { allowed: false, reason: 'forbidden', notifyOwner: false };
  }
  if (viewerId === ownerId) {
    return { allowed: true, reason: 'owner', notifyOwner: false };
  }
  const uplineSet = uplineUserIds instanceof Set
    ? uplineUserIds
    : new Set(Array.from(uplineUserIds || [], (id) => Number(id)).filter(Number.isFinite));
  if (uplineSet.has(viewerId)) {
    return { allowed: true, reason: 'upline', notifyOwner: true };
  }
  return { allowed: false, reason: 'forbidden', notifyOwner: false };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Build email notice sent to the uploader when an upline coach deletes their file.
 */
export function buildRepositoryUplineDeleteEmail({
  ownerName,
  actorName,
  actorEmail,
  actorUserId,
  fileName,
  deletedAtLabel,
} = {}) {
  const safeOwner = String(ownerName || 'Member').trim() || 'Member';
  const safeActor = String(actorName || '').trim() || `Coach #${actorUserId || ''}`.trim();
  const safeEmail = String(actorEmail || '').trim();
  const safeFile = String(fileName || 'your document').trim() || 'your document';
  const contactLine = safeEmail ? `${safeActor} (${safeEmail})` : safeActor;

  const subject = `Library file deleted: ${safeFile}`;
  const textLines = [
    `Hi ${safeOwner},`,
    '',
    `Your uploaded library document "${safeFile}" was deleted by your upline coach ${contactLine}.`,
    `Please contact ${safeActor} directly to know their reason for removing this file.`,
  ];
  if (deletedAtLabel) {
    textLines.push('', `Deleted at: ${deletedAtLabel}`);
  }
  textLines.push('', 'Wellness Valley');
  const text = textLines.join('\n');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1e293b;line-height:1.5;">
      <div style="background:#0f766e;color:#ffffff;padding:14px 20px;border-radius:10px 10px 0 0;">
        <h2 style="margin:0;font-size:17px;">Library File Deleted</h2>
      </div>
      <div style="border:1px solid #e2e8f0;border-top:none;padding:20px;border-radius:0 0 10px 10px;background:#ffffff;">
        <p style="margin:0 0 12px;">Hi ${escapeHtml(safeOwner)},</p>
        <p style="margin:0 0 14px;">
          Your uploaded library file <strong>${escapeHtml(safeFile)}</strong> was deleted by your upline coach
          <strong>${escapeHtml(contactLine)}</strong>.
        </p>
        <p style="margin:0 0 16px;">
          Please contact <strong>${escapeHtml(safeActor)}</strong> directly to know their reason for removing this file.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;background:#f8fafc;border-radius:8px;">
          <tr>
            <td style="padding:8px 12px;color:#64748b;width:110px;">File</td>
            <td style="padding:8px 12px;font-weight:600;">${escapeHtml(safeFile)}</td>
          </tr>
          <tr>
            <td style="padding:8px 12px;color:#64748b;">Deleted by</td>
            <td style="padding:8px 12px;font-weight:600;">${escapeHtml(contactLine)}</td>
          </tr>
          ${deletedAtLabel ? `<tr><td style="padding:8px 12px;color:#64748b;">Time</td><td style="padding:8px 12px;">${escapeHtml(deletedAtLabel)}</td></tr>` : ''}
        </table>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}
