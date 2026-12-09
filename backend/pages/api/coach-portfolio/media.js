import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { parseMultipartRequest } from '../../../shared/lib/storage/fileValidation.js';
import { uploadPortfolioMedia } from '../../../features/coach-portfolio/api/media.handler.js';
import { assertDigitalPortfolioAllowed } from '../../../features/coach-portfolio/api/portfolio-access.guard.js';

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
  if (!isEnabled('ff.coach-portfolio')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'POST') return methodNotAllowed(res);

  return runService(res, async () => {
    const { fields, files } = await parseMultipartRequest(req, {
      maxFileSize: 2 * 1024 * 1024,
      multiples: false,
    });
    const userId = firstField(fields.userId);
    await assertDigitalPortfolioAllowed(req, userId);
    return uploadPortfolioMedia({
      userId,
      slot: firstField(fields.slot),
      file: firstFile(files.image) || firstFile(files.file),
    });
  });
}
