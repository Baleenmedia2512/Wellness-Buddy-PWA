/**
 * Run: node --test backend/shared/lib/milesweb/__tests__/config.test.js
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasMileswebFtpCredentials,
  isMileswebStorageEnabled,
  isRepositoryStorageKey,
  localUploadDirForKey,
  readMileswebConfig,
} from '../config.js';

const KEYS = [
  'MILESWEB_FTP_HOST',
  'MILESWEB_FTP_USER',
  'MILESWEB_FTP_PASSWORD',
  'MILESWEB_FTP_UPLOAD_ROOT',
  'MILESWEB_LOCAL_UPLOAD_DIR',
  'REPOSITORY_LOCAL_UPLOAD_DIR',
  'STORAGE_TMP_DIR',
  'NGINX_ACCEL_REDIRECT_PREFIX',
];

describe('isMileswebStorageEnabled', () => {
  const prev = {};
  beforeEach(() => {
    KEYS.forEach((k) => { prev[k] = process.env[k]; });
  });
  afterEach(() => {
    KEYS.forEach((k) => {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    });
  });

  it('is off when host, user, or password is missing', () => {
    delete process.env.MILESWEB_FTP_HOST;
    delete process.env.MILESWEB_FTP_USER;
    delete process.env.MILESWEB_FTP_PASSWORD;
    assert.equal(isMileswebStorageEnabled(), false);
  });

  it('is off when only the host is set', () => {
    process.env.MILESWEB_FTP_HOST = 'spectrum.herosite.pro';
    delete process.env.MILESWEB_FTP_USER;
    delete process.env.MILESWEB_FTP_PASSWORD;
    assert.equal(isMileswebStorageEnabled(), false);
  });

  it('is on only when host, user, password, and upload root are set', () => {
    process.env.MILESWEB_FTP_HOST = 'spectrum.herosite.pro';
    process.env.MILESWEB_FTP_USER = 'ftp-user';
    process.env.MILESWEB_FTP_PASSWORD = 'ftp-pass';
    process.env.MILESWEB_FTP_UPLOAD_ROOT = 'wellnessvalley/uploads';
    assert.equal(isMileswebStorageEnabled(), true);
    assert.equal(readMileswebConfig().uploadRoot, 'wellnessvalley/uploads');
  });

  it('keeps "." as the FTP account home', () => {
    process.env.MILESWEB_FTP_HOST = 'spectrum.herosite.pro';
    process.env.MILESWEB_FTP_USER = 'ftp-user';
    process.env.MILESWEB_FTP_PASSWORD = 'ftp-pass';
    process.env.MILESWEB_FTP_UPLOAD_ROOT = '.';
    assert.equal(isMileswebStorageEnabled(), true);
    assert.equal(readMileswebConfig().uploadRoot, '.');
  });

  it('enables storage when MILESWEB_LOCAL_UPLOAD_DIR is set without FTP', () => {
    delete process.env.MILESWEB_FTP_HOST;
    delete process.env.MILESWEB_FTP_USER;
    delete process.env.MILESWEB_FTP_PASSWORD;
    process.env.MILESWEB_LOCAL_UPLOAD_DIR = '/var/data/wellness-storage/uploads';
    process.env.NGINX_ACCEL_REDIRECT_PREFIX = '/_internal_uploads/';
    assert.equal(isMileswebStorageEnabled(), true);
    const cfg = readMileswebConfig();
    assert.equal(cfg.localUploadDir, '/var/data/wellness-storage/uploads');
    assert.equal(cfg.nginxAccelPrefix, '/_internal_uploads');
    assert.ok(cfg.localTmpDir);
  });

  it('routes only repository/* keys to local disk when REPOSITORY_LOCAL_UPLOAD_DIR is set without MILESWEB_LOCAL_UPLOAD_DIR', () => {
    delete process.env.MILESWEB_LOCAL_UPLOAD_DIR;
    process.env.MILESWEB_FTP_HOST = 'spectrum.herosite.pro';
    process.env.MILESWEB_FTP_USER = 'ftp-user';
    process.env.MILESWEB_FTP_PASSWORD = 'ftp-pass';
    process.env.MILESWEB_FTP_UPLOAD_ROOT = '.';
    process.env.REPOSITORY_LOCAL_UPLOAD_DIR = '/home/yvyunomg/wellness-storage/uploads';

    const cfg = readMileswebConfig();
    assert.equal(isMileswebStorageEnabled(), true);
    assert.equal(hasMileswebFtpCredentials(cfg), true);
    assert.equal(isRepositoryStorageKey('repository/42/file.pdf'), true);
    assert.equal(isRepositoryStorageKey('avatars/42/dp.jpg'), false);
    assert.equal(localUploadDirForKey('repository/42/file.pdf', cfg), '/home/yvyunomg/wellness-storage/uploads');
    assert.equal(localUploadDirForKey('avatars/42/dp.jpg', cfg), null);
    assert.ok(cfg.localTmpDir);
  });
});
