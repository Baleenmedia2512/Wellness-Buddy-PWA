import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { deleteRepositoryFile } from '../../../features/repository/api/repository.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, DELETE, OPTIONS')) return;
  if (!isEnabled('ff.repository')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'POST' && req.method !== 'DELETE') return methodNotAllowed(res);

  const body = typeof req.body === 'object' && req.body ? req.body : {};
  return runService(res, async () => deleteRepositoryFile({
    userId: body.userId ?? req.query.userId,
    fileId: body.fileId ?? req.query.fileId,
  }));
}
