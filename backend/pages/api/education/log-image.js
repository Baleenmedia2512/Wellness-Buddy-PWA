import { applyCors, methodNotAllowed } from '../../../shared/lib/handler.js';
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { validateGetLogImage } from '../../../features/education/education.validators.js';
import { getLogImage } from '../../../features/education/education.service.js';
import { sendStoredImage } from '../../../shared/lib/r2/sendImageRedirect.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') return methodNotAllowed(res);
  try {
    const result = await getLogImage(validateGetLogImage(req.query));
    if (result.httpStatus !== 200) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(result.httpStatus).json(result.body);
    }
    if (sendStoredImage(res, { r2Url: result.body?.r2Url, image: result.body?.image })) return;
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({ success: false, message: 'No image' });
  } catch (err) {
    res.setHeader('Cache-Control', 'no-store');
    if (err instanceof ValidationError) {
      return res.status(err.status || 400).json({ success: false, message: err.message });
    }
    return res.status(500).json({ success: false, message: 'Failed to load education image' });
  }
}
