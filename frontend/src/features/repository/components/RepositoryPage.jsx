import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crown,
  Plus,
  RefreshCw,
  Trash2,
  Download,
  Eye,
  Loader2,
  ExternalLink,
  Link2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { isFlagEnabled } from '../../../config/featureFlags';
import FileAttachmentPreview from '../../../shared/components/FileAttachmentPreview';
import FullscreenProfilePhotoViewer from '../../../shared/components/FullscreenProfilePhotoViewer';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import { setVisibilityAwareInterval } from '../../../shared/utils/visibilityAwareInterval';
import ReportAccessBanner from '../../reports/components/ReportAccessBanner';
import useReportAccess from '../../reports/hooks/useReportAccess';
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  REPOSITORY_FLAG,
  REPOSITORY_SUGGEST_DEBOUNCE_MS,
  SORT_OPTIONS,
  formatBytes,
  formatShortDate,
  hasRepositoryListChanged,
  isRepositoryLink,
  matchRepositoryNameSuggestions,
  mergeUploadedRepositoryFile,
  previewKindForExtension,
  removeDeletedRepositoryFile,
  repositoryLinkHost,
} from '../domain/repository.rules';
import {
  addRepositoryLink,
  deleteRepositoryFile,
  downloadRepositoryFile,
  fetchRepositoryItem,
  fetchRepositoryList,
  fetchRepositoryMeta,
  fetchRepositoryPreview,
  fetchRepositorySuggestions,
  openRepositoryExternalUrl,
  repositoryStreamUrl,
  uploadRepositoryFile,
} from '../services/repositoryApi';
import RepositorySearchAutocomplete from './RepositorySearchAutocomplete';
import RepositoryUploadSheet from './RepositoryUploadSheet';
import RepositoryPreviewModal from './RepositoryPreviewModal';

const REPO_SYNC_CHANNEL = 'wv-repository-sync';
/** Slower poll under multi-user load; still refreshes on focus / BroadcastChannel. */
const REPO_REALTIME_POLL_MS = 20000;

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

export default function RepositoryPage({ userId, allowedPages = null }) {
  const [files, setFiles] = useState([]);
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [extension, setExtension] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [uploadGateOpen, setUploadGateOpen] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [previewFile, setPreviewFile] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [downloadingId, setDownloadingId] = useState(null);
  const [downloadNotice, setDownloadNotice] = useState(null);
  const [syncNotice, setSyncNotice] = useState('');
  const [focusedFileId, setFocusedFileId] = useState(null);
  /** After autocomplete select: list shows only this file until search is cleared. */
  const [selectedOnlyFile, setSelectedOnlyFile] = useState(null);

  const filesRef = useRef([]);
  filesRef.current = files;
  const metaRef = useRef(null);
  metaRef.current = meta;
  const hasLoadedOnceRef = useRef(false);
  const requestSeqRef = useRef(0);
  const syncInFlightRef = useRef(false);
  const suggestRequestIdRef = useRef(0);
  const suppressSuggestRef = useRef(false);
  const searchInputRef = useRef(null);
  const fileCardRefs = useRef(new Map());

  const canUpload = Boolean(meta?.canUpload);
  const uploadEligible = Boolean(meta?.uploadEligible ?? meta?.canUpload);
  const orgUploader = meta?.orgUploader === true;
  const trialEnabled = isFlagEnabled('ff.report-trial');
  const needsUploadEntitlement = trialEnabled && uploadEligible && !canUpload;
  const reportAccess = useReportAccess(
    needsUploadEntitlement || uploadGateOpen || (canUpload && !orgUploader) ? userId : null,
  );
  // + only for coach/upline with Premium or an active free trial. Hidden for admin/developer.
  const showAddButton = canUpload && !orgUploader && (
    reportAccess.access === 'premium'
    || reportAccess.access === 'trial'
  );
  // Coach/upline without Premium or trial: offer the 14-day free trial (opens the trial sheet).
  const showTryPremium = trialEnabled
    && uploadEligible
    && !canUpload
    && !orgUploader
    && reportAccess.loaded
    && reportAccess.access !== 'premium'
    && reportAccess.access !== 'trial';
  const tryPremiumLabel = reportAccess.access === 'ended' ? 'Go Premium' : 'Try Premium free · 14 days';

  const visibleFiles = selectedOnlyFile ? [selectedOnlyFile] : files;
  const selectionActive = Boolean(selectedOnlyFile);

  // Debounced name/description autocomplete — does not reload the document list.
  useEffect(() => {
    const q = searchInput.trim();
    if (suppressSuggestRef.current) {
      suppressSuggestRef.current = false;
      setSuggestLoading(false);
      return undefined;
    }
    // While a single selected document is pinned, do not keep suggesting.
    if (selectedOnlyFile) {
      setSuggestions([]);
      setSuggestLoading(false);
      setHighlightedIndex(-1);
      setSuggestOpen(false);
      return undefined;
    }
    if (userId == null || !q) {
      setSuggestions([]);
      setSuggestLoading(false);
      setHighlightedIndex(-1);
      return undefined;
    }

    // Instant matches from the already-loaded page (name or description).
    const localRows = matchRepositoryNameSuggestions(filesRef.current, q);
    setSuggestions(localRows);
    setHighlightedIndex(localRows.length > 0 ? 0 : -1);
    setSuggestOpen(true);
    setSuggestLoading(true);

    const requestId = ++suggestRequestIdRef.current;
    const timer = setTimeout(async () => {
      try {
        const rows = await fetchRepositorySuggestions(userId, q);
        if (requestId !== suggestRequestIdRef.current) return;
        // Prefer server rows; keep local matches if the API returned nothing
        // but we already see name/description hits on the current page.
        const next = rows.length > 0 ? rows : localRows;
        setSuggestions(next);
        setHighlightedIndex(next.length > 0 ? 0 : -1);
        setSuggestOpen(true);
      } catch {
        if (requestId !== suggestRequestIdRef.current) return;
        setSuggestions(localRows);
        setHighlightedIndex(localRows.length > 0 ? 0 : -1);
      } finally {
        if (requestId === suggestRequestIdRef.current) {
          setSuggestLoading(false);
        }
      }
    }, REPOSITORY_SUGGEST_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [userId, searchInput, selectedOnlyFile]);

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
      const listPromise = fetchRepositoryList(userId, {
        extension,
        sort,
        page,
        pageSize,
      });
      // Skip meta on silent polls to cut DB/API load for concurrent viewers.
      const metaPromise = silent && metaRef.current
        ? Promise.resolve(null)
        : fetchRepositoryMeta(userId);
      const [metaRes, listRes] = await Promise.all([metaPromise, listPromise]);
      if (seq !== requestSeqRef.current) return;

      const nextMeta = metaRes?.data || null;
      const nextFiles = listRes?.data?.files || [];
      const nextPagination = listRes?.data?.pagination || null;
      const prevFiles = filesRef.current;
      const listChanged = hasRepositoryListChanged(prevFiles, nextFiles);

      if (nextMeta) {
        if (
          !metaRef.current
          || nextMeta?.usedBytes !== metaRef.current?.usedBytes
          || nextMeta?.quotaBytes !== metaRef.current?.quotaBytes
          || nextMeta?.canUpload !== metaRef.current?.canUpload
          || nextMeta?.uploadEligible !== metaRef.current?.uploadEligible
          || nextMeta?.orgUploader !== metaRef.current?.orgUploader
        ) {
          setMeta(nextMeta);
        }
      } else if (listRes?.data?.usedBytes != null) {
        setMeta((prev) => (prev
          ? {
            ...prev,
            usedBytes: listRes.data.usedBytes,
            quotaBytes: listRes.data.quotaBytes ?? prev.quotaBytes,
            canUpload: listRes.data.canUpload ?? prev.canUpload,
            uploadEligible: listRes.data.uploadEligible ?? prev.uploadEligible,
          }
          : prev));
      }

      if (nextPagination) {
        setPagination(nextPagination);
        if (nextPagination.page && nextPagination.page !== page) {
          setPage(nextPagination.page);
        }
      }

      if (!silent || listChanged) {
        if (silent && hasLoadedOnceRef.current && listChanged && page === 1) {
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
        setError(err?.message || 'Could not load Library');
        setFiles([]);
      }
    } finally {
      syncInFlightRef.current = false;
      if (seq === requestSeqRef.current) {
        if (manual) setRefreshing(false);
        if (!silent) setLoading(false);
      }
    }
  }, [userId, extension, sort, page, pageSize]);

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

  const openUploadSheet = useCallback(() => {
    setUploadError('');
    setUploadGateOpen(false);
    setSheetOpen(true);
  }, []);

  useEffect(() => {
    if (!uploadGateOpen) return undefined;
    if (canUpload) {
      openUploadSheet();
      return undefined;
    }
    if (!reportAccess.loaded) return undefined;
    if (reportAccess.access !== 'trial' && reportAccess.access !== 'premium') return undefined;
    let cancelled = false;
    (async () => {
      await load({ silent: true });
      if (!cancelled) openUploadSheet();
    })();
    return () => { cancelled = true; };
  }, [
    uploadGateOpen,
    canUpload,
    reportAccess.loaded,
    reportAccess.access,
    openUploadSheet,
    load,
  ]);

  const handleRefresh = () => {
    if (loading || refreshing) return;
    setSyncNotice('');
    void load({ manual: true });
  };

  const handleAddPress = () => {
    if (canUpload) {
      openUploadSheet();
      return;
    }
    if (uploadEligible) {
      setUploadGateOpen(true);
    }
  };

  const handleStartUploadTrial = async () => {
    const access = await reportAccess.startTrial();
    if (access?.access === 'trial' || access?.access === 'premium') {
      await load({ silent: true });
      openUploadSheet();
    }
  };

  const handleUploadPremiumCheck = async () => {
    const next = await reportAccess.refresh();
    const premium = next?.access === 'premium';
    if (premium || next?.access === 'trial') {
      await load({ silent: true });
      openUploadSheet();
    }
    return premium;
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
      const isLink = payload?.kind === 'link';
      const res = isLink
        ? await addRepositoryLink({
          userId,
          url: payload.url,
          title: payload.title,
          description: payload.description,
          presetId: payload.presetId,
          accessMode: payload.accessMode,
          accessPositionCode: payload.accessPositionCode,
          accessPositionCodes: payload.accessPositionCodes,
        })
        : await uploadRepositoryFile({
          userId,
          file: payload.file,
          description: payload.description,
          presetId: payload.presetId,
          accessMode: payload.accessMode,
          accessPositionCode: payload.accessPositionCode,
          accessPositionCodes: payload.accessPositionCodes,
        });
      const uploadedFile = res?.data?.file || null;
      if (uploadedFile && page === 1 && sort === 'newest') {
        setFiles((prev) => mergeUploadedRepositoryFile(prev, uploadedFile, {
          sort,
          search: '',
          extension,
        }).slice(0, pageSize));
      }
      if (res?.data?.usedBytes != null) {
        setMeta((prev) => (prev ? { ...prev, usedBytes: res.data.usedBytes } : prev));
      }
      setSheetOpen(false);
      notifyRepositoryChanged();
      if (page !== 1) {
        setPage(1);
      } else {
        await load({ silent: true });
      }
    } catch (err) {
      setUploadError(err?.message || (payload?.kind === 'link' ? 'Could not save link' : 'Upload failed'));
    } finally {
      setUploadBusy(false);
    }
  };

  const handleOpenLink = async (file) => {
    if (!file?.externalUrl) {
      setError('Link is missing');
      return;
    }
    setError('');
    try {
      await openRepositoryExternalUrl(file.externalUrl);
    } catch (err) {
      setError(err?.message || 'Could not open link');
    }
  };

  const clearSuggestUi = useCallback(() => {
    setSuggestOpen(false);
    setHighlightedIndex(-1);
    setSuggestions([]);
  }, []);

  const clearDocumentSelection = useCallback(() => {
    setSelectedOnlyFile(null);
    setFocusedFileId(null);
    setSearchInput('');
    setSuggestOpen(false);
    setHighlightedIndex(-1);
    setSuggestions([]);
  }, []);

  const handleDelete = async (file) => {
    if (!file?.canDelete) return;
    const ok = window.confirm(`Delete "${file.originalFileName}"? This cannot be undone.`);
    if (!ok) return;
    try {
      const res = await deleteRepositoryFile({ userId, fileId: file.id });
      const remaining = removeDeletedRepositoryFile(files, file.id);
      setFiles(remaining);
      if (selectedOnlyFile && Number(selectedOnlyFile.id) === Number(file.id)) {
        clearDocumentSelection();
      }
      if (res?.data?.usedBytes != null) {
        setMeta((prev) => (prev ? { ...prev, usedBytes: res.data.usedBytes } : prev));
      }
      notifyRepositoryChanged();
      if (remaining.length === 0 && page > 1) {
        setPage((prev) => Math.max(1, prev - 1));
      } else {
        await load({ silent: true });
      }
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

  const blurSearchInput = useCallback(() => {
    try {
      searchInputRef.current?.blur();
      if (typeof document !== 'undefined' && document.activeElement?.blur) {
        document.activeElement.blur();
      }
    } catch {
      /* ignore */
    }
  }, []);

  const scrollFileIntoView = useCallback((fileId) => {
    const id = Number(fileId);
    if (!Number.isFinite(id)) return;
    const node = fileCardRefs.current.get(id);
    if (!node?.scrollIntoView) return;
    window.setTimeout(() => {
      try {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } catch {
        node.scrollIntoView();
      }
    }, 50);
  }, []);

  const openSelectedFile = async (file) => {
    if (!file) return;
    blurSearchInput();
    setFocusedFileId(Number(file.id) || null);
    scrollFileIntoView(file.id);
    if (isRepositoryLink(file)) {
      await handleOpenLink(file);
      return;
    }
    const kind = previewKindForExtension(file.extension, file.mimeType);
    const streamUrl = repositoryStreamUrl({ userId, fileId: file.id, inline: true });
    if (kind === 'image') {
      setLightboxImage({ file, src: streamUrl });
      return;
    }
    if (kind) {
      setPreviewFile(file);
      return;
    }
    await handleDownload(file);
  };

  const handleSelectSuggestion = async (suggestion) => {
    if (!suggestion?.id || userId == null) return;
    suggestRequestIdRef.current += 1;
    suppressSuggestRef.current = true;
    clearSuggestUi();
    blurSearchInput();
    setSuggestLoading(true);
    setError('');
    try {
      const fromList = filesRef.current.find((f) => Number(f.id) === Number(suggestion.id));
      const file = fromList || await fetchRepositoryItem(userId, suggestion.id);
      if (!file) {
        setSearchInput(suggestion.originalFileName || '');
        setError('Document not found');
        return;
      }
      // Pin only this document in the list; open preview.
      setSelectedOnlyFile(file);
      setSearchInput(file.originalFileName || suggestion.originalFileName || '');
      await openSelectedFile(file);
    } catch (err) {
      setSearchInput(suggestion.originalFileName || '');
      setError(err?.message || 'Could not open document');
    } finally {
      setSuggestLoading(false);
    }
  };

  const handleSearchKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (selectionActive) {
        clearDocumentSelection();
        return;
      }
      clearSuggestUi();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (suggestOpen && suggestions.length > 0) {
        const selected = suggestions[highlightedIndex] || suggestions[0];
        if (selected) void handleSelectSuggestion(selected);
        return;
      }
      // Keyboard "search" with dropdown closed: open exact / best name or description match from loaded files.
      const q = searchInput.trim().toLowerCase();
      if (!q) return;
      const exact = filesRef.current.find(
        (f) => String(f.originalFileName || '').trim().toLowerCase() === q,
      );
      const partial = exact || filesRef.current.find((f) => {
        const name = String(f.originalFileName || '').toLowerCase();
        const description = String(f.description || '').toLowerCase();
        return name.includes(q) || description.includes(q);
      });
      if (partial) {
        setSelectedOnlyFile(partial);
        setSearchInput(partial.originalFileName || '');
        clearSuggestUi();
        void openSelectedFile(partial);
      }
      return;
    }

    if (!suggestOpen || suggestions.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    }
  };

  if (!isFlagEnabled(REPOSITORY_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Library is not available right now.
        </p>
      </div>
    );
  }

  if (userId == null) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Sign in to open Library.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-3 pb-24 pt-3">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Library</h1>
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
          {showAddButton ? (
            <button
              type="button"
              onClick={handleAddPress}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-teal-700 text-white shadow-md"
              aria-label="Add file or link"
            >
              <Plus className="h-6 w-6" />
            </button>
          ) : null}
          {showTryPremium ? (
            <button
              type="button"
              onClick={handleAddPress}
              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-teal-700 px-4 text-xs font-bold text-white shadow-md"
              aria-label={tryPremiumLabel}
            >
              <Crown className="h-4 w-4" aria-hidden />
              {tryPremiumLabel}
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
        <RepositorySearchAutocomplete
          inputRef={searchInputRef}
          value={searchInput}
          onChange={(next) => {
            setSearchInput(next);
            setFocusedFileId(null);
            // Typing again leaves single-document mode and restores full list.
            if (selectedOnlyFile) {
              setSelectedOnlyFile(null);
            }
            setSuggestOpen(true);
          }}
          suggestions={suggestions}
          loading={suggestLoading}
          isOpen={suggestOpen && !selectionActive}
          onOpenChange={setSuggestOpen}
          highlightedIndex={highlightedIndex}
          onHighlightChange={setHighlightedIndex}
          onSelectSuggestion={handleSelectSuggestion}
          onKeyDown={handleSearchKeyDown}
        />
        {selectionActive ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-100 bg-teal-50 px-3 py-2">
            <p className="min-w-0 truncate text-xs font-medium text-teal-900">
              Showing selected document only
            </p>
            <button
              type="button"
              onClick={clearDocumentSelection}
              className="shrink-0 rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-teal-800 shadow-sm ring-1 ring-teal-200"
            >
              Show all
            </button>
          </div>
        ) : null}
        <div className="flex gap-2">
          <select
            value={extension}
            onChange={(e) => {
              setExtension(e.target.value);
              setPage(1);
            }}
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
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
            aria-label="Sort"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>{opt.label}</option>
            ))}
          </select>
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value) || DEFAULT_PAGE_SIZE);
              setPage(1);
            }}
            className="w-[5.5rem] rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm"
            aria-label="Rows per page"
            title="Rows per page"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>{size}</option>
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

      {loading && !selectionActive ? (
        <p className="py-10 text-center text-sm text-slate-500">Loading files…</p>
      ) : visibleFiles.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
          No files or links yet.
        </p>
      ) : (
        <div className="space-y-3">
          {visibleFiles.map((file) => {
            const subtitle = `${formatShortDate(file.createdAt)} · ${file.ownerName || `User ${file.ownerUserId}`}`;
            const isFocused = Number(focusedFileId) === Number(file.id);
            const focusClass = isFocused
              ? 'ring-2 ring-teal-500 border-teal-400'
              : 'border-slate-200';
            const setCardRef = (node) => {
              const id = Number(file.id);
              if (!Number.isFinite(id)) return;
              if (node) fileCardRefs.current.set(id, node);
              else fileCardRefs.current.delete(id);
            };

            if (isRepositoryLink(file)) {
              const host = repositoryLinkHost(file.externalUrl);
              return (
                <article
                  key={file.id}
                  ref={setCardRef}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleOpenLink(file)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleOpenLink(file);
                    }
                  }}
                  className={`cursor-pointer overflow-hidden rounded-2xl border bg-white shadow-sm transition-colors hover:border-teal-200 hover:bg-teal-50/30 active:bg-teal-50/50 ${focusClass}`}
                  aria-label={`Open link ${file.originalFileName || host || ''}`.trim()}
                >
                  <div className="flex items-start gap-3 px-4 pt-4">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                      <Link2 className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-sm font-semibold text-slate-900">
                        {file.originalFileName || host || 'Link'}
                      </h3>
                      <p className="mt-0.5 truncate text-xs text-teal-700">
                        {host || file.externalUrl || 'External link'}
                      </p>
                      {file.description ? (
                        <p className="mt-1 line-clamp-2 text-xs text-slate-600">{file.description}</p>
                      ) : null}
                      <p className="mt-1 text-[11px] text-slate-500">{subtitle}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 px-4 py-3">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleOpenLink(file);
                      }}
                      title="Open link"
                      aria-label="Open link"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 text-teal-800 shadow-sm hover:bg-teal-100"
                    >
                      <ExternalLink className="h-5 w-5" strokeWidth={2.25} />
                    </button>
                    {file.canDelete ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleDelete(file);
                        }}
                        title="Delete"
                        aria-label="Delete"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-700 shadow-sm hover:bg-red-100"
                      >
                        <Trash2 className="h-5 w-5" strokeWidth={2.25} />
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            }

            const canPreview = Boolean(previewKindForExtension(file.extension, file.mimeType));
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
              <div
                key={file.id}
                ref={setCardRef}
                className={`rounded-2xl ${isFocused ? 'ring-2 ring-teal-500' : ''}`}
              >
                <FileAttachmentPreview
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
                          title="View"
                          aria-label="View"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50"
                        >
                          <Eye className="h-5 w-5" strokeWidth={2.25} />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={downloadingId === file.id}
                        onClick={() => handleDownload(file)}
                        title={downloadingId === file.id ? 'Downloading…' : 'Download'}
                        aria-label={downloadingId === file.id ? 'Downloading' : 'Download'}
                        className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 text-teal-800 shadow-sm hover:bg-teal-100 disabled:opacity-60"
                      >
                        {downloadingId === file.id ? (
                          <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2.25} />
                        ) : (
                          <Download className="h-5 w-5" strokeWidth={2.25} />
                        )}
                      </button>
                      {file.canDelete ? (
                        <button
                          type="button"
                          onClick={() => handleDelete(file)}
                          title="Delete"
                          aria-label="Delete"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-700 shadow-sm hover:bg-red-100"
                        >
                          <Trash2 className="h-5 w-5" strokeWidth={2.25} />
                        </button>
                      ) : null}
                    </>
                  }
                />
              </div>
            );
          })}
        </div>
      )}

      {!loading && !selectionActive && pagination.total > 0 ? (
        <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5">
          <p className="text-xs text-slate-600">
            {(() => {
              const total = pagination.total || 0;
              const size = pagination.pageSize || pageSize;
              const current = pagination.page || page;
              const from = total === 0 ? 0 : (current - 1) * size + 1;
              const to = Math.min(current * size, total);
              return `${from}–${to} of ${total}`;
            })()}
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!pagination.hasPreviousPage || loading || refreshing}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              aria-label="Previous page"
              title="Previous"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[4.5rem] text-center text-xs font-medium text-slate-700">
              {pagination.page || page}/{pagination.totalPages || 1}
            </span>
            <button
              type="button"
              disabled={!pagination.hasNextPage || loading || refreshing}
              onClick={() => setPage((prev) => prev + 1)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              aria-label="Next page"
              title="Next"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : null}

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

      {uploadGateOpen && !canUpload ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-6">
          <div className="w-full max-w-sm">
            {reportAccess.loaded ? (
              <ReportAccessBanner
                centered
                featureName="Library"
                access={reportAccess.access}
                daysLeft={reportAccess.daysLeft}
                error={reportAccess.error}
                starting={reportAccess.starting}
                onStartTrial={handleStartUploadTrial}
                onRetry={reportAccess.refresh}
                userId={userId}
                allowedPages={allowedPages}
                onPremiumCheck={handleUploadPremiumCheck}
                onLeave={() => setUploadGateOpen(false)}
              />
            ) : (
              <p className="rounded-2xl bg-white px-4 py-6 text-center text-sm text-slate-600 shadow-xl">
                Loading…
              </p>
            )}
          </div>
        </div>
      ) : null}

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
