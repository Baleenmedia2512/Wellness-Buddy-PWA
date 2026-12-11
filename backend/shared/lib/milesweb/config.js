import path from 'path';

/**
 * Storage configuration for local dedicated-server disk or MilesWeb FTP fallback.
 * When MILESWEB_LOCAL_UPLOAD_DIR is set, uploads/reads/deletes use local disk
 * directly without FTP. When REPOSITORY_LOCAL_UPLOAD_DIR is set (without
 * MILESWEB_LOCAL_UPLOAD_DIR), only `repository/...` keys use local disk while
 * avatars/photos continue using MilesWeb FTP. Optional
 * NGINX_ACCEL_REDIRECT_PREFIX enables zero-copy Nginx X-Accel-Redirect downloads.
 */

export function isRepositoryStorageKey(key) {
  return typeof key === 'string' && key.startsWith('repository/');
}

export function readMileswebConfig(env = process.env) {
  const host = String(env.MILESWEB_FTP_HOST || '').trim();
  const user = String(env.MILESWEB_FTP_USER || '').trim();
  const password = String(env.MILESWEB_FTP_PASSWORD || '');
  const uploadRoot = String(env.MILESWEB_FTP_UPLOAD_ROOT || 'wellnessvalley/uploads')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  // "." means the FTP account home (cPanel chroot already points at uploads).
  const port = Number(env.MILESWEB_FTP_PORT || 21);
  const secure = String(env.MILESWEB_FTP_SECURE || 'true').toLowerCase() !== 'false';
  // cPanel FTPS often uses a self-signed cert. Default allow; set
  // MILESWEB_FTP_TLS_REJECT_UNAUTHORIZED=true to enforce CA validation.
  const tlsRejectUnauthorized = String(
    env.MILESWEB_FTP_TLS_REJECT_UNAUTHORIZED || 'false',
  ).toLowerCase() === 'true';
  const publicBase = String(env.MILESWEB_PUBLIC_UPLOAD_BASE || '').trim().replace(/\/+$/, '');
  // Local disk storage path (dedicated server or local dev). When set, put/read/delete skip FTP.
  const localUploadDir = String(env.MILESWEB_LOCAL_UPLOAD_DIR || '').trim();
  const repositoryLocalUploadDir = String(env.REPOSITORY_LOCAL_UPLOAD_DIR || '').trim();
  const rawTmpDir = String(env.STORAGE_TMP_DIR || env.MILESWEB_LOCAL_TMP_DIR || '').trim();
  const tmpBaseDir = localUploadDir || repositoryLocalUploadDir;
  const localTmpDir = rawTmpDir || (tmpBaseDir ? path.join(path.resolve(tmpBaseDir), '.tmp') : '');
  const nginxAccelPrefix = String(env.NGINX_ACCEL_REDIRECT_PREFIX || '').trim().replace(/\/+$/, '');

  return {
    host,
    user,
    password,
    uploadRoot,
    port: Number.isFinite(port) && port > 0 ? port : 21,
    secure,
    tlsRejectUnauthorized,
    publicBase: publicBase || null,
    localUploadDir: localUploadDir || null,
    repositoryLocalUploadDir: repositoryLocalUploadDir || null,
    localTmpDir: localTmpDir || null,
    nginxAccelPrefix: nginxAccelPrefix || null,
  };
}

export function hasMileswebFtpCredentials(config = readMileswebConfig()) {
  return Boolean(config?.host && config?.user && config?.password && config?.uploadRoot);
}

export function localUploadDirForKey(key, config = readMileswebConfig()) {
  if (isRepositoryStorageKey(key) && config?.repositoryLocalUploadDir) {
    return config.repositoryLocalUploadDir;
  }
  return config?.localUploadDir || null;
}

export function isMileswebStorageEnabled(env = process.env) {
  const config = readMileswebConfig(env);
  if (config.localUploadDir || config.repositoryLocalUploadDir) return true;
  return hasMileswebFtpCredentials(config);
}
