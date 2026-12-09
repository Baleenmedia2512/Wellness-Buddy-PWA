import { applyCors, methodNotAllowed, runService } from '../../../shared/lib/handler.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { parseMultipartRequest } from '../../../shared/lib/storage/fileValidation.js';
import { uploadRepositoryFile } from '../../../features/repository/api/repository.handler.js';
import { REPOSITORY_MAX_FILE_BYTES } from '../../../features/repository/domain/repository.rules.js';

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

/** Multipart may send CSV, repeated fields, or a JSON array string. */
function parsePositionCodesField(fields) {
  const raw = fields.accessPositionCodes ?? fields.accessPositionCode;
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
    const { fields, files } = await parseMultipartRequest(req, {
      maxFileSize: REPOSITORY_MAX_FILE_BYTES,
      multiples: false,
    });
    const positionCodes = parsePositionCodesField(fields);
    return uploadRepositoryFile({
      userId: firstField(fields.userId),
      description: firstField(fields.description),
      accessMode: firstField(fields.accessMode),
      accessPositionCode: firstField(fields.accessPositionCode),
      accessPositionCodes: positionCodes,
      presetId: firstField(fields.presetId),
      file: firstFile(files.file) || firstFile(files.document),
    });
  });
}
