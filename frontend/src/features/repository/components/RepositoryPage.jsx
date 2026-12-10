import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Download,
  Eye,
  Loader2,
} from 'lucide-react';
import { isFlagEnabled } from '../../../config/featureFlags';
import FileAttachmentPreview from '../../../shared/components/FileAttachmentPreview';
import FullscreenProfilePhotoViewer from '../../../shared/components/FullscreenProfilePhotoViewer';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import { setVisibilityAwareInterval } from '../../../shared/utils/visibilityAwareInterval';
import {
  REPOSITORY_FLAG,
  SORT_OPTIONS,
  formatBytes,
  formatShortDate,
  hasRepositoryListChanged,
  mergeUploadedRepositoryFile,
  previewKindForExtension,
  removeDeletedRepositoryFile,
} from '../domain/repository.rules';
import {
  deleteRepositoryFile,
  downloadRepositoryFile,
  fetchRepositoryList,
  fetchRepositoryMeta,
  fetchRepositoryPreview,
  repositoryStreamUrl,
  uploadRepositoryFile,
} from '../services/repositoryApi';
import RepositoryUploadSheet from './RepositoryUploadSheet';
import RepositoryPreviewModal from './RepositoryPreviewModal';

const REPO_SYNC_CHANNEL = 'wv-repository-sync';
const REPO_REALTIME_POLL_MS = 8000;

function notifyRepositoryChanged() {
  if (typeof BroadcastChannel === 'undefined') return;
  try {
    const channel = new BroadcastChannel(REPO_SYNC_CHANNEL);
    channel.postMessage({ type: 'changed', at: Date.now() });
    channel.close();
  } catch {
    /* ignore unsupported contexts */
  }
}

export default function RepositoryPage({ userId }) {
  const [files, setFiles] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [extension, setExtension] = useState('');
  const [sort, setSort] = useState('newest');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [previewFile, setPreviewFile] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadNotice, setDownloadNotice] = useState(null);
  const [syncNotice, setSyncNotice] = useState('');

  const filesRef = useRef([]);
  filesRef.current = files;
  const metaRef = useRef(null);
  metaRef.current = meta;
  const hasLoadedOnceRef = useRef(false);
  const requestSeqRef = useRef(0);
  const syncInFlightRef = useRef(false);

  const canUpload = Boolean(meta?.canUpload);

  const load = useCallback(async ({ silent = false, manual = false } = {}) => {
    if (userId == null) return;
    if (silent && syncInFlightRef.current) return;

    const seq = ++requestSeqRef.current;
    syncInFlightRef.current = true;
    if (manual) {
      setRefreshing(true);
    } else if (!silent) {
      setLoading(true);
    }
    if (!silent) {
      setError('');
    }

    try {
      const [metaRes, listRes] = await Promise.all([
        fetchRepositoryMeta(userId),
        fetchRepositoryList(userId, { search, extension, sort }),
      ]);
      if (seq !== requestSeqRef.current) return;

      const nextMeta = metaRes?.data || null;
      const nextFiles = listRes?.data?.files || [];
      const prevFiles = filesRef.current;
      const listChanged = hasRepositoryListChanged(prevFiles, nextFiles);

      if (
        !metaRef.current
        || nextMeta?.usedBytes !== metaRef.current?.usedBytes
        || nextMeta?.quotaBytes !== metaRef.current?.quotaBytes
        || nextMeta?.canUpload !== metaRef.current?.canUpload
      ) {
        setMeta(nextMeta);
      }

      if (!silent || listChanged) {
        if (silent && hasLoadedOnceRef.current && listChanged) {
          const prevIds = new Set(prevFiles.map((f) => Number(f.id)));
          const addedCount = nextFiles.filter((f) => !prevIds.has(Number(f.id))).length;
          if (addedCount > 0) {
            setSyncNotice(addedCount === 1 ? '1 new file synced' : `${addedCount} new files synced`);
          }
        }
        setFiles(nextFiles);
      }
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (!silent) {
        setError(err?.message || 'Could not load Repository');
        setFiles([]);
      }
    } finally {
      syncInFlightRef.current = false;
      if (seq === requestSeqRef.current) {
        if (manual) setRefreshing(false);
        if (!silent) setLoading(false);
      }
    }
  }, [userId, search, extension, sort]);

  useEffect(() => {
    hasLoadedOnceRef.current = false;
    load();
  }, [load]);

  // Real-time background sync so newly posted documents appear automatically for the team
  useEffect(() => {
    if (userId == null) return undefined;

    const triggerSilentSync = () => {
      if (!uploadBusy) {
        void load({ silent: true });
      }
    };

    const stopInterval = setVisibilityAwareInterval(
      triggerSilentSync,
      REPO_REALTIME_POLL_MS,
      { runOnVisible: true },
    );

    const onFocus = () => triggerSilentSync();
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
    }

    let channel = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel(REPO_SYNC_CHANNEL);
        channel.onmessage = () => triggerSilentSync();
      } catch {
        channel = null;
      }
    }

    return () => {
      stopInterval();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
      }
      if (channel) {
        try {
          channel.close();
        } catch {
          /* ignore */
        }
      }
    };
  }, [userId, uploadBusy, load]);

  useEffect(() => {
    if (!syncNotice) return undefined;
    const timer = setTimeout(() => setSyncNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [syncNotice]);

  const handleRefresh = () => {
    if (loading || refreshing) return;
    setSyncNotice('');
    void load({ manual: true });
  };

  const availableTypes = useMemo(() => {
    const fromMeta = (meta?.allowedExtensions || []).map((ext) => String(ext).toLowerCase());
    if (fromMeta.length) return [...new Set(fromMeta)].sort();
    const fromFiles = files
      .map((f) => String(f.extension || '').toLowerCase())
      .filter(Boolean);
    return [...new Set(fromFiles)].sort();
  }, [meta, files]);

  const handleUpload = async (payload) => {
    setUploadBusy(true);
    setUploadError('');
    try {
      const res = await uploadRepositoryFile({
        userId,
        ...payload,
      });
      const uploadedFile = res?.data?.file || null;
      if (uploadedFile) {
        setFiles((prev) => mergeUploadedRepositoryFile(prev, uploadedFile, { sort, search, extension }));
      }
      if (res?.data?.usedBytes != null) {
        setMeta((prev) => (prev ? { ...prev, usedBytes: res.data.usedBytes } : prev));
      }
      setSheetOpen(false);
      notifyRepositoryChanged();
      await load({ silent: true });
    } catch (err) {
      setUploadError(err?.message || 'Upload failed');
    } finally {
      setUploadBusy(false);
    }
  };

  const handleDelete = async (file) => {
    if (!file?.canDelete) return;
    const ok = window.confirm(`Delete "${file.originalFileName}"? This cannot be undone.`);
    if (!ok) return;
    try {
      const res = await deleteRepositoryFile({ userId, fileId: file.id });
      setFiles((prev) => removeDeletedRepositoryFile(prev, file.id));
      if (res?.data?.usedBytes != null) {
        setMeta((prev) => (prev ? { ...prev, usedBytes: res.data.usedBytes } : prev));
      }
      notifyRepositoryChanged();
      await load({ silent: true });
    } catch (err) {
      setError(err?.message || 'Delete failed');
    }
  };

  const handleDownload = async (file) => {
    if (!file || downloadingId === file.id) return;
    setError('');
    setDownloadNotice(null);
    setDownloadingId(file.id);
    try {
      const res = await downloadRepositoryFile({
        userId,
        fileId: file.id,
        fileName: file.originalFileName,
        mimeType: file.mimeType,
      });
      if (res?.mode === 'downloads') {
        setDownloadNotice({ type: 'success', text: `Saved to ${res.location}` });
      } else if (res?.mode === 'web') {
        setDownloadNotice({ type: 'success', text: `Downloading ${file.originalFileName}…` });
      }
    } catch (err) {
      const msg = err?.message || 'Download failed';
      setError(msg);
      setDownloadNotice({ type: 'error', text: msg });
    } finally {
      setDownloadingId(null);
    }
  };

  if (!isFlagEnabled(REPOSITORY_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Repository is not available right now.
        </p>
      </div>
    );
  }

  if (userId == null) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Sign in to open Repository.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-3 pb-24 pt-3">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Repository</h1>
          {meta ? (
            <p className="mt-1 text-xs text-teal-800">
              Your space: {formatBytes(meta.usedBytes)} / {formatBytes(meta.quotaBytes)}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <TouchFeedbackButton
            onClick={handleRefresh}
            disabled={loading || refreshing}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 shadow-sm transition-colors hover:bg-slate-50 hover:text-teal-700 disabled:opacity-50"
            ariaLabel="Refresh"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </TouchFeedbackButton>
          {canUpload ? (
            <button
              type="button"
              onClick={() => {
                setUploadError('');
                setSheetOpen(true);
              }}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-teal-700 text-white shadow-md"
              aria-label="Upload file"
            >
              <Plus className="h-6 w-6" />
            </button>
          ) : null}
        </div>
      </div>

      {syncNotice ? (
        <p className="mb-3 rounded-xl border border-teal-100 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800">
          {syncNotice}
        </p>
      ) : null}

      <div className="mb-3 space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, description, person"
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-teal-400"
          />
        </div>
        <div className="flex gap-2">
          <select
            value={extension}
            onChange={(e) => setExtension(e.target.value)}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            aria-label="Filter by type"
          >
            <option value="">All types</option>
            {availableTypes.map((ext) => (
              <option key={ext} value={ext}>.{ext}</option>
            ))}
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            aria-label="Sort"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      ) : null}

      {downloadNotice?.type === 'success' ? (
        <p className="mb-3 rounded-xl bg-teal-50 px-3 py-2 text-sm font-medium text-teal-800">
          {downloadNotice.text}
        </p>
      ) : null}

      {loading ? (
        <p className="py-10 text-center text-sm text-slate-500">Loading files…</p>
      ) : files.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
          No files yet.
        </p>
      ) : (
        <div className="space-y-3">
          {files.map((file) => {
            const canPreview = Boolean(previewKindForExtension(file.extension, file.mimeType));
            const subtitle = `${formatShortDate(file.createdAt)} · ${file.ownerName || `User ${file.ownerUserId}`}`;
            const streamUrl = repositoryStreamUrl({ userId, fileId: file.id, inline: true });

            const handleOpenAttachment = (targetFile, meta) => {
              if (meta?.category === 'image') {
                setLightboxImage({
                  file: targetFile,
                  src: meta.resolvedImageUrl || streamUrl,
                });
                return;
              }
              if (canPreview) {
                setPreviewFile(targetFile);
                return;
              }
              handleDownload(targetFile);
            };

            return (
              <FileAttachmentPreview
                key={file.id}
                file={file}
                cacheKey={`repo-${userId}-${file.id}-${file.fileSizeBytes || 0}`}
                streamUrl={streamUrl}
                metaSubtitle={subtitle}
                fetchPreviewBytes={(meta) =>
                  fetchRepositoryPreview({
                    userId,
                    fileId: file.id,
                    kind: meta.category === 'spreadsheet' ? 'sheet' : meta.category,
                    extension: meta.extension,
                  })
                }
                onOpen={handleOpenAttachment}
                onDownload={handleDownload}
                actions={
                  <>
                    {canPreview ? (
                      <button
                        type="button"
                        onClick={() => handleOpenAttachment(file, {
                          category: previewKindForExtension(file.extension, file.mimeType),
                        })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={downloadingId === file.id}
                      onClick={() => handleDownload(file)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60"
                    >
                      {downloadingId === file.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      {downloadingId === file.id ? 'Downloading…' : 'Download'}
                    </button>
                    {file.canDelete ? (
                      <button
                        type="button"
                        onClick={() => handleDelete(file)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </button>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </div>
      )}

      <FullscreenProfilePhotoViewer
        isOpen={Boolean(lightboxImage)}
        src={lightboxImage?.src || ''}
        alt={lightboxImage?.file?.originalFileName || 'Image attachment'}
        title={lightboxImage?.file?.originalFileName || 'Image preview'}
        onClose={() => setLightboxImage(null)}
        imageOverlay={
          lightboxImage?.file ? (
            <button
              type="button"
              disabled={downloadingId === lightboxImage.file.id}
              onClick={() => handleDownload(lightboxImage.file)}
              className="fixed bottom-6 right-5 inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white shadow-lg hover:bg-teal-800 disabled:opacity-60"
            >
              <Download className="h-4 w-4" />
              {downloadingId === lightboxImage.file.id ? 'Downloading…' : 'Download'}
            </button>
          ) : null
        }
      />

      <RepositoryUploadSheet
        open={sheetOpen}
        busy={uploadBusy}
        error={uploadError}
        onClose={() => !uploadBusy && setSheetOpen(false)}
        onSubmit={handleUpload}
      />

      <RepositoryPreviewModal
        file={previewFile}
        userId={userId}
        onClose={() => {
          setPreviewFile(null);
          setDownloadNotice(null);
        }}
        onDownload={handleDownload}
        downloading={Boolean(previewFile && downloadingId === previewFile.id)}
        downloadNotice={previewFile ? downloadNotice : null}
      />
    </div>
  );
}
