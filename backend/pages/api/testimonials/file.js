/**
 * GET /api/testimonials/file?path=&exp=&sig=
 * Serves a testimonial photo or video saved on this machine.
 */
import { applyCors, methodNotAllowed } from '../../../shared/lib/handler.js';
import {
  getNginxTestimonialAccelPath,
  openTestimonialReadStream,
  statTestimonialFile,
  verifyTestimonialFileRequest,
} from '../../../shared/lib/testimonial-files/localFileStorage.js';
import { sendFileResponse } from '../../../shared/lib/storage/serveLocalFile.js';

const CONTENT_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  json: 'application/json',
  mp4: 'video/mp4',
  webm: 'video/webm',
  part: 'application/octet-stream',
};

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, HEAD, OPTIONS')) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res);

  const filePath = String(req.query.path || '');
  const expiresAtMs = Number(req.query.exp);
  const signature = String(req.query.sig || '');
  if (!verifyTestimonialFileRequest(filePath, expiresAtMs, signature)) {
    return res.status(404).end();
  }

  const st = await statTestimonialFile(filePath);
  if (!st) return res.status(404).end();

  const ext = filePath.slice(filePath.lastIndexOf('.') + 1).toLowerCase();
  return sendFileResponse(req, res, {
    size: st.size,
    contentType: CONTENT_TYPES[ext] || 'application/octet-stream',
    cacheControl: 'private, max-age=300',
    accelRedirectPath: getNginxTestimonialAccelPath(filePath),
    openStream: (range) => openTestimonialReadStream(filePath, range),
  });
}
