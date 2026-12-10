/**
 * Read and write image bytes on the MilesWeb account over FTP.
 * The API process runs on this machine, so it cannot use the server disk directly.
 * basic-ftp is loaded only when a MilesWeb FTP account is configured, so API
 * routes keep compiling on the existing R2 / MySQL-base64 path.
 *
 * Set MILESWEB_LOCAL_UPLOAD_DIR (e.g. .local-uploads) to store on local disk
 * instead — needed when laptop→cPanel FTP login works but PASV/EPSV data
 * ports time out.
 */
import fsSync from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { Readable, Writable } from 'stream';
import { isMileswebStorageEnabled, readMileswebConfig } from './config.js';
import { isAllowedUploadKey } from './objectKey.js';

function localRootDir(config = readMileswebConfig()) {
  const root = String(config.localUploadDir || '').trim();
  return root || null;
}

function localPathForKey(key, config = readMileswebConfig()) {
  const root = localRootDir(config);
  if (!root || !isAllowedUploadKey(key)) return null;
  const absRoot = path.resolve(root);
  const absFile = path.resolve(absRoot, ...key.split('/'));
  if (!absFile.startsWith(absRoot + path.sep) && absFile !== absRoot) return null;
  return absFile;
}

const existsCache = new Map();
const inFlightExists = new Map();
const inFlightReads = new Map();
const HIT_MS = 5 * 60 * 1000;
const MISS_MS = 20 * 1000;
const DEFAULT_MAX_FTP_CONCURRENCY = 2;
const RETRY_DELAY_MS = 120;

let activeFtpSlots = 0;
const ftpWaitQueue = [];

function maxFtpConcurrency() {
  const raw = Number(process.env.MILESWEB_FTP_MAX_CONCURRENCY);
  if (Number.isInteger(raw) && raw >= 1 && raw <= 10) return raw;
  return DEFAULT_MAX_FTP_CONCURRENCY;
}

/**
 * Bound simultaneous FTP logins so diary/gallery thumbnail bursts do not trip
 * shared-hosting per-IP connection limits (e.g. 421 Too many connections).
 */
async function withFtpSlot(fn) {
  const limit = maxFtpConcurrency();
  if (activeFtpSlots >= limit) {
    await new Promise((resolve) => ftpWaitQueue.push(resolve));
  }
  activeFtpSlots += 1;
  try {
    return await fn();
  } finally {
    activeFtpSlots -= 1;
    const next = ftpWaitQueue.shift();
    if (next) next();
  }
}

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function remotePath(config, key) {
  const root = config.uploadRoot;
  if (!root || root === '.') return key;
  return `${root}/${key}`;
}

/**
 * Files were saved at the FTP home (`captures/...`) and also under
 * `wellnessvalley/uploads/`. The live root setting only names one of those.
 * @param {string} key
 * @param {{ uploadRoot?: string }} [config]
 * @returns {string[]}
 */
export function mileswebPathCandidates(key, config = readMileswebConfig()) {
  if (!isAllowedUploadKey(key)) return [];
  const primary = remotePath(config, key);
  const atHome = key;
  const underUploads = `wellnessvalley/uploads/${key}`;
  return [...new Set([primary, atHome, underUploads])];
}

function isMissingFileError(err) {
  return /550|not found|no such file|cannot find|can't check/i.test(err?.message || String(err || ''));
}

async function withClient(fn, opts = {}) {
  if (!isMileswebStorageEnabled()) {
    throw new Error('MilesWeb image storage is not configured');
  }
  const config = readMileswebConfig();
  const clientFactory = opts.clientFactory;
  const retryDelayMs = opts.retryDelayMs ?? RETRY_DELAY_MS;
  const maxAttempts = opts.maxAttempts ?? 2;

  return withFtpSlot(async () => {
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      let client;
      try {
        if (typeof clientFactory === 'function') {
          client = await clientFactory();
        } else {
          const { Client } = await import('basic-ftp');
          client = new Client(20000);
        }
        const accessOpts = {
          host: config.host,
          port: config.port,
          user: config.user,
          password: config.password,
          secure: config.secure,
        };
        // FTPS with cPanel self-signed certs (see MILESWEB_FTP_TLS_REJECT_UNAUTHORIZED).
        if (config.secure) {
          accessOpts.secureOptions = {
            rejectUnauthorized: Boolean(config.tlsRejectUnauthorized),
          };
        }
        await client.access(accessOpts);
        // This host answers EPSV (229) even to PASV — force EPSV only.
        try {
          const transfer = await import('basic-ftp');
          if (typeof transfer.enterPassiveModeIPv6 === 'function') {
            client.prepareTransfer = transfer.enterPassiveModeIPv6;
          }
        } catch {
          /* keep default strategies */
        }
        return await fn(client, config);
      } catch (err) {
        lastErr = err;
        if (attempt >= maxAttempts || isMissingFileError(err)) throw err;
        await sleep(retryDelayMs * attempt);
      } finally {
        try {
          client?.close?.();
        } catch {
          /* ignore close errors */
        }
      }
    }
    throw lastErr;
  });
}

export function rememberMileswebObject(key) {
  if (!isAllowedUploadKey(key)) return;
  existsCache.set(key, { ok: true, at: Date.now() });
}

export function forgetMileswebObject(key) {
  existsCache.delete(key);
}

/**
 * Return local disk stat when local storage mode is active and the file exists.
 * @returns {Promise<{ absFile: string, size: number, mtimeMs: number } | null>}
 */
export async function localFileStat(key) {
  if (!isAllowedUploadKey(key) || !isMileswebStorageEnabled()) return null;
  const localFile = localPathForKey(key);
  if (!localFile) return null;
  try {
    const st = await fs.stat(localFile);
    if (!st.isFile() || st.size <= 0) return null;
    rememberMileswebObject(key);
    return { absFile: localFile, size: st.size, mtimeMs: st.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Open a readable stream directly from local disk without buffering into RAM.
 */
export function openMileswebReadStream(key, opts = {}) {
  const localFile = localPathForKey(key);
  if (!localFile) return null;
  const streamOpts = {};
  if (Number.isFinite(opts.start) && opts.start >= 0) streamOpts.start = opts.start;
  if (Number.isFinite(opts.end) && opts.end >= 0) streamOpts.end = opts.end;
  return fsSync.createReadStream(localFile, streamOpts);
}

/**
 * Build an internal Nginx X-Accel-Redirect path when configured for local storage.
 */
export function getNginxAccelRedirectPath(key, env = process.env) {
  if (!isAllowedUploadKey(key)) return null;
  const config = readMileswebConfig(env);
  if (!config.localUploadDir || !config.nginxAccelPrefix) return null;
  const encoded = key.split('/').map(encodeURIComponent).join('/');
  return `${config.nginxAccelPrefix}/${encoded}`;
}

export async function mileswebObjectExists(key, opts = {}) {
  if (!isAllowedUploadKey(key) || !isMileswebStorageEnabled()) return false;
  const localFile = localPathForKey(key);
  if (localFile) {
    try {
      const st = await fs.stat(localFile);
      const ok = st.isFile() && st.size > 0;
      existsCache.set(key, { ok, at: Date.now() });
      return ok;
    } catch {
      existsCache.set(key, { ok: false, at: Date.now() });
      return false;
    }
  }
  const cached = existsCache.get(key);
  if (cached) {
    const maxAge = cached.ok ? HIT_MS : MISS_MS;
    if (Date.now() - cached.at < maxAge) return cached.ok;
  }
  if (!opts.clientFactory && inFlightExists.has(key)) {
    return inFlightExists.get(key);
  }

  const run = (async () => {
    let foundPath = null;
    let transientError = false;
    try {
      await withClient(async (client, config) => {
        for (const path of mileswebPathCandidates(key, config)) {
          try {
            const size = await client.size(path);
            if (Number(size) > 0) {
              foundPath = path;
              return;
            }
          } catch (err) {
            if (!isMissingFileError(err)) throw err;
          }
        }
      }, opts);
    } catch {
      transientError = true;
      foundPath = null;
    }
    // Never negative-cache transient FTP/connection failures as missing files.
    if (!transientError || foundPath) {
      existsCache.set(key, { ok: Boolean(foundPath), path: foundPath, at: Date.now() });
    }
    return Boolean(foundPath);
  })();

  if (opts.clientFactory) return run;
  inFlightExists.set(key, run);
  try {
    return await run;
  } finally {
    inFlightExists.delete(key);
  }
}

export async function putMileswebObject({ key, body }) {
  if (!isAllowedUploadKey(key)) {
    throw new Error('Image key must stay inside the MilesWeb upload folders');
  }
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const localFile = localPathForKey(key);
  if (localFile) {
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    await fs.writeFile(localFile, bytes);
    rememberMileswebObject(key);
    return { key };
  }
  await withClient(async (client, config) => {
    const full = remotePath(config, key);
    const slash = full.lastIndexOf('/');
    const dir = full.slice(0, slash);
    // ensureDir changes the working directory. Upload and size-check from
    // the account root so the file lands on the path later reads use.
    await client.cd('/');
    if (dir) await client.ensureDir(dir);
    await client.cd('/');
    await client.uploadFrom(Readable.from(bytes), full);
    const size = await client.size(full);
    if (!(Number(size) > 0)) {
      throw new Error('MilesWeb upload did not store the image');
    }
  });
  rememberMileswebObject(key);
  return { key };
}

/**
 * Move/stream a temporary upload file on disk into storage without loading
 * the entire file into Node RAM. Uses atomic rename on the same filesystem.
 */
export async function putMileswebObjectFromFile({ key, tempFilePath }) {
  if (!isAllowedUploadKey(key)) {
    throw new Error('Image key must stay inside the MilesWeb upload folders');
  }
  if (!tempFilePath) {
    throw new Error('tempFilePath is required');
  }
  const localFile = localPathForKey(key);
  if (localFile) {
    await fs.mkdir(path.dirname(localFile), { recursive: true });
    try {
      await fs.rename(tempFilePath, localFile);
    } catch (err) {
      if (err?.code === 'EXDEV') {
        await fs.copyFile(tempFilePath, localFile);
        await fs.unlink(tempFilePath).catch(() => {});
      } else {
        throw err;
      }
    }
    const st = await fs.stat(localFile);
    if (!st.isFile() || st.size <= 0) {
      throw new Error('Stored file is empty');
    }
    rememberMileswebObject(key);
    return { key, sizeBytes: st.size };
  }

  await withClient(async (client, config) => {
    const full = remotePath(config, key);
    const slash = full.lastIndexOf('/');
    const dir = full.slice(0, slash);
    await client.cd('/');
    if (dir) await client.ensureDir(dir);
    await client.cd('/');
    await client.uploadFrom(fsSync.createReadStream(tempFilePath), full);
    const size = await client.size(full);
    if (!(Number(size) > 0)) {
      throw new Error('MilesWeb upload did not store the file');
    }
  });
  await fs.unlink(tempFilePath).catch(() => {});
  rememberMileswebObject(key);
  return { key };
}

export async function readMileswebObject(key, opts = {}) {
  if (!isAllowedUploadKey(key) || !isMileswebStorageEnabled()) return null;
  const localFile = localPathForKey(key);
  if (localFile) {
    try {
      const bytes = await fs.readFile(localFile);
      const maxBytes = Number(opts.maxBytes);
      const limit = Number.isFinite(maxBytes) && maxBytes > 0
        ? maxBytes
        : 8 * 1024 * 1024;
      if (!bytes.length || bytes.length > limit) return null;
      rememberMileswebObject(key);
      return bytes;
    } catch {
      return null;
    }
  }
  if (!opts.clientFactory && inFlightReads.has(key)) {
    return inFlightReads.get(key);
  }

  const run = (async () => {
    try {
      return await withClient(async (client, config) => {
        const cached = existsCache.get(key);
        const paths = [...new Set([
          ...(cached?.path ? [cached.path] : []),
          ...mileswebPathCandidates(key, config),
        ])];
        for (const path of paths) {
          try {
            const chunks = [];
            const sink = new Writable({
              write(chunk, _enc, callback) {
                chunks.push(Buffer.from(chunk));
                callback();
              },
            });
            await client.downloadTo(sink, path);
            const bytes = Buffer.concat(chunks);
            const maxBytes = Number(opts.maxBytes);
            const limit = Number.isFinite(maxBytes) && maxBytes > 0
              ? maxBytes
              : 8 * 1024 * 1024;
            if (!bytes.length || bytes.length > limit) continue;
            existsCache.set(key, { ok: true, path, at: Date.now() });
            return bytes;
          } catch (err) {
            if (!isMissingFileError(err)) throw err;
          }
        }
        return null;
      }, opts);
    } catch {
      return null;
    }
  })();

  if (opts.clientFactory) return run;
  inFlightReads.set(key, run);
  try {
    return await run;
  } finally {
    inFlightReads.delete(key);
  }
}

export async function deleteMileswebObject(key) {
  if (!isAllowedUploadKey(key) || !isMileswebStorageEnabled()) return;
  forgetMileswebObject(key);
  const localFile = localPathForKey(key);
  if (localFile) {
    try {
      await fs.unlink(localFile);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    return;
  }
  try {
    await withClient(async (client, config) => {
      await client.remove(remotePath(config, key));
    });
  } catch (err) {
    const message = err?.message || String(err);
    if (!/550|not found|no such file/i.test(message)) throw err;
  }
}
