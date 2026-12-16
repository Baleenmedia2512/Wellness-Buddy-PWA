import { applyCors, methodNotAllowed } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import {
  getNginxAccelRedirectPath,
  openMileswebReadStream,
} from '../../../shared/lib/milesweb/ftpStorage.js';
import { sendFileResponse } from '../../../shared/lib/storage/serveLocalFile.js';
import { prepareRepositoryDownload } from '../../../features/repository/api/repository.handler.js';

export default async function handler(req, res) {
  if (applyCors(req, res, 'GET, HEAD, OPTIONS')) return;
  if (!isEnabled('ff.repository')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res);

  try {
    const prepared = await prepareRepositoryDownload({
      userId: req.query.userId,
      fileId: req.query.fileId,
    });

    if (prepared.isLink) {
      return res.status(200).json({
        ok: true,
        data: {
          resourceType: 'link',
          externalUrl: prepared.externalUrl,
          fileName: prepared.downloadName,
        },
      });
    }

    const safeName = String(prepared.downloadName || 'download')
      .replace(/[^\w.\- ()[\]]+/g, '_')
      .slice(0, 180);
    const contentType = prepared.contentType || 'application/octet-stream';
    const wantsInline = String(req.query.inline || '') === '1'
      && /^(image\/|video\/|audio\/|application\/pdf$|text\/(plain|csv)$)/i.test(contentType);
    const dispositionType = wantsInline ? 'inline' : 'attachment';
    const contentDisposition = `${dispositionType}; filename="${safeName}"`;

    if (prepared.isLocal) {
      return sendFileResponse(req, res, {
        size: prepared.size,
        contentType,
        cacheControl: 'no-store, no-cache, must-revalidate',
        contentDisposition,
        accelRedirectPath: getNginxAccelRedirectPath(prepared.storageKey),
        openStream: (range) => openMileswebReadStream(prepared.storageKey, range),
      });
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(prepared.bytes.length));
    res.setHeader('Content-Disposition', contentDisposition);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).send(prepared.bytes);
  } catch (err) {
    if (err && err.status) {
      return res.status(err.status).json({ ok: false, message: err.message });
    }
    console.error('[repository/download]', err);
    return res.status(500).json({ ok: false, message: 'Internal server error' });
  }
}
