import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  FileSpreadsheet,
  FileImage,
  Film,
  File,
  Plus,
  Search,
  Trash2,
  Download,
  Eye,
  Loader2,
} from 'lucide-react';
import { isFlagEnabled } from '../../../config/featureFlags';
import {
  REPOSITORY_FLAG,
  SORT_OPTIONS,
  formatBytes,
  formatShortDate,
  previewKindForExtension,
} from '../domain/repository.rules';
import {
  deleteRepositoryFile,
  downloadRepositoryFile,
  fetchRepositoryList,
  fetchRepositoryMeta,
  uploadRepositoryFile,
} from '../services/repositoryApi';
import RepositoryUploadSheet from './RepositoryUploadSheet';
import RepositoryPreviewModal from './RepositoryPreviewModal';

function iconForExtension(ext) {
  const e = String(ext || '').toLowerCase();
  if (['pdf', 'doc', 'docx', 'txt', 'ppt', 'pptx'].includes(e)) return FileText;
  if (['xls', 'xlsx', 'csv'].includes(e)) return FileSpreadsheet;
  if (['jpg', 'jpeg', 'png', 'webp'].includes(e)) return FileImage;
  if (['mp4', 'mov', 'webm', 'm4v'].includes(e)) return Film;
  return File;
}

export default function RepositoryPage({ userId }) {
  const [files, setFiles] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [extension, setExtension] = useState('');
  const [sort, setSort] = useState('newest');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [previewFile, setPreviewFile] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadNotice, setDownloadNotice] = useState(null);

  const canUpload = Boolean(meta?.canUpload);

  const load = useCallback(async () => {
    if (userId == null) return;
    setLoading(true);
    setError('');
    try {
      const [metaRes, listRes] = await Promise.all([
        fetchRepositoryMeta(userId),
        fetchRepositoryList(userId, { search, extension, sort }),
      ]);
      setMeta(metaRes?.data || null);
      setFiles(listRes?.data?.files || []);
    } catch (err) {
      setError(err?.message || 'Could not load Repository');
      setFiles([]);
    } finally {
      setLoading(false);
    }
  }, [userId, search, extension, sort]);

  useEffect(() => {
    load();
  }, [load]);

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
      await uploadRepositoryFile({
        userId,
        ...payload,
      });
      setSheetOpen(false);
      await load();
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
      await deleteRepositoryFile({ userId, fileId: file.id });
      await load();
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
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {files.map((file) => {
            const Icon = iconForExtension(file.extension);
            const canPreview = Boolean(previewKindForExtension(file.extension));
            return (
              <li key={file.id} className="px-3 py-3">
                <div
                  className={`flex items-start gap-3 ${canPreview ? 'cursor-pointer' : ''}`}
                  onClick={canPreview ? () => setPreviewFile(file) : undefined}
                >
                  <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {file.originalFileName}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                      {file.description || 'No description'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {formatShortDate(file.createdAt)}
                      {' · '}
                      {file.ownerName || `User ${file.ownerUserId}`}
                      {' · '}
                      {formatBytes(file.fileSizeBytes)}
                      {' · '}
                      .{file.extension}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap gap-2 pl-[3.25rem]">
                  {canPreview ? (
                    <button
                      type="button"
                      onClick={() => setPreviewFile(file)}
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
                </div>
              </li>
            );
          })}
        </ul>
      )}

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
