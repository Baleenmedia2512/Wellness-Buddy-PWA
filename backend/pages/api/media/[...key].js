/**
 * GET /api/media/food/42/99/ab.jpg
 * Streams a file saved under wellnessvalley/uploads. Old R2 photos never hit this route
 * unless that exact key was uploaded here.
 *
 * Videos need a correct Content-Type and Accept-Ranges / 206 for <video> playback.
 */
import { applyCors, methodNotAllowed } from '../../../shared/lib/handler.js';
import { isAllowedUploadKey } from '../../../shared/lib/milesweb/objectKey.js';
import {
  getNginxAccelRedirectPath,
  localFileStat,
  openMileswebReadStream,
  readMileswebObject,
} from '../../../shared/lib/milesweb/ftpStorage.js';
import { parseByteRange, sendFileResponse } from '../../../shared/lib/storage/serveLocalFile.js';

const CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mov: 'video/quicktime',
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, HEAD, OPTIONS')) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res);

  const parts = Array.isArray(req.query.key) ? req.query.key : [];
  const key = parts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  }).join('/');

  if (!isAllowedUploadKey(key)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).end();
  }

  const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
  const contentType = CONTENT_TYPES[ext] || 'application/octet-stream';

  const localStat = await localFileStat(key);
  if (localStat) {
    return sendFileResponse(req, res, {
      size: localStat.size,
      contentType,
      cacheControl: 'private, max-age=3600',
      accelRedirectPath: getNginxAccelRedirectPath(key),
      openStream: (range) => openMileswebReadStream(key, range),
    });
  }

  const bytes = await readMileswebObject(key);
  if (!bytes) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).end();
  }

  const size = bytes.length;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');

  const range = parseByteRange(req.headers.range, size);
  if (range) {
    const { start, end } = range;
    const chunk = bytes.subarray(start, end + 1);
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', String(chunk.length));
    if (req.method === 'HEAD') return res.end();
    return res.end(chunk);
  }

  if (req.headers.range) {
    res.setHeader('Content-Range', `bytes */${size}`);
    return res.status(416).end();
  }

  res.setHeader('Content-Length', String(size));
  if (req.method === 'HEAD') return res.status(200).end();
  return res.status(200).send(bytes);
}
