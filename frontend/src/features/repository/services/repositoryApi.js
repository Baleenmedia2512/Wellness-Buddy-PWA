import { getApiBaseUrl } from '../../../config/api.config';
import { apiFetch } from '../../../shared/services/apiFetch';
import { saveDownloadedBlobToDevice } from '../../../shared/plugins/saveToGalleryPlugin';

async function readJson(response) {
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = data?.message || data?.error || `Request failed (${response.status})`;
    const err = new Error(message);
    err.status = response.status;
    err.body = data;
    throw err;
  }
  return data;
}

export async function fetchRepositoryMeta(userId) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  params.set('_t', String(Date.now()));
  const response = await apiFetch(`/api/repository/meta?${params.toString()}`, {
    cache: 'no-store',
  });
  return readJson(response);
}

export async function fetchRepositoryList(
  userId,
  { search, extension, sort, page = 1, pageSize = 5 } = {},
) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  if (search) params.set('search', search);
  if (extension) params.set('extension', extension);
  if (sort) params.set('sort', sort);
  params.set('page', String(Math.max(1, Number(page) || 1)));
  params.set('pageSize', String(pageSize));
  params.set('_t', String(Date.now()));
  const response = await apiFetch(`/api/repository/list?${params.toString()}`, {
    cache: 'no-store',
  });
  return readJson(response);
}

/**
 * Autocomplete documents by name or description. Limit 10 on the server.
 * Falls back to list?search when /suggest is not deployed yet (404).
 * @returns {Promise<Array<{ id: number, originalFileName: string, description?: string }>>}
 */
export async function fetchRepositorySuggestions(userId, q) {
  const query = String(q || '').trim();
  if (!query) return [];
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  params.set('q', query);
  params.set('_t', String(Date.now()));
  try {
    const response = await apiFetch(`/api/repository/suggest?${params.toString()}`, {
      cache: 'no-store',
    });
    const data = await readJson(response);
    const rows = data?.data?.suggestions;
    if (Array.isArray(rows)) return rows;
  } catch (err) {
    // Older API hosts may not have /suggest yet — fall through to list search.
    if (err?.status && err.status !== 404 && err.status !== 405) {
      throw err;
    }
  }

  const listData = await fetchRepositoryList(userId, {
    search: query,
    page: 1,
    pageSize: 10,
  });
  const files = Array.isArray(listData?.data?.files) ? listData.data.files : [];
  const needle = query.toLowerCase();
  return files
    .map((file) => ({
      id: Number(file.id),
      originalFileName: String(file.originalFileName || '').trim(),
      description: String(file.description || '').trim(),
    }))
    .filter((row) => {
      if (!Number.isFinite(row.id) || row.id <= 0 || !row.originalFileName) return false;
      const haystack = `${row.originalFileName} ${row.description}`.toLowerCase();
      return haystack.includes(needle);
    })
    .slice(0, 10);
}

/**
 * Load one Library item after autocomplete select (for open/preview).
 * Falls back to list search by id when /item is not deployed yet.
 */
export async function fetchRepositoryItem(userId, fileId) {
  const id = Number(fileId);
  if (!Number.isFinite(id) || id <= 0) return null;

  try {
    const params = new URLSearchParams();
    params.set('userId', String(userId));
    params.set('fileId', String(id));
    params.set('_t', String(Date.now()));
    const response = await apiFetch(`/api/repository/item?${params.toString()}`, {
      cache: 'no-store',
    });
    const data = await readJson(response);
    if (data?.data?.file) return data.data.file;
  } catch (err) {
    if (err?.status && err.status !== 404 && err.status !== 405) {
      throw err;
    }
  }

  // Fallback: scan first pages of the visible list for this id.
  for (let page = 1; page <= 5; page += 1) {
    const listData = await fetchRepositoryList(userId, { page, pageSize: 20 });
    const files = Array.isArray(listData?.data?.files) ? listData.data.files : [];
    const hit = files.find((file) => Number(file.id) === id);
    if (hit) return hit;
    const totalPages = Number(listData?.data?.pagination?.totalPages || 1);
    if (page >= totalPages) break;
  }
  return null;
}

export async function uploadRepositoryFile({
  userId,
  file,
  description,
  presetId,
  accessMode,
  accessPositionCode,
  accessPositionCodes,
}) {
  const body = new FormData();
  body.append('userId', String(userId));
  body.append('file', file);
  body.append('description', description || '');
  if (presetId) body.append('presetId', presetId);
  if (accessMode) body.append('accessMode', accessMode);
  const codes = Array.isArray(accessPositionCodes)
    ? accessPositionCodes.filter(Boolean)
    : null;
  if (codes?.length) {
    body.append('accessPositionCodes', codes.join(','));
    body.append('accessPositionCode', codes.join(','));
  } else if (accessPositionCode) {
    body.append('accessPositionCode', accessPositionCode);
  }
  const response = await apiFetch('/api/repository/upload', {
    method: 'POST',
    body,
  });
  return readJson(response);
}

export async function addRepositoryLink({
  userId,
  url,
  title,
  description,
  presetId,
  accessMode,
  accessPositionCode,
  accessPositionCodes,
}) {
  const codes = Array.isArray(accessPositionCodes)
    ? accessPositionCodes.filter(Boolean)
    : null;
  const payload = {
    userId,
    url,
    title: title || '',
    description: description || '',
  };
  if (presetId) payload.presetId = presetId;
  if (accessMode) payload.accessMode = accessMode;
  if (codes?.length) {
    payload.accessPositionCodes = codes.join(',');
    payload.accessPositionCode = codes.join(',');
  } else if (accessPositionCode) {
    payload.accessPositionCode = accessPositionCode;
  }
  const response = await apiFetch('/api/repository/add-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return readJson(response);
}

/**
 * Open an external Repository link in the system browser / new tab.
 * Native APK uses Capacitor App.openUrl; web/mobile browser uses an <a> click
 * (window.open + noopener often returns null even after a successful open).
 */
export async function openRepositoryExternalUrl(url) {
  const target = String(url || '').trim();
  if (!target) throw new Error('Link is missing');

  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor?.isNativePlatform?.()) {
      const { App } = await import('@capacitor/app');
      await App.openUrl({ url: target });
      return;
    }
  } catch {
    /* fall through to web open */
  }

  if (typeof document === 'undefined') {
    throw new Error('Could not open link');
  }

  const anchor = document.createElement('a');
  anchor.href = target;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function deleteRepositoryFile({ userId, fileId }) {
  const response = await apiFetch('/api/repository/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, fileId }),
  });
  return readJson(response);
}

/**
 * Fetch file bytes from the API and trigger a browser download.
 * Do not use a bare <a href="/api/..."> — that hits the React host and the
 * app router sends the user Home.
 */
export async function downloadRepositoryFile({
  userId,
  fileId,
  fileName = 'download',
  mimeType = '',
}) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  params.set('fileId', String(fileId));
  const response = await apiFetch(`/api/repository/download?${params.toString()}`);
  if (!response.ok) {
    let message = `Download failed (${response.status})`;
    try {
      const data = await response.clone().json();
      if (data?.message) message = data.message;
    } catch {
      /* binary or empty body */
    }
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }
  const blob = await response.blob();
  if (!blob || blob.size <= 0) {
    throw new Error('Downloaded file was empty');
  }
  const headerMime = String(response.headers.get('content-type') || '').split(';')[0].trim();
  return saveDownloadedBlobToDevice(blob, fileName, mimeType || headerMime || blob.type);
}

export function repositoryStreamUrl({ userId, fileId, inline = true }) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  params.set('fileId', String(fileId));
  if (inline) params.set('inline', '1');
  const base = getApiBaseUrl().replace(/\/+$/, '');
  return `${base}/api/repository/download?${params.toString()}`;
}

export async function fetchRepositoryPreview({ userId, fileId, kind, extension }) {
  const params = new URLSearchParams();
  params.set('userId', String(userId));
  params.set('fileId', String(fileId));
  params.set('inline', '1');
  const response = await apiFetch(`/api/repository/download?${params.toString()}`);
  if (!response.ok) {
    let message = `Preview failed (${response.status})`;
    try {
      const data = await response.clone().json();
      if (data?.message) message = data.message;
    } catch {
      /* binary or empty body */
    }
    const err = new Error(message);
    err.status = response.status;
    throw err;
  }
  const ext = String(extension || '').toLowerCase();
  const isSheet = kind === 'sheet' || kind === 'spreadsheet';
  if (kind === 'text' || (isSheet && ext === 'csv')) {
    return { textContent: await response.text(), objectUrl: null, arrayBuffer: null };
  }
  if (
    kind === 'pdf'
    || kind === 'document'
    || kind === 'presentation'
    || (isSheet && ext === 'xlsx')
  ) {
    return { arrayBuffer: await response.arrayBuffer(), objectUrl: null, textContent: '' };
  }
  const blob = await response.blob();
  return { objectUrl: URL.createObjectURL(blob), textContent: '', arrayBuffer: null };
}
