/**
 * Run: node --test backend/shared/lib/milesweb/__tests__/ftpStorage.test.js
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import {
  getNginxAccelRedirectPath,
  localFileStat,
  mileswebObjectExists,
  mileswebPathCandidates,
  putMileswebObjectFromFile,
  readMileswebObject,
  rememberMileswebObject,
  forgetMileswebObject,
} from '../ftpStorage.js';

const KEYS = [
  'MILESWEB_FTP_HOST',
  'MILESWEB_FTP_USER',
  'MILESWEB_FTP_PASSWORD',
];

describe('mileswebPathCandidates', () => {
  it('checks the FTP home and the uploads folder for the same ImageKey', () => {
    const key = 'captures/279/21128/e012c5adfa6a7fc4.jpg';
    assert.deepEqual(
      mileswebPathCandidates(key, { uploadRoot: '.' }),
      [key, `wellnessvalley/uploads/${key}`],
    );
    assert.deepEqual(
      mileswebPathCandidates(key, { uploadRoot: 'wellnessvalley/uploads' }),
      [`wellnessvalley/uploads/${key}`, key],
    );
  });
});

describe('ftpStorage when MilesWeb FTP is off', () => {
  const prev = {};
  beforeEach(() => {
    KEYS.forEach((k) => { prev[k] = process.env[k]; });
    delete process.env.MILESWEB_FTP_HOST;
    delete process.env.MILESWEB_FTP_USER;
    delete process.env.MILESWEB_FTP_PASSWORD;
  });
  afterEach(() => {
    KEYS.forEach((k) => {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
  });

  it('does not open FTP for exists or read', async () => {
    forgetMileswebObject('avatars/1/a.jpg');
    rememberMileswebObject('avatars/1/a.jpg');
    assert.equal(await mileswebObjectExists('avatars/1/a.jpg'), false);
    assert.equal(await readMileswebObject('avatars/1/a.jpg'), null);
  });
});

describe('ftpStorage concurrency, transient retry, and error caching', () => {
  const envKeys = [
    ...KEYS,
    'MILESWEB_FTP_UPLOAD_ROOT',
    'MILESWEB_FTP_MAX_CONCURRENCY',
  ];
  const prev = {};

  beforeEach(() => {
    envKeys.forEach((k) => { prev[k] = process.env[k]; });
    process.env.MILESWEB_FTP_HOST = 'ftp.example.test';
    process.env.MILESWEB_FTP_USER = 'user';
    process.env.MILESWEB_FTP_PASSWORD = 'pass';
    process.env.MILESWEB_FTP_UPLOAD_ROOT = '.';
    process.env.MILESWEB_FTP_MAX_CONCURRENCY = '2';
  });

  afterEach(() => {
    envKeys.forEach((k) => {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
  });

  it('bounds concurrent FTP client sessions to MILESWEB_FTP_MAX_CONCURRENCY', async () => {
    let active = 0;
    let peak = 0;
    const keys = Array.from({ length: 6 }, (_, i) => `food/1/${i + 1}/photo.jpg`);
    keys.forEach((k) => forgetMileswebObject(k));

    const clientFactory = () => ({
      async access() {
        active += 1;
        if (active > peak) peak = active;
        await new Promise((r) => setTimeout(r, 15));
      },
      async size() {
        await new Promise((r) => setTimeout(r, 15));
        return 1024;
      },
      close() {
        active -= 1;
      },
    });

    const results = await Promise.all(
      keys.map((k) => mileswebObjectExists(k, { clientFactory, retryDelayMs: 0 })),
    );
    assert.deepEqual(results, [true, true, true, true, true, true]);
    assert.ok(peak <= 2, `expected peak <= 2, got ${peak}`);
    assert.equal(active, 0);
  });

  it('retries once on transient FTP connection errors and succeeds', async () => {
    const key = 'food/10/20/retry-ok.jpg';
    forgetMileswebObject(key);
    let accessAttempts = 0;

    const clientFactory = () => ({
      async access() {
        accessAttempts += 1;
        if (accessAttempts === 1) {
          throw new Error('421 Too many connections from this IP');
        }
      },
      async size() {
        return 2048;
      },
      close() {},
    });

    const ok = await mileswebObjectExists(key, { clientFactory, retryDelayMs: 0 });
    assert.equal(ok, true);
    assert.equal(accessAttempts, 2);
  });

  it('does not negative-cache transient FTP errors as missing files', async () => {
    const key = 'food/10/21/transient-miss.jpg';
    forgetMileswebObject(key);
    let fail = true;
    let calls = 0;

    const clientFactory = () => ({
      async access() {
        calls += 1;
        if (fail) throw new Error('ECONNRESET');
      },
      async size() {
        return 512;
      },
      close() {},
    });

    assert.equal(await mileswebObjectExists(key, { clientFactory, retryDelayMs: 0 }), false);
    assert.equal(calls, 2);

    // Next request must NOT be blocked by a 20s MISS_MS cache entry.
    fail = false;
    assert.equal(await mileswebObjectExists(key, { clientFactory, retryDelayMs: 0 }), true);
    assert.equal(calls, 3);
  });

  it('caches confirmed 550 missing files without transient retry', async () => {
    const key = 'food/10/22/confirmed-missing.jpg';
    forgetMileswebObject(key);
    let accessCalls = 0;

    const clientFactory = () => ({
      async access() {
        accessCalls += 1;
      },
      async size() {
        throw new Error('550 Can\'t check for file existence');
      },
      close() {},
    });

    assert.equal(await mileswebObjectExists(key, { clientFactory, retryDelayMs: 0 }), false);
    assert.equal(accessCalls, 1);
    assert.equal(await mileswebObjectExists(key, { clientFactory, retryDelayMs: 0 }), false);
    assert.equal(accessCalls, 1);
  });

  it('retries readMileswebObject once on transient FTP failure', async () => {
    const key = 'food/10/23/read-retry.jpg';
    forgetMileswebObject(key);
    let attempts = 0;

    const clientFactory = () => ({
      async access() {
        attempts += 1;
        if (attempts === 1) throw new Error('ETIMEDOUT');
      },
      async downloadTo(sink) {
        await new Promise((resolve, reject) => {
          sink.write(Buffer.from('jpeg-bytes'), 'utf8', (err) => (err ? reject(err) : resolve()));
        });
      },
      close() {},
    });

    const bytes = await readMileswebObject(key, { clientFactory, retryDelayMs: 0 });
    assert.equal(attempts, 2);
    assert.equal(bytes?.toString('utf8'), 'jpeg-bytes');
  });
});

describe('local dedicated-server disk mode', () => {
  const envKeys = [
    'MILESWEB_LOCAL_UPLOAD_DIR',
    'NGINX_ACCEL_REDIRECT_PREFIX',
  ];
  const prev = {};
  let rootDir;

  beforeEach(async () => {
    envKeys.forEach((k) => { prev[k] = process.env[k]; });
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-local-store-'));
    process.env.MILESWEB_LOCAL_UPLOAD_DIR = rootDir;
    process.env.NGINX_ACCEL_REDIRECT_PREFIX = '/_internal_uploads';
  });

  afterEach(async () => {
    envKeys.forEach((k) => {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
    if (rootDir) await fs.rm(rootDir, { recursive: true, force: true });
  });

  it('moves temp upload atomically to disk and builds X-Accel-Redirect path', async () => {
    const tmpFile = path.join(rootDir, 'upload.tmp');
    await fs.writeFile(tmpFile, 'pdf-content-bytes');
    const key = 'repository/42/sample123.pdf';
    forgetMileswebObject(key);

    const res = await putMileswebObjectFromFile({ key, tempFilePath: tmpFile });
    assert.equal(res.key, key);
    assert.equal(res.sizeBytes, 17);

    const stat = await localFileStat(key);
    assert.equal(stat?.size, 17);
    assert.equal(
      getNginxAccelRedirectPath(key),
      '/_internal_uploads/repository/42/sample123.pdf',
    );
  });
});

describe('split mode: repository local + avatars FTP', () => {
  const envKeys = [
    'MILESWEB_LOCAL_UPLOAD_DIR',
    'REPOSITORY_LOCAL_UPLOAD_DIR',
    'MILESWEB_FTP_HOST',
    'MILESWEB_FTP_USER',
    'MILESWEB_FTP_PASSWORD',
    'MILESWEB_FTP_UPLOAD_ROOT',
  ];
  const prev = {};
  let repoDir;

  beforeEach(async () => {
    envKeys.forEach((k) => { prev[k] = process.env[k]; });
    repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wb-repo-only-'));
    delete process.env.MILESWEB_LOCAL_UPLOAD_DIR;
    process.env.REPOSITORY_LOCAL_UPLOAD_DIR = repoDir;
    process.env.MILESWEB_FTP_HOST = 'spectrum.herosite.pro';
    process.env.MILESWEB_FTP_USER = 'ftp-user';
    process.env.MILESWEB_FTP_PASSWORD = 'ftp-pass';
    process.env.MILESWEB_FTP_UPLOAD_ROOT = '.';
  });

  afterEach(async () => {
    envKeys.forEach((k) => {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
    if (repoDir) await fs.rm(repoDir, { recursive: true, force: true });
  });

  it('stores repository/* on local disk while avatars/* still check FTP', async () => {
    const tmpFile = path.join(repoDir, 'upload.tmp');
    await fs.writeFile(tmpFile, 'repo-bytes');
    const repoKey = 'repository/99/doc123.pdf';
    forgetMileswebObject(repoKey);

    await putMileswebObjectFromFile({ key: repoKey, tempFilePath: tmpFile });
    assert.equal((await localFileStat(repoKey))?.size, 10);

    const avatarKey = 'avatars/99/dp123.jpg';
    forgetMileswebObject(avatarKey);
    assert.equal(await localFileStat(avatarKey), null);

    let ftpCalled = false;
    const ok = await mileswebObjectExists(avatarKey, {
      clientFactory: () => ({
        async access() {},
        async size() { ftpCalled = true; return 1234; },
        close() {},
      }),
    });
    assert.equal(ftpCalled, true);
    assert.equal(ok, true);
  });
});
