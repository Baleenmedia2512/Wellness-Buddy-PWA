import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { parseMultipartRequest } from '../../../shared/lib/storage/fileValidation.js';
import { uploadMedia } from '../../../features/gbp-listing/api/request.handler.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

function firstField(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

function firstFile(value) {
  if (!value) return null;
  if (Array.isArray(value)) return value[0] || null;
  return value;
}

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (!isEnabled('ff.gbp-listing')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'POST') return methodNotAllowed(res);

  return runService(res, async () => {
    const { fields, files } = await parseMultipartRequest(req, {
      maxFileSize: 80 * 1024 * 1024,
      multiples: false,
    });
    return uploadMedia({
      userId: firstField(fields.userId),
      requestId: firstField(fields.requestId),
      file: firstFile(files.file) || firstFile(files.media) || firstFile(files.image) || firstFile(files.video),
    });
  });
}
