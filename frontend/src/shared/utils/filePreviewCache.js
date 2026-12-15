/**
 * Lazy, bounded-memory preview & thumbnail extractor with LRU cache and
 * in-flight request deduplication for FileAttachmentPreview.
 */
import { ATTACHMENT_CATEGORIES } from './fileAttachmentMeta.js';

const MAX_CACHE_ENTRIES = 60;
const FAILED_RETRY_COOLDOWN_MS = 15000;
const MAX_ZIP_ENTRY_BYTES = 2 * 1024 * 1024;

const previewCache = new Map();
const inFlightRequests = new Map();
const failedTimestamps = new Map();

function touchCache(key, value) {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  }
  previewCache.set(key, value);
  while (previewCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    const evicted = previewCache.get(oldestKey);
    previewCache.delete(oldestKey);
    if (evicted?.objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(evicted.objectUrl);
      } catch {
        /* ignore */
      }
    }
  }
}

export function getCachedAttachmentPreview(cacheKey) {
  if (!cacheKey) return null;
  const hit = previewCache.get(cacheKey);
  if (!hit) return null;
  touchCache(cacheKey, hit);
  return hit;
}

export function clearAttachmentPreviewCache() {
  for (const val of previewCache.values()) {
    if (val?.objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(val.objectUrl);
      } catch {
        /* ignore */
      }
    }
  }
  previewCache.clear();
  inFlightRequests.clear();
  failedTimestamps.clear();
}

export function parseCsvPreviewRows(rawText, maxRows = 500, maxCols = Infinity) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      if (row.length < maxCols) row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      if (row.length < maxCols) row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length > maxRows) break;
    } else if (ch === '\n') {
      if (row.length < maxCols) row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length > maxRows) break;
    } else {
      cell += ch;
    }
  }

  if ((cell.length > 0 || row.length > 0) && rows.length <= maxRows) {
    if (row.length < maxCols) row.push(cell);
    rows.push(row);
  }

  const truncated = rows.length > maxRows;
  const trimmed = truncated ? rows.slice(0, maxRows) : rows;
  return [{ name: 'CSV', rows: trimmed, truncated }];
}

function decodeXmlEntities(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractXmlTagTexts(xml, tagPattern) {
  const lines = [];
  const regex = new RegExp(`<${tagPattern}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagPattern}>`, 'gi');
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const cleaned = decodeXmlEntities(match[1].replace(/<[^>]+>/g, ''));
    if (cleaned) lines.push(cleaned);
    if (lines.length >= 24) break;
  }
  return lines;
}

function uint8ToBase64(bytes) {
  if (typeof btoa !== 'function') return '';
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function inflateRawBytes(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') return null;
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  await writer.write(compressedBytes);
  await writer.close();
  const ab = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(ab);
}

function readZipCentralEntries(bytes) {
  if (!bytes || bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return null;

  const decoder = new TextDecoder('utf-8');
  const entries = new Map();
  let cursor = cdOffset;

  for (let i = 0; i < entryCount && cursor + 46 <= bytes.length; i += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) break;
    const method = view.getUint16(cursor + 10, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    entries.set(name, { method, compSize, uncompSize, localOffset });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function readZipEntryBytes(bytes, entry) {
  if (!entry || entry.uncompSize > MAX_ZIP_ENTRY_BYTES || entry.compSize > MAX_ZIP_ENTRY_BYTES) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localOffset;
  if (off + 30 > bytes.length || view.getUint32(off, true) !== 0x04034b50) return null;
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compSize;
  if (dataEnd > bytes.length) return null;

  const slice = bytes.subarray(dataStart, dataEnd);
  if (entry.method === 0) return slice;
  if (entry.method === 8) return inflateRawBytes(slice);
  return null;
}

/**
 * Extract lightweight Office Open XML (.docx / .pptx) thumbnail, page/slide count,
 * and opening text snippet without external dependencies.
 */
export async function extractOoxmlPreview(arrayBuffer, category) {
  if (!arrayBuffer) return null;
  const bytes = new Uint8Array(arrayBuffer);
  const entries = readZipCentralEntries(bytes);
  if (!entries || entries.size === 0) return null;

  const decoder = new TextDecoder('utf-8');
  let thumbnailUrl = null;
  let pageCount = null;
  let slideCount = null;
  let snippetLines = [];

  for (const thumbPath of ['docProps/thumbnail.jpeg', 'docProps/thumbnail.jpg', 'docProps/thumbnail.png']) {
    const thumbEntry = entries.get(thumbPath);
    if (thumbEntry) {
      const thumbBytes = await readZipEntryBytes(bytes, thumbEntry).catch(() => null);
      if (thumbBytes && thumbBytes.length > 0) {
        const mime = thumbPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
        const b64 = uint8ToBase64(thumbBytes);
        if (b64) thumbnailUrl = `data:${mime};base64,${b64}`;
      }
      break;
    }
  }

  const appEntry = entries.get('docProps/app.xml');
  if (appEntry) {
    const appBytes = await readZipEntryBytes(bytes, appEntry).catch(() => null);
    if (appBytes) {
      const appXml = decoder.decode(appBytes);
      const pagesMatch = appXml.match(/<Pages>(\d+)<\/Pages>/i);
      const slidesMatch = appXml.match(/<Slides>(\d+)<\/Slides>/i);
      if (pagesMatch) pageCount = Number(pagesMatch[1]) || null;
      if (slidesMatch) slideCount = Number(slidesMatch[1]) || null;
    }
  }

  if (category === ATTACHMENT_CATEGORIES.PRESENTATION) {
    const slideNames = Array.from(entries.keys())
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name));
    if (slideNames.length > 0 && !slideCount) {
      slideCount = slideNames.length;
    }
    const firstSlide = entries.get('ppt/slides/slide1.xml');
    if (firstSlide) {
      const slideBytes = await readZipEntryBytes(bytes, firstSlide).catch(() => null);
      if (slideBytes) {
        snippetLines = extractXmlTagTexts(decoder.decode(slideBytes), 'a:t').slice(0, 6);
      }
    }
  } else if (category === ATTACHMENT_CATEGORIES.DOCUMENT) {
    const docEntry = entries.get('word/document.xml');
    if (docEntry) {
      const docBytes = await readZipEntryBytes(bytes, docEntry).catch(() => null);
      if (docBytes) {
        snippetLines = extractXmlTagTexts(decoder.decode(docBytes), 'w:p').slice(0, 5);
      }
    }
  }

  if (!thumbnailUrl && !pageCount && !slideCount && snippetLines.length === 0) {
    return null;
  }

  return {
    thumbnailUrl,
    pageCount,
    slideCount,
    snippetLines,
  };
}

export async function extractPdfFirstPageThumbnail(arrayBuffer) {
  if (!arrayBuffer || typeof document === 'undefined') return null;
  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf');
  const workerPath = `${process.env.PUBLIC_URL || ''}/pdf.worker.min.js`;
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerPath;

  const openDoc = (disableWorker) =>
    pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer.slice(0)),
      disableWorker,
      isEvalSupported: false,
    }).promise;

  let pdfDoc = null;
  try {
    try {
      pdfDoc = await openDoc(false);
    } catch {
      pdfDoc = await openDoc(true);
    }

    const pageCount = pdfDoc.numPages || null;
    const firstPage = await pdfDoc.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    const targetWidth = 440;
    const scale = Math.min(1.5, targetWidth / Math.max(baseViewport.width, 1));
    const viewport = firstPage.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) return { pageCount, thumbnailUrl: null };

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await firstPage.render({ canvasContext: ctx, viewport }).promise;

    const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.82);
    return { pageCount, thumbnailUrl };
  } finally {
    if (pdfDoc) {
      await pdfDoc.destroy().catch(() => {});
    }
  }
}

function formatExcelCell(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toLocaleDateString();
  if (typeof value === 'object') {
    if (value.text != null) return String(value.text);
    if (Array.isArray(value.richText)) return value.richText.map((r) => r.text || '').join('');
    if (value.result !== undefined) return String(value.result ?? '');
    if (value.hyperlink) return String(value.text || value.hyperlink);
  }
  return String(value);
}

export async function extractSpreadsheetMiniPreview({ arrayBuffer, textContent, extension }) {
  const ext = String(extension || '').toLowerCase();
  if (ext === 'csv') {
    const parsed = parseCsvPreviewRows(textContent || '', 6, 4);
    return {
      rows: parsed[0]?.rows || [],
      sheetName: 'CSV',
      sheetCount: 1,
    };
  }
  if (!arrayBuffer) return null;
  const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  const firstSheet = workbook.worksheets?.[0];
  if (!firstSheet) return null;
  const maxRows = Math.min(firstSheet.rowCount || 0, 5);
  const maxCols = Math.min(Math.max(firstSheet.columnCount || 0, 1), 4);
  const rows = [];
  for (let r = 1; r <= maxRows; r += 1) {
    const wsRow = firstSheet.getRow(r);
    const cells = [];
    for (let c = 1; c <= maxCols; c += 1) {
      cells.push(formatExcelCell(wsRow.getCell(c).value));
    }
    rows.push(cells);
  }
  return {
    rows,
    sheetName: firstSheet.name || 'Sheet 1',
    sheetCount: workbook.worksheets.length || 1,
  };
}

/**
 * Load & cache a preview/thumbnail payload once per attachment key.
 */
export async function loadCachedAttachmentPreview({ cacheKey, meta, loader }) {
  if (!cacheKey || typeof loader !== 'function') return null;

  const cached = getCachedAttachmentPreview(cacheKey);
  if (cached) return cached;

  const failedAt = failedTimestamps.get(cacheKey);
  if (failedAt && Date.now() - failedAt < FAILED_RETRY_COOLDOWN_MS) {
    return null;
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const task = (async () => {
    try {
      const result = await loader(meta);
      if (result) {
        failedTimestamps.delete(cacheKey);
        touchCache(cacheKey, result);
      }
      return result || null;
    } catch (err) {
      failedTimestamps.set(cacheKey, Date.now());
      throw err;
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, task);
  return task;
}
