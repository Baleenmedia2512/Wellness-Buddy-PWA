import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { addRepositoryLink } from '../../../features/repository/api/repository.handler.js';

function firstField(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

function parsePositionCodes(raw) {
  if (raw == null) return undefined;
  if (Array.isArray(raw)) {
    return raw.flatMap((part) => String(part || '').split(/[,|]/)).map((s) => s.trim()).filter(Boolean);
  }
  const text = String(raw).trim();
  if (!text) return undefined;
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || '').trim()).filter(Boolean);
      }
    } catch {
      /* fall through to CSV */
    }
  }
  return text.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
}

export default async function handler(req, res) {
  if (applyCors(req, res, 'POST, OPTIONS')) return;
  if (!isEnabled('ff.repository')) {
    return res.status(404).json({ ok: false, message: 'Feature not enabled' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'POST') return methodNotAllowed(res);

  return runService(res, async () => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    return addRepositoryLink({
      userId: firstField(body.userId),
      url: firstField(body.url),
      title: firstField(body.title),
      description: firstField(body.description),
      accessMode: firstField(body.accessMode),
      accessPositionCode: firstField(body.accessPositionCode),
      accessPositionCodes: parsePositionCodes(body.accessPositionCodes ?? body.accessPositionCode),
      presetId: firstField(body.presetId),
    });
  });
}
