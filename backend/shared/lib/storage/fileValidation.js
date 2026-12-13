/**
 * Streamed file hashing, magic-byte content sniffing, and safe multipart helpers.
 * Keeps large uploads out of Node RAM and rejects mismatched/executable payloads.
 */
import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import formidable from 'formidable';
import { readMileswebConfig } from '../milesweb/config.js';

const SNIFF_BYTES = 4096;

function startsWithBytes(buf, bytes, offset = 0) {
  if (buf.length < offset + bytes.length) return false;
  for (let i = 0; i < bytes.length; i += 1) {
    if (buf[offset + i] !== bytes[i]) return false;
  }
  return true;
}

function asciiSlice(buf, start, end) {
  if (buf.length < end) return '';
  return buf.subarray(start, end).toString('ascii');
}

function isDangerousBinary(buf) {
  if (!buf.length) return false;
  // Windows PE / DOS MZ executable
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // Linux ELF
  if (startsWithBytes(buf, [0x7f, 0x45, 0x4c, 0x46])) return true;
  // Mach-O / Java class
  if (
    startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xce])
    || startsWithBytes(buf, [0xfe, 0xed, 0xfa, 0xcf])
    || startsWithBytes(buf, [0xce, 0xfa, 0xed, 0xfe])
    || startsWithBytes(buf, [0xcf, 0xfa, 0xed, 0xfe])
    || startsWithBytes(buf, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return true;
  }
  return false;
}

function isTextSafe(buf) {
  if (!buf.length) return false;
  for (let i = 0; i < buf.length; i += 1) {
    const b = buf[i];
    if (b === 0x00) return false;
    // Allow tab, LF, CR, printable ASCII, and UTF-8 multibyte (>= 0x80)
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return false;
  }
  return true;
}

/**
 * Inspect leading magic bytes of a buffer and infer real format family.
 * @param {Buffer} buf
 * @returns {{ kind: string, mime: string, ext: string, family?: string } | null}
 */
export function detectMagicFromBuffer(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  if (isDangerousBinary(buf)) return { kind: 'executable', mime: 'application/x-executable', ext: 'bin' };

  if (startsWithBytes(buf, [0xff, 0xd8, 0xff])) {
    return { kind: 'image', mime: 'image/jpeg', ext: 'jpg' };
  }
  if (startsWithBytes(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: 'image', mime: 'image/png', ext: 'png' };
  }
  if (asciiSlice(buf, 0, 4) === 'RIFF' && asciiSlice(buf, 8, 12) === 'WEBP') {
    return { kind: 'image', mime: 'image/webp', ext: 'webp' };
  }
  if (asciiSlice(buf, 0, 6) === 'GIF87a' || asciiSlice(buf, 0, 6) === 'GIF89a') {
    return { kind: 'image', mime: 'image/gif', ext: 'gif' };
  }
  if (asciiSlice(buf, 0, 5) === '%PDF-') {
    return { kind: 'document', mime: 'application/pdf', ext: 'pdf' };
  }
  if (startsWithBytes(buf, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { kind: 'video', mime: 'video/webm', ext: 'webm' };
  }
  const box = asciiSlice(buf, 4, 8);
  if (box === 'ftyp') {
    const brand = asciiSlice(buf, 8, 12);
    if (brand === 'qt  ') return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
    if (brand === 'M4V ') return { kind: 'video', mime: 'video/x-m4v', ext: 'm4v' };
    return { kind: 'video', mime: 'video/mp4', ext: 'mp4' };
  }
  if (box === 'moov' || box === 'mdat' || box === 'wide' || box === 'free') {
    return { kind: 'video', mime: 'video/quicktime', ext: 'mov' };
  }
  if (startsWithBytes(buf, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return { kind: 'document', family: 'ole2', mime: 'application/x-ole-storage', ext: 'doc' };
  }
  if (
    startsWithBytes(buf, [0x50, 0x4b, 0x03, 0x04])
    || startsWithBytes(buf, [0x50, 0x4b, 0x05, 0x06])
    || startsWithBytes(buf, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return { kind: 'document', family: 'zip-ooxml', mime: 'application/zip', ext: 'docx' };
  }
  if (isTextSafe(buf)) {
    return { kind: 'text', mime: 'text/plain', ext: 'txt' };
  }
  return null;
}

async function readHeadBytes(filepath, length = SNIFF_BYTES) {
  const fh = await fsp.open(filepath, 'r');
  try {
    const buf = Buffer.allocUnsafe(length);
    const { bytesRead } = await fh.read(buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v']);
const OLE2_EXTS = new Set(['doc', 'ppt', 'xls']);
const OOXML_EXTS = new Set(['docx', 'pptx', 'xlsx']);
const ISO_VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v']);

/**
 * Sniff file magic bytes on disk and verify against allowed extensions.
 * @param {string} filepath
 * @param {{ allowedExtensions: Iterable<string>, expectedExtension?: string }} options
 * @returns {Promise<{ ok: true, ext: string, mime: string, kind: string } | { ok: false, message: string }>}
 */
export async function sniffAndValidateFile(filepath, { allowedExtensions, expectedExtension = '' } = {}) {
  const allowed = new Set(Array.from(allowedExtensions || [], (e) => String(e).toLowerCase()));
  const head = await readHeadBytes(filepath);
  if (!head.length) {
    return { ok: false, message: 'File is empty' };
  }

  const detected = detectMagicFromBuffer(head);
  if (!detected || detected.kind === 'executable') {
    return { ok: false, message: 'File content is not a supported or safe format' };
  }

  const wanted = String(expectedExtension || '').toLowerCase();

  // Office OLE2 (.doc/.ppt/.xls) and OOXML (.docx/.pptx/.xlsx) share container signatures.
  if (detected.family === 'ole2') {
    if (wanted && OLE2_EXTS.has(wanted) && allowed.has(wanted)) {
      return { ok: true, ext: wanted, mime: detected.mime, kind: 'document' };
    }
    return { ok: false, message: 'File content does not match an allowed Office document type' };
  }

  if (detected.family === 'zip-ooxml') {
    if (wanted && OOXML_EXTS.has(wanted) && allowed.has(wanted)) {
      return { ok: true, ext: wanted, mime: detected.mime, kind: 'document' };
    }
    return { ok: false, message: 'File content does not match an allowed Office document type' };
  }

  if (detected.kind === 'text') {
    if (wanted === 'csv' && allowed.has('csv')) {
      return { ok: true, ext: 'csv', mime: 'text/csv', kind: 'text' };
    }
    if ((wanted === 'txt' || !wanted) && allowed.has('txt')) {
      return { ok: true, ext: 'txt', mime: 'text/plain', kind: 'text' };
    }
    if (!wanted && allowed.has('csv')) {
      return { ok: true, ext: 'csv', mime: 'text/csv', kind: 'text' };
    }
    return { ok: false, message: 'File content appears to be plain text, not the expected format' };
  }

  // ISO BMFF video containers (.mp4 / .mov / .m4v) often share ftyp brands; allow matching family.
  if (detected.kind === 'video' && ISO_VIDEO_EXTS.has(detected.ext)) {
    const resolvedExt = wanted && ISO_VIDEO_EXTS.has(wanted) && allowed.has(wanted)
      ? wanted
      : detected.ext;
    if (allowed.has(resolvedExt)) {
      return { ok: true, ext: resolvedExt, mime: detected.mime, kind: 'video' };
    }
  }

  // JPEG can use jpg or jpeg extension
  if (detected.ext === 'jpg' && (allowed.has('jpg') || allowed.has('jpeg'))) {
    if (wanted && !IMAGE_EXTS.has(wanted)) {
      return { ok: false, message: `File content is JPEG image, does not match .${wanted}` };
    }
    return { ok: true, ext: wanted === 'jpeg' && allowed.has('jpeg') ? 'jpeg' : 'jpg', mime: 'image/jpeg', kind: 'image' };
  }

  if (allowed.has(detected.ext)) {
    if (wanted && wanted !== detected.ext) {
      if (IMAGE_EXTS.has(wanted) && detected.kind === 'image') {
        return { ok: true, ext: detected.ext, mime: detected.mime, kind: 'image' };
      }
      if (VIDEO_EXTS.has(wanted) && detected.kind === 'video') {
        return { ok: true, ext: detected.ext, mime: detected.mime, kind: 'video' };
      }
      return { ok: false, message: `File content (${detected.ext}) does not match .${wanted}` };
    }
    return { ok: true, ext: detected.ext, mime: detected.mime, kind: detected.kind };
  }

  return { ok: false, message: `Detected file type (${detected.ext}) is not allowed` };
}

/**
 * Compute SHA-256 hex digest and byte count by streaming in chunks (no full-file RAM buffer).
 * @param {string} filepath
 * @returns {Promise<{ sha256: string, sizeBytes: number }>}
 */
export function hashFileStream(filepath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filepath);
    stream.on('data', (chunk) => {
      sizeBytes += chunk.length;
      hash.update(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({ sha256: hash.digest('hex'), sizeBytes });
    });
  });
}

export async function unlinkQuietly(filepath) {
  if (!filepath) return;
  try {
    await fsp.unlink(filepath);
  } catch {
    /* already removed or never existed */
  }
}

/**
 * Resolve and ensure the temp directory for multipart uploads.
 * Placing tmp on the same filesystem as localUploadDir makes atomic fs.rename() instant.
 */
export async function ensureUploadTmpDir(env = process.env) {
  const cfg = readMileswebConfig(env);
  if (!cfg.localTmpDir) return undefined;
  const absTmp = path.resolve(cfg.localTmpDir);
  await fsp.mkdir(absTmp, { recursive: true });
  return absTmp;
}

/**
 * Parse a multipart request streaming directly to disk under the configured tmp dir.
 */
export async function parseMultipartRequest(req, { maxFileSize, multiples = false } = {}) {
  const uploadDir = await ensureUploadTmpDir();
  const form = formidable({
    maxFileSize,
    multiples,
    ...(uploadDir ? { uploadDir } : {}),
    keepExtensions: false,
  });
  return new Promise((resolve, reject) => {
    form.parse(req, (err, fields, files) => {
      if (err) reject(err);
      else resolve({ fields, files });
    });
  });
}
