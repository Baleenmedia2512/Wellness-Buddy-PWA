import { applyCors, methodNotAllowed } from '../../../shared/lib/handler.js';
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { validateMealImageInput } from '../../../features/food-corrections/food-corrections.validators.js';
import { getMealImage } from '../../../features/food-corrections/food-corrections.service.js';
import { sendStoredImage } from '../../../shared/lib/r2/sendImageRedirect.js';

/**
 * GET /api/food-corrections/meal-image?userId=&id=
 * Default: raw image/jpeg for <img src> (browser-cacheable).
 * ?format=json → { success, image } (weight/image-compatible).
 */
export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, OPTIONS')) return;
  if (req.method !== 'GET') return methodNotAllowed(res);

  try {
    const input = validateMealImageInput(req.query);
    const result = await getMealImage(input);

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
    console.error('[meal-image]', err);
    return res.status(500).json({ success: false, message: 'Failed to load meal image' });
  }
}
