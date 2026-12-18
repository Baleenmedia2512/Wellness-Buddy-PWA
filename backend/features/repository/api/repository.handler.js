/**
 * Repository use-cases — list / upload / delete / download meta.
 */
import crypto from 'node:crypto';
import { ValidationError } from '../../../shared/lib/ValidationError.js';
import { isEnabled } from '../../../shared/lib/feature-flags.js';
import logger from '../../../shared/lib/logger.js';
import { sendTransactionalMail } from '../../../shared/lib/smtp-mail.js';
import { findByUserId } from '../../user/user.repository.js';
import { isMileswebStorageEnabled } from '../../../shared/lib/milesweb/config.js';
import {
  deleteMileswebObject,
  localFileStat,
  putMileswebObjectFromFile,
  readMileswebObject,
} from '../../../shared/lib/milesweb/ftpStorage.js';
import { isAllowedUploadKey } from '../../../shared/lib/milesweb/objectKey.js';
import {
  hashFileStream,
  sniffAndValidateFile,
  unlinkQuietly,
} from '../../../shared/lib/storage/fileValidation.js';
import * as repo from '../data/repository.repo.js';
import {
  ACCESS_PRESETS,
  REPOSITORY_FLAG,
  REPOSITORY_LINK_EXTENSION,
  REPOSITORY_LINK_MIME,
  REPOSITORY_MAX_FILE_BYTES,
  REPOSITORY_QUOTA_BYTES,
  REPOSITORY_RESOURCE_LINK,
  assertQuotaAllows,
  buildRepositoryLinkStorageKey,
  buildRepositoryPaginationMeta,
  buildRepositoryStorageKey,
  buildRepositoryUplineDeleteEmail,
  evaluateRepositoryDeleteAccess,
  extensionFromFileName,
  isAllowedRepositoryExtension,
  isRepositoryLinkRow,
  isRepositoryOrgUploader,
  listAllowedExtensions,
  mimeForExtension,
  normalizeAccessRule,
  normalizeDescription,
  normalizeExternalUrl,
  normalizeLinkTitle,
  normalizeRepositoryPagination,
  normalizeRepositorySuggestQuery,
  positionAllowsAccess,
  toPublicRepositoryFile,
} from '../domain/repository.rules.js';
import {
  assertCanDelete,
  assertCanUpload,
  assertCanViewFile,
  filterOwnerIdsWithVisibleLibrary,
  getUplineUserIdsForOwner,
  loadRepositoryHierarchyContext,
  resolveRepositoryUploadAccess,
  resolveVisibleOwnerIds,
} from '../domain/permissions/repository.policy.js';

function assertFeature() {
  if (!isEnabled(REPOSITORY_FLAG)) {
    throw new ValidationError(404, 'Feature not enabled');
  }
}

function validateUserId(raw) {
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) {
    throw new ValidationError(400, 'userId is required');
  }
  return id;
}

async function loadPerson(userId) {
  const person = await findByUserId(
    userId,
    '"UserId", "UserName", "Email", "Role", "EventLevel"',
  );
  if (!person) throw new ValidationError(404, 'Account not found');
  return person;
}

function viewerPosition(person) {
  return person?.EventLevel || 'GUEST';
}

export async function getRepositoryMeta({ userId: rawUserId }) {
  assertFeature();
  const userId = validateUserId(rawUserId);
  const person = await loadPerson(userId);
  const usedBytes = await repo.sumBytesForOwner(userId);
  const uploadAccess = await resolveRepositoryUploadAccess(person.Role, userId);
  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        canUpload: uploadAccess.canUpload,
        uploadEligible: uploadAccess.uploadEligible,
        orgUploader: uploadAccess.orgUploader,
        quotaBytes: REPOSITORY_QUOTA_BYTES,
        usedBytes,
        remainingBytes: Math.max(0, REPOSITORY_QUOTA_BYTES - usedBytes),
        maxFileBytes: REPOSITORY_MAX_FILE_BYTES,
        accessPresets: ACCESS_PRESETS,
        allowedExtensions: listAllowedExtensions(),
        defaultAccess: { mode: 'min', positionCode: 'ASSOCIATE' },
      },
    },
  };
}

/**
 * Autocomplete Library documents by name or description (id + name; optional description).
 * Does not return full list rows.
 */
export async function suggestRepositoryFiles({
  userId: rawUserId,
  q: rawQ,
}) {
  assertFeature();
  const userId = validateUserId(rawUserId);
  const normalized = normalizeRepositorySuggestQuery(rawQ);
  if (!normalized) {
    return {
      httpStatus: 200,
      body: { ok: true, data: { suggestions: [] } },
    };
  }

  const person = await loadPerson(userId);
  const { ownerIds, seeAll } = await resolveVisibleOwnerIds(userId, {
    role: person.Role,
  });
  const isOrgUploader = isRepositoryOrgUploader(person.Role);
  const access = {
    viewerUserId: userId,
    viewerPositionCode: viewerPosition(person),
    skipPositionFilter: isOrgUploader,
  };

  const candidateOwnerIds = seeAll
    ? await filterOwnerIdsWithVisibleLibrary(await repo.listDistinctOwnerIds())
    : await filterOwnerIdsWithVisibleLibrary(ownerIds);
  if (!candidateOwnerIds.length) {
    return {
      httpStatus: 200,
      body: { ok: true, data: { suggestions: [] } },
    };
  }

  const rawSuggestions = await repo.suggestNames(candidateOwnerIds, {
    q: normalized.q,
    limit: normalized.limit,
    access,
  });
  const suggestions = rawSuggestions.map((row) => ({
    id: row.id,
    originalFileName: row.originalFileName,
    description: row.description || '',
  }));

  return {
    httpStatus: 200,
    body: { ok: true, data: { suggestions } },
  };
}

/**
 * Load one Library item for open/preview after autocomplete select.
 */
export async function getRepositoryFile({
  userId: rawUserId,
  fileId: rawFileId,
}) {
  assertFeature();
  const userId = validateUserId(rawUserId);
  const fileId = Number(rawFileId);
  if (!Number.isFinite(fileId) || fileId <= 0) {
    throw new ValidationError(400, 'fileId is required');
  }
  const person = await loadPerson(userId);
  const file = await repo.findById(fileId);
  await assertCanViewFile({
    viewerUserId: userId,
    viewerRole: person.Role,
    viewerPositionCode: viewerPosition(person),
    file,
  });

  let canDelete = false;
  if (isRepositoryOrgUploader(person.Role)) {
    canDelete = true;
  } else {
    const isOwner = Number(file.ownerUserId) === userId;
    let uplineUserIds = [];
    if (!isOwner) {
      const ctx = await loadRepositoryHierarchyContext(file.ownerUserId);
      uplineUserIds = getUplineUserIdsForOwner(file.ownerUserId, ctx);
    }
    canDelete = evaluateRepositoryDeleteAccess({
      viewerUserId: userId,
      ownerUserId: file.ownerUserId,
      uplineUserIds,
      viewerRole: person.Role,
    }).allowed;
  }

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        file: toPublicRepositoryFile(file, { canDelete }),
      },
    },
  };
}

export async function listRepositoryFiles({
  userId: rawUserId,
  search,
  extension,
  sort,
  limit,
  offset,
  page,
  pageSize,
}) {
  assertFeature();
  const userId = validateUserId(rawUserId);
  const person = await loadPerson(userId);
  const { ownerIds, seeAll, context: visibleContext } = await resolveVisibleOwnerIds(userId, {
    role: person.Role,
  });

  const paging = normalizeRepositoryPagination({ page, pageSize, limit, offset });
  const position = viewerPosition(person);
  const isOrgUploader = isRepositoryOrgUploader(person.Role);
  const access = {
    viewerUserId: userId,
    viewerPositionCode: position,
    skipPositionFilter: isOrgUploader,
  };
  const listOpts = {
    search,
    extension,
    sort,
    limit: paging.limit,
    offset: paging.offset,
    access,
  };

  // Hide uploads from coaches/uplines who are not Premium/trial today.
  const visibleOwnerIds = seeAll
    ? await filterOwnerIdsWithVisibleLibrary(await repo.listDistinctOwnerIds())
    : await filterOwnerIdsWithVisibleLibrary(ownerIds);

  const [rows, total] = visibleOwnerIds.length === 0
    ? [[], 0]
    : await Promise.all([
      repo.listByOwnerIds(visibleOwnerIds, listOpts),
      repo.countByOwnerIds(visibleOwnerIds, { search, extension, access }),
    ]);

  const needsUplineLookup = rows.some((row) => Number(row.ownerUserId) !== userId);
  const hierarchyCtx = needsUplineLookup
    ? (visibleContext || (await loadRepositoryHierarchyContext(userId)))
    : null;

  const files = [];
  for (const row of rows) {
    const isOwner = Number(row.ownerUserId) === userId;
    // Defense-in-depth: SQL already applies access for non-org uploaders.
    if (!isOwner && !isOrgUploader) {
      if (!positionAllowsAccess(position, {
        accessMode: row.accessMode,
        accessPositionCode: row.accessPositionCode,
      })) {
        continue;
      }
    }
    const uplineUserIds = isOwner || isOrgUploader
      ? []
      : getUplineUserIdsForOwner(row.ownerUserId, hierarchyCtx);
    const { allowed: canDelete } = evaluateRepositoryDeleteAccess({
      viewerUserId: userId,
      ownerUserId: row.ownerUserId,
      uplineUserIds,
      viewerRole: person.Role,
    });
    files.push(
      toPublicRepositoryFile(row, {
        canDelete,
      }),
    );
  }

  const pagination = buildRepositoryPaginationMeta({
    page: paging.page,
    pageSize: paging.pageSize,
    total,
  });

  const uploadAccess = await resolveRepositoryUploadAccess(person.Role, userId);
  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        files,
        pagination,
        canUpload: uploadAccess.canUpload,
        uploadEligible: uploadAccess.uploadEligible,
        usedBytes: await repo.sumBytesForOwner(userId),
        quotaBytes: REPOSITORY_QUOTA_BYTES,
      },
    },
  };
}

/**
 * Add an external http(s) link as a Repository resource (no file bytes / no quota).
 */
export async function addRepositoryLink({
  userId: rawUserId,
  url,
  title,
  description,
  accessMode,
  accessPositionCode,
  accessPositionCodes,
  presetId,
}) {
  assertFeature();
  const userId = validateUserId(rawUserId);
  const person = await loadPerson(userId);
  await assertCanUpload(person.Role, userId);

  const normalizedUrl = normalizeExternalUrl(url);
  if (!normalizedUrl.ok) throw new ValidationError(400, normalizedUrl.message);

  const access = normalizeAccessRule({
    mode: accessMode,
    positionCode: accessPositionCode,
    positionCodes: accessPositionCodes,
    presetId,
  });
  if (!access.ok) throw new ValidationError(400, access.message);

  const uniqueId = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const storageKey = buildRepositoryLinkStorageKey({
    ownerUserId: userId,
    uniqueId,
  });
  if (!storageKey || !isAllowedUploadKey(storageKey)) {
    throw new ValidationError(500, 'Could not build a valid storage key');
  }

  const displayName = normalizeLinkTitle(title, normalizedUrl.host);
  const row = await repo.insertFile({
    ownerUserId: userId,
    originalFileName: displayName,
    extension: REPOSITORY_LINK_EXTENSION,
    mimeType: REPOSITORY_LINK_MIME,
    fileSizeBytes: 0,
    description: normalizeDescription(description),
    storageKey,
    resourceType: REPOSITORY_RESOURCE_LINK,
    externalUrl: normalizedUrl.url,
    accessMode: access.mode,
    accessPositionCode: access.positionCode,
  });

  return {
    httpStatus: 200,
    body: {
      ok: true,
      data: {
        file: toPublicRepositoryFile(row, { canDelete: true }),
        usedBytes: await repo.sumBytesForOwner(userId),
        quotaBytes: REPOSITORY_QUOTA_BYTES,
      },
    },
  };
}

export async function uploadRepositoryFile({
    userId: rawUserId,
    file,
    description,
    accessMode,
    accessPositionCode,
    accessPositionCodes,
    presetId,
  }) {
    try {
      assertFeature();
      if (!isMileswebStorageEnabled()) {
        throw new ValidationError(503, 'File storage is not configured on this server');
      }
      const userId = validateUserId(rawUserId);
      const person = await loadPerson(userId);
      await assertCanUpload(person.Role, userId);

      if (!file?.filepath) throw new ValidationError(400, 'A file is required');
      const originalName = String(file.originalFilename || file.newFilename || 'file').trim() || 'file';
      const ext = extensionFromFileName(originalName);
      if (!isAllowedRepositoryExtension(ext)) {
        throw new ValidationError(
          400,
          `File type .${ext || '?'} is not allowed. Use: ${listAllowedExtensions().join(', ')}`,
        );
      }

      const size = Number(file.size || 0);
      const usedBytes = await repo.sumBytesForOwner(userId);
      const quota = assertQuotaAllows(usedBytes, size);
      if (!quota.ok) throw new ValidationError(400, quota.message);

      const access = normalizeAccessRule({
        mode: accessMode,
        positionCode: accessPositionCode,
        positionCodes: accessPositionCodes,
        presetId,
      });
      if (!access.ok) throw new ValidationError(400, access.message);

      const sniff = await sniffAndValidateFile(file.filepath, {
        allowedExtensions: listAllowedExtensions(),
        expectedExtension: ext,
      });
      if (!sniff.ok) {
        throw new ValidationError(400, sniff.message);
      }

      const { sha256, sizeBytes } = await hashFileStream(file.filepath);
      if (!sizeBytes) throw new ValidationError(400, 'File is empty');
      const quota2 = assertQuotaAllows(usedBytes, sizeBytes);
      if (!quota2.ok) throw new ValidationError(400, quota2.message);

      const hash = sha256.slice(0, 20);
      const verifiedExt = sniff.ext || ext;
      const uniqueId = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
      const storageKey = buildRepositoryStorageKey({
        ownerUserId: userId,
        hash,
        extension: verifiedExt,
        uniqueId,
      });
      if (!storageKey || !isAllowedUploadKey(storageKey)) {
        throw new ValidationError(500, 'Could not build a valid storage key');
      }

      try {
        await putMileswebObjectFromFile({ key: storageKey, tempFilePath: file.filepath });
      } catch (err) {
        const msg = err?.message || String(err);
        throw new ValidationError(
          503,
          /certificate|TLS|SSL|ECONN|timeout|421|530/i.test(msg)
            ? 'Could not store the file on storage. Check storage settings and try again.'
            : `Could not store the file: ${msg}`,
        );
      }

      let row;
      try {
        row = await repo.insertFile({
          ownerUserId: userId,
          originalFileName: originalName.slice(0, 255),
          extension: verifiedExt,
          mimeType: String(mimeForExtension(verifiedExt) || sniff.mime || file.mimetype || 'application/octet-stream').slice(0, 120),
          fileSizeBytes: sizeBytes,
          description: normalizeDescription(description),
          storageKey,
          accessMode: access.mode,
          accessPositionCode: access.positionCode,
        });
      } catch (err) {
        const isDuplicateKey =
          err?.code === 'P2010' && /1062|uq_repository_storage_key/i.test(String(err?.meta?.message || err?.message || ''));
        if (!isDuplicateKey) {
          try {
            await deleteMileswebObject(storageKey);
          } catch {
            /* ignore cleanup */
          }
        }
        throw err;
      }

      return {
        httpStatus: 200,
        body: {
          ok: true,
          data: {
            file: toPublicRepositoryFile(row, { canDelete: true }),
            usedBytes: await repo.sumBytesForOwner(userId),
            quotaBytes: REPOSITORY_QUOTA_BYTES,
          },
        },
      };
    } finally {
      await unlinkQuietly(file?.filepath);
    }
  }

  export async function deleteRepositoryFile({
    userId: rawUserId,
    fileId: rawFileId,
  }) {
    assertFeature();
    const userId = validateUserId(rawUserId);
    const person = await loadPerson(userId);
    const fileId = Number(rawFileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      throw new ValidationError(400, 'fileId is required');
    }

    const existing = await repo.findById(fileId);
      const deleteAccess = await assertCanDelete({
        viewerUserId: userId,
        viewerRole: person.Role,
        file: existing,
      });

      const deleted = await repo.deleteById(fileId);
      if(!deleted) throw new ValidationError(404, 'File not found');

      if (!isRepositoryLinkRow(deleted)) {
        try {
          await deleteMileswebObject(deleted.storageKey);
        } catch(err) {
          // Metadata already removed; log-equivalent via throw only if unexpected
          if (!/550|not found|no such file/i.test(err?.message || '')) {
            throw err;
          }
        }
      }

    if(deleteAccess.notifyOwner) {
      try {
        const owner = await findByUserId(
          existing.ownerUserId,
          '"UserId", "UserName", "Email"',
        );
        const ownerEmail = String(owner?.Email || '').trim();
        if (ownerEmail && ownerEmail.includes('@')) {
          let deletedAtLabel = '';
          try {
            deletedAtLabel = `${new Intl.DateTimeFormat('en-IN', {
              dateStyle: 'medium',
              timeStyle: 'short',
              timeZone: 'Asia/Kolkata',
            }).format(new Date())} IST`;
          } catch {
            deletedAtLabel = new Date().toISOString();
          }
          const mailContent = buildRepositoryUplineDeleteEmail({
            ownerName: owner?.UserName || existing.ownerName,
            actorName: person.UserName,
            actorEmail: person.Email,
            actorUserId: userId,
            fileName: existing.originalFileName,
            deletedAtLabel,
          });
          await sendTransactionalMail({
            to: ownerEmail,
            ...mailContent,
          });
          logger.info('repository upline delete notification sent', {
            fileId,
            ownerUserId: existing.ownerUserId,
            actorUserId: userId,
          });
        } else {
          logger.warn('repository upline delete notification skipped (missing owner email)', {
            fileId,
            ownerUserId: existing.ownerUserId,
            actorUserId: userId,
          });
        }
      } catch (mailErr) {
        logger.warn('repository upline delete notification failed', {
          fileId,
          ownerUserId: existing.ownerUserId,
          actorUserId: userId,
          message: mailErr?.message || String(mailErr),
        });
      }
    }

    return {
      httpStatus: 200,
      body: {
        ok: true,
        data: {
          deletedId: fileId,
          usedBytes: await repo.sumBytesForOwner(userId),
          quotaBytes: REPOSITORY_QUOTA_BYTES,
        },
      },
    };
  }

  /**
   * AuthZ + load bytes for download (supports up to REPOSITORY_MAX_FILE_BYTES).
   */
  export async function prepareRepositoryDownload({
    userId: rawUserId,
    fileId: rawFileId,
  }) {
    assertFeature();
    const userId = validateUserId(rawUserId);
    const person = await loadPerson(userId);
    const fileId = Number(rawFileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      throw new ValidationError(400, 'fileId is required');
    }

    const file = await repo.findById(fileId);
    await assertCanViewFile({
      viewerUserId: userId,
      viewerRole: person.Role,
      viewerPositionCode: viewerPosition(person),
      file,
    });

    if (isRepositoryLinkRow(file)) {
      const externalUrl = String(file.externalUrl || '').trim();
      if (!externalUrl) {
        throw new ValidationError(404, 'Link URL is missing');
      }
      return {
        file,
        isLink: true,
        externalUrl,
        downloadName: file.originalFileName || 'link',
        contentType: file.mimeType || REPOSITORY_LINK_MIME,
      };
    }

    if (!isMileswebStorageEnabled()) {
      throw new ValidationError(503, 'File storage is not configured on this server');
    }

    const downloadName = file.originalFileName || `file.${file.extension || 'bin'}`;
    const contentType = file.mimeType || mimeForExtension(file.extension);

    const localStat = await localFileStat(file.storageKey);
    if (localStat) {
      return {
        file,
        isLocal: true,
        storageKey: file.storageKey,
        size: localStat.size,
        downloadName,
        contentType,
      };
    }

    const bytes = await readMileswebObject(file.storageKey, {
      maxBytes: REPOSITORY_MAX_FILE_BYTES,
    });
    if (!bytes) {
      throw new ValidationError(404, 'File bytes not found on storage');
    }

    return {
      file,
      isLocal: false,
      bytes,
      downloadName,
      contentType,
    };
  }
