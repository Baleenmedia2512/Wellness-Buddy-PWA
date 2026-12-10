/**
 * Zero-copy file download helper:
 *  - In production behind Nginx (when NGINX_ACCEL_REDIRECT_PREFIX is configured),
 *    responds with X-Accel-Redirect so Nginx streams the file via sendfile().
 *  - Otherwise (local dev / direct Node), streams chunks from disk via
 *    fs.createReadStream with HTTP Range (206) support and no full-file RAM buffer.
 */
import { pipeline } from 'stream/promises';

export function parseByteRange(rangeHeader, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader || '').trim());
  if (!match) return null;
  const startRaw = match[1];
  const endRaw = match[2];
  if (!startRaw && !endRaw) return null;

  let start;
  let end;
  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startRaw);
    end = endRaw ? Number(endRaw) : size - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= size) {
    return null;
  }
  return { start, end: Math.min(end, size - 1) };
}

export async function sendFileResponse(req, res, {
  size,
  contentType = 'application/octet-stream',
  cacheControl = 'private, max-age=3600',
  contentDisposition = null,
  accelRedirectPath = null,
  openStream,
}) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (contentDisposition) {
    res.setHeader('Content-Disposition', contentDisposition);
  }

  if (accelRedirectPath) {
    res.setHeader('X-Accel-Redirect', accelRedirectPath);
    return res.status(200).end();
  }

  res.setHeader('Accept-Ranges', 'bytes');

  const rangeHeader = req.headers?.range;
  const range = rangeHeader ? parseByteRange(rangeHeader, size) : null;
  if (range) {
    const { start, end } = range;
    const chunkSize = end - start + 1;
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', String(chunkSize));
    if (req.method === 'HEAD') return res.end();
    return streamToResponse(openStream({ start, end }), res);
  }

  if (rangeHeader) {
    res.setHeader('Content-Range', `bytes */${size}`);
    return res.status(416).end();
  }

  res.setHeader('Content-Length', String(size));
  if (req.method === 'HEAD') return res.status(200).end();
  return streamToResponse(openStream(), res);
}

async function streamToResponse(stream, res) {
  try {
    await pipeline(stream, res);
  } catch (err) {
    // Client aborted download / scrubbed video — expected on media Range requests.
    if (err?.code === 'ERR_STREAM_PREMATURE_CLOSE' || res.destroyed || res.writableEnded) {
      return;
    }
    throw err;
  }
}
