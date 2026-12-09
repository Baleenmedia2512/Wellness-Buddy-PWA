import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import { isMileswebStorageEnabled } from '../../../shared/lib/milesweb/config.js';
import { putMileswebObjectFromFile } from '../../../shared/lib/milesweb/ftpStorage.js';
import { mileswebRedirectUrl } from '../../../shared/lib/milesweb/objectKey.js';
import {
  hashFileStream,
  sniffAndValidateFile,
  unlinkQuietly,
} from '../../../shared/lib/storage/fileValidation.js';
import { findByUserId } from '../../user/user.repository.js';
import { PORTFOLIO_FLAG } from '../domain/access.rules.js';
import { validateUserId } from '../validation/access.schema.js';

const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const ALLOWED_VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v'];
const ALLOWED_MIME = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
]);

function featureDisabled() {
  throw new ValidationError(404, 'Coach Website is not available');
}

function extensionFromName(name) {
  const raw = String(name || '');
  const dot = raw.lastIndexOf('.');
  return dot >= 0 ? raw.slice(dot + 1).toLowerCase() : '';
}

/**
 * Upload an intro video to local/MilesWeb storage for a paid coach (streamed, no RAM buffer).
 * @param {{ userId: unknown, file: { filepath: string, mimetype?: string, size?: number, originalFilename?: string } }} input
 */
export async function uploadIntroVideo({ userId: rawUserId, file }) {
  try {
    if (!isEnabled(PORTFOLIO_FLAG)) featureDisabled();
    if (!isMileswebStorageEnabled()) {
      throw new ValidationError(503, 'Video storage is not configured on this server');
    }

    const userId = validateUserId(rawUserId);
    const person = await findByUserId(userId, '"UserId", "Role"');
    if (!person) throw new ValidationError(404, 'Account not found');

    if (!file?.filepath) {
      throw new ValidationError(400, 'A video file is required');
    }

    const mime = String(file.mimetype || '').toLowerCase();
    if (mime && !ALLOWED_MIME.has(mime)) {
      throw new ValidationError(400, 'Use MP4, WebM, or MOV video only');
    }

    const size = Number(file.size || 0);
    if (size <= 0) throw new ValidationError(400, 'Video file is empty');
    if (size > MAX_VIDEO_BYTES) {
      throw new ValidationError(400, 'Intro video must be 80 MB or smaller');
    }

    const sniff = await sniffAndValidateFile(file.filepath, {
      allowedExtensions: ALLOWED_VIDEO_EXTS,
      expectedExtension: extensionFromName(file.originalFilename),
    });
    if (!sniff.ok) {
      throw new ValidationError(400, 'Use MP4, WebM, or MOV video only');
    }

    const { sha256, sizeBytes } = await hashFileStream(file.filepath);
    if (!sizeBytes) throw new ValidationError(400, 'Video file is empty');
    if (sizeBytes > MAX_VIDEO_BYTES) {
      throw new ValidationError(400, 'Intro video must be 80 MB or smaller');
    }

    const hash = sha256.slice(0, 16);
    const key = `coach-portfolio/${userId}/intro-${hash}.${sniff.ext}`;

    await putMileswebObjectFromFile({ key, tempFilePath: file.filepath });
    const url = mileswebRedirectUrl(key);

    return {
      httpStatus: 200,
      body: {
        ok: true,
        data: {
          key,
          url,
          contentType: sniff.mime || mime || 'video/mp4',
          sizeBytes,
        },
      },
    };
  } finally {
    await unlinkQuietly(file?.filepath);
  }
}
