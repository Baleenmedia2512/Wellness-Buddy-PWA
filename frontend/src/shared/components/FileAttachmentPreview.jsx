import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileSpreadsheet,
  FileText,
  Film,
  Package,
  Pause,
  Play,
  Presentation,
  AlertCircle,
} from 'lucide-react';
import {
  ATTACHMENT_CATEGORIES,
  formatMediaDuration,
  getAttachmentBadgeTheme,
  normalizeAttachmentMeta,
  shouldAutoFetchPreviewBytes,
} from '../utils/fileAttachmentMeta';
import {
  extractOoxmlPreview,
  extractPdfFirstPageThumbnail,
  extractSpreadsheetMiniPreview,
  getCachedAttachmentPreview,
  loadCachedAttachmentPreview,
} from '../utils/filePreviewCache';

export function FileCategoryIcon({ category, className = 'h-5 w-5' }) {
  switch (category) {
    case ATTACHMENT_CATEGORIES.IMAGE:
      return <FileImage className={className} />;
    case ATTACHMENT_CATEGORIES.VIDEO:
      return <Film className={className} />;
    case ATTACHMENT_CATEGORIES.AUDIO:
      return <FileAudio className={className} />;
    case ATTACHMENT_CATEGORIES.SPREADSHEET:
      return <FileSpreadsheet className={className} />;
    case ATTACHMENT_CATEGORIES.PRESENTATION:
      return <Presentation className={className} />;
    case ATTACHMENT_CATEGORIES.ARCHIVE:
      return <FileArchive className={className} />;
    case ATTACHMENT_CATEGORIES.APK:
      return <Package className={className} />;
    case ATTACHMENT_CATEGORIES.PDF:
    case ATTACHMENT_CATEGORIES.DOCUMENT:
    case ATTACHMENT_CATEGORIES.TEXT:
      return <FileText className={className} />;
    default:
      return <File className={className} />;
  }
}

export function ImageFilePreview({
  src,
  alt,
  loading,
  error,
  onClick,
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  if (loading) {
    return (
      <div className="h-44 w-full animate-pulse bg-slate-100 sm:h-48" />
    );
  }

  if (error || imgFailed || !src) {
    return (
      <div className="flex h-36 w-full flex-col items-center justify-center gap-1.5 bg-slate-100 px-4 text-center text-slate-500">
        <AlertCircle className="h-6 w-6 text-slate-400" />
        <span className="text-xs font-medium">Image preview unavailable</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative block h-44 w-full overflow-hidden bg-slate-100 text-left focus:outline-none sm:h-48"
      aria-label={`View image ${alt}`}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
      />
      <span className="absolute bottom-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
        Tap to view
      </span>
    </button>
  );
}

export function PdfFilePreview({
  meta,
  thumbnailUrl,
  pageCount,
  loading,
  error,
  onClick,
}) {
  const effectivePages = pageCount || meta.pageCount;

  if (loading) {
    return (
      <div className="flex h-40 w-full animate-pulse flex-col items-center justify-center gap-2 bg-rose-50/50">
        <FileText className="h-7 w-7 text-rose-300" />
        <span className="text-[11px] font-medium text-rose-500">Preparing PDF preview…</span>
      </div>
    );
  }

  if (thumbnailUrl && !error) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative block h-44 w-full overflow-hidden border-b border-slate-100 bg-white text-left focus:outline-none sm:h-48"
        aria-label={`Preview PDF ${meta.fileName}`}
      >
        <img
          src={thumbnailUrl}
          alt={`${meta.fileName} page 1`}
          className="h-full w-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.01]"
        />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-slate-900/50 to-transparent" />
        <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between gap-2">
          <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-bold tracking-wide text-white shadow-sm">
            PDF{effectivePages ? ` · ${effectivePages} ${effectivePages === 1 ? 'page' : 'pages'}` : ''}
          </span>
          <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white">
            Tap to open
          </span>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-28 w-full items-center gap-3 border-b border-rose-100 bg-rose-50/70 px-4 text-left transition-colors hover:bg-rose-50 focus:outline-none"
      aria-label={`Open PDF ${meta.fileName}`}
    >
      <div className="flex h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-xs font-bold text-white shadow-sm">
        PDF
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-rose-900">
          {error ? 'Preview unavailable' : 'PDF Document'}
        </p>
        <p className="mt-0.5 text-[11px] text-rose-700/80">
          {effectivePages
            ? `${effectivePages} ${effectivePages === 1 ? 'page' : 'pages'} · Tap to view`
            : 'Tap to open PDF viewer'}
        </p>
      </div>
    </button>
  );
}

export function VideoFilePreview({
  streamUrl,
  meta,
  onDurationDetected,
  onClick,
}) {
  const [durationSec, setDurationSec] = useState(meta.durationSeconds || null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [posterReady, setPosterReady] = useState(false);

  useEffect(() => {
    setVideoFailed(false);
    setPosterReady(false);
    setDurationSec(meta.durationSeconds || null);
  }, [streamUrl, meta.durationSeconds]);

  const formattedDuration = formatMediaDuration(durationSec) || meta.durationLabel;

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative block h-44 w-full overflow-hidden bg-slate-900 text-left focus:outline-none sm:h-48"
      aria-label={`Play video ${meta.fileName}`}
    >
      {streamUrl && !videoFailed ? (
        <video
          src={`${streamUrl}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget?.duration;
            if (Number.isFinite(dur) && dur > 0) {
              setDurationSec(dur);
              onDurationDetected?.(dur);
            }
          }}
          onLoadedData={() => setPosterReady(true)}
          onError={() => setVideoFailed(true)}
          className={`h-full w-full object-cover object-top transition-opacity duration-200 ${posterReady ? 'opacity-90' : 'opacity-40'}`}
        />
      ) : null}

      <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/25">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-lg transition-transform group-hover:scale-105">
          <Play className="ml-0.5 h-5 w-5 fill-current" />
        </span>
        {videoFailed ? (
          <span className="mt-2 text-[11px] font-medium text-white/80">
            Tap to play or download
          </span>
        ) : null}
      </div>

      <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between">
        <span className="rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
          {meta.extensionLabel || 'VIDEO'}
        </span>
        {formattedDuration ? (
          <span className="rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white">
            {formattedDuration}
          </span>
        ) : null}
      </div>
    </button>
  );
}

export function AudioFilePreview({
  streamUrl,
  meta,
  onDurationDetected,
}) {
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [durationSec, setDurationSec] = useState(meta.durationSeconds || null);
  const [currentSec, setCurrentSec] = useState(0);
  const [audioError, setAudioError] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setCurrentSec(0);
    setAudioError(false);
    setDurationSec(meta.durationSeconds || null);
  }, [streamUrl, meta.durationSeconds]);

  const togglePlay = async (e) => {
    e.stopPropagation();
    const el = audioRef.current;
    if (!el || audioError || !streamUrl) return;
    if (playing) {
      el.pause();
      setPlaying(false);
      return;
    }
    try {
      await el.play();
      setPlaying(true);
    } catch {
      setAudioError(true);
    }
  };

  const progress = durationSec && durationSec > 0
    ? Math.min(100, Math.round((currentSec / durationSec) * 100))
    : 0;
  const totalLabel = formatMediaDuration(durationSec) || meta.durationLabel || '--:--';
  const currentLabel = formatMediaDuration(currentSec) || '0:00';

  return (
    <div
      className="flex items-center gap-3 border-b border-violet-100 bg-violet-50/70 px-3.5 py-3"
      onClick={(e) => e.stopPropagation()}
    >
      {streamUrl ? (
        <audio
          ref={audioRef}
          src={streamUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget?.duration;
            if (Number.isFinite(dur) && dur > 0) {
              setDurationSec(dur);
              onDurationDetected?.(dur);
            }
          }}
          onTimeUpdate={(e) => setCurrentSec(e.currentTarget?.currentTime || 0)}
          onEnded={() => {
            setPlaying(false);
            setCurrentSec(0);
          }}
          onError={() => {
            setPlaying(false);
            setAudioError(true);
          }}
        />
      ) : null}

      <button
        type="button"
        disabled={!streamUrl || audioError}
        onClick={togglePlay}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-violet-600 text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
        aria-label={playing ? `Pause ${meta.fileName}` : `Play ${meta.fileName}`}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4 fill-current" />}
      </button>

      <div className="min-w-0 flex-1">
        <div className="h-2 w-full overflow-hidden rounded-full bg-violet-200/80">
          <div
            className="h-full rounded-full bg-violet-600 transition-all duration-150"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] font-medium text-violet-800">
          <span>{audioError ? 'Audio stream unavailable' : (playing ? currentLabel : 'Tap play to listen')}</span>
          <span>{totalLabel}</span>
        </div>
      </div>
    </div>
  );
}

export function DocumentFilePreview({
  meta,
  thumbnailUrl,
  snippetLines,
  pageCount,
  loading,
  onClick,
}) {
  const effectivePages = pageCount || meta.pageCount;

  if (loading) {
    return (
      <div className="h-28 w-full animate-pulse border-b border-blue-100 bg-blue-50/40 px-4 py-3" />
    );
  }

  if (thumbnailUrl) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative block h-40 w-full overflow-hidden border-b border-slate-100 bg-white text-left focus:outline-none"
        aria-label={`Open document ${meta.fileName}`}
      >
        <img
          src={thumbnailUrl}
          alt={meta.fileName}
          className="h-full w-full object-cover object-top"
        />
        <span className="absolute bottom-2 left-2.5 rounded-md bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
          {meta.extensionLabel}{effectivePages ? ` · ${effectivePages}p` : ''}
        </span>
      </button>
    );
  }

  if (Array.isArray(snippetLines) && snippetLines.length > 0) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="block w-full border-b border-slate-100 bg-slate-50/80 p-3 text-left transition-colors hover:bg-slate-100/70 focus:outline-none"
        aria-label={`Preview document ${meta.fileName}`}
      >
        <div className="rounded-lg border border-slate-200 bg-white p-2.5 shadow-xs">
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-slate-100 pb-1">
            <span className="text-[10px] font-bold uppercase tracking-wide text-blue-700">
              {meta.extensionLabel} Preview
            </span>
            {effectivePages ? (
              <span className="text-[10px] text-slate-500">
                {effectivePages} {effectivePages === 1 ? 'page' : 'pages'}
              </span>
            ) : null}
          </div>
          <div className="space-y-1 text-[11px] leading-snug text-slate-700">
            {snippetLines.slice(0, 4).map((line, i) => (
              <p key={i} className="truncate">{line}</p>
            ))}
          </div>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-24 w-full items-center gap-3 border-b border-blue-100 bg-blue-50/60 px-4 text-left hover:bg-blue-50 focus:outline-none"
      aria-label={`Open document ${meta.fileName}`}
    >
      <div className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-[10px] font-bold text-white">
        {meta.extensionLabel}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-blue-950">Document</p>
        <p className="mt-0.5 text-[11px] text-blue-700/80">
          {effectivePages ? `${effectivePages} pages · ` : ''}Tap to open or download
        </p>
      </div>
    </button>
  );
}

export function SpreadsheetFilePreview({
  meta,
  sheetPreview,
  loading,
  onClick,
}) {
  if (loading) {
    return (
      <div className="h-28 w-full animate-pulse border-b border-emerald-100 bg-emerald-50/40" />
    );
  }

  const rows = sheetPreview?.rows || [];
  if (rows.length > 0) {
    const colCount = Math.min(4, Math.max(1, ...rows.map((r) => r.length)));
    return (
      <button
        type="button"
        onClick={onClick}
        className="block w-full border-b border-emerald-100 bg-emerald-50/40 p-2.5 text-left hover:bg-emerald-50/70 focus:outline-none"
        aria-label={`Preview spreadsheet ${meta.fileName}`}
      >
        <div className="overflow-hidden rounded-lg border border-emerald-200/80 bg-white">
          <table className="w-full table-fixed border-collapse text-[10px] text-slate-700">
            <tbody>
              {rows.slice(0, 4).map((cells, rIdx) => (
                <tr key={rIdx} className={rIdx === 0 ? 'bg-emerald-50 font-semibold text-emerald-950' : 'border-t border-slate-100'}>
                  {Array.from({ length: colCount }, (_, cIdx) => (
                    <td key={cIdx} className="truncate border-r border-slate-100 px-2 py-1 last:border-r-0">
                      {cells[cIdx] || ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[10px] font-medium text-emerald-800">
          <span>{sheetPreview.sheetName || meta.extensionLabel}</span>
          <span>
            {sheetPreview.sheetCount > 1 ? `${sheetPreview.sheetCount} sheets · ` : ''}Tap to inspect
          </span>
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-24 w-full items-center gap-3 border-b border-emerald-100 bg-emerald-50/60 px-4 text-left hover:bg-emerald-50 focus:outline-none"
      aria-label={`Open spreadsheet ${meta.fileName}`}
    >
      <div className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-[10px] font-bold text-white">
        {meta.extensionLabel}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-emerald-950">Spreadsheet</p>
        <p className="mt-0.5 text-[11px] text-emerald-700/80">Tap to view or download</p>
      </div>
    </button>
  );
}

export function PresentationFilePreview({
  meta,
  thumbnailUrl,
  snippetLines,
  slideCount,
  loading,
  onClick,
}) {
  const effectiveSlides = slideCount || meta.slideCount;

  if (loading) {
    return (
      <div className="h-32 w-full animate-pulse border-b border-amber-100 bg-amber-50/40" />
    );
  }

  if (thumbnailUrl) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group relative block h-40 w-full overflow-hidden border-b border-amber-100 bg-white text-left focus:outline-none"
        aria-label={`Open presentation ${meta.fileName}`}
      >
        <img
          src={thumbnailUrl}
          alt={`${meta.fileName} slide 1`}
          className="h-full w-full object-cover object-top"
        />
        <span className="absolute bottom-2 left-2.5 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white">
          {meta.extensionLabel}{effectiveSlides ? ` · ${effectiveSlides} slides` : ''}
        </span>
      </button>
    );
  }

  if (Array.isArray(snippetLines) && snippetLines.length > 0) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="block w-full border-b border-amber-100 bg-amber-50/60 p-3 text-left hover:bg-amber-50 focus:outline-none"
        aria-label={`Open presentation ${meta.fileName}`}
      >
        <div className="rounded-xl border border-amber-200 bg-white p-3 shadow-xs">
          <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-amber-700">
            <span>SLIDE 1</span>
            {effectiveSlides ? <span>{effectiveSlides} slides</span> : null}
          </div>
          <p className="truncate text-xs font-bold text-slate-900">{snippetLines[0]}</p>
          {snippetLines.slice(1, 3).map((line, i) => (
            <p key={i} className="mt-0.5 truncate text-[11px] text-slate-600">{line}</p>
          ))}
        </div>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-24 w-full items-center gap-3 border-b border-amber-100 bg-amber-50/60 px-4 text-left hover:bg-amber-50 focus:outline-none"
      aria-label={`Open presentation ${meta.fileName}`}
    >
      <div className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-600 text-[10px] font-bold text-white">
        {meta.extensionLabel}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-amber-950">Presentation</p>
        <p className="mt-0.5 text-[11px] text-amber-700/80">
          {effectiveSlides ? `${effectiveSlides} slides · ` : ''}Tap to download or open
        </p>
      </div>
    </button>
  );
}

export function GenericFilePreview({
  meta,
  onClick,
}) {
  const theme = getAttachmentBadgeTheme(meta.category);
  const subtitle = meta.isExecutablePackage
    ? 'Android package (.apk) · Download only'
    : meta.category === ATTACHMENT_CATEGORIES.ARCHIVE
      ? 'Compressed archive · Download to extract'
      : 'Tap to download file';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-20 w-full items-center gap-3 border-b px-4 text-left transition-opacity hover:opacity-90 focus:outline-none ${theme.bg} ${theme.border}`}
      aria-label={`Download ${meta.fileName}`}
    >
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white shadow-xs ${theme.accent}`}>
        <FileCategoryIcon category={meta.category} className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className={`text-xs font-semibold ${theme.text}`}>
          {meta.extensionLabel} File
        </p>
        <p className="mt-0.5 truncate text-[11px] text-slate-600">{subtitle}</p>
      </div>
    </button>
  );
}

/**
 * WhatsApp-style reusable File Attachment Preview Card:
 *  - Section A (top): Lazy visual/media/document preview
 *  - Section B (bottom): File icon, filename, extension, size, pages/slides/duration,
 *    optional secondary metadata + action buttons.
 */
export default function FileAttachmentPreview({
  file,
  cacheKey,
  streamUrl = '',
  fetchPreviewBytes = null,
  onOpen = null,
  onDownload = null,
  metaSubtitle = '',
  actions = null,
  className = '',
}) {
  const meta = useMemo(() => normalizeAttachmentMeta(file), [file]);
  const theme = useMemo(() => getAttachmentBadgeTheme(meta.category), [meta.category]);

  const cardRef = useRef(null);
  const fetchPreviewBytesRef = useRef(fetchPreviewBytes);
  fetchPreviewBytesRef.current = fetchPreviewBytes;
  const resolvedCacheKey = cacheKey || (meta.id != null ? `file-${meta.id}-${meta.fileSizeBytes || 0}` : meta.previewUrl || meta.fileName);

  const [inView, setInView] = useState(typeof IntersectionObserver === 'undefined');
  const [previewData, setPreviewData] = useState(() => getCachedAttachmentPreview(resolvedCacheKey));
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [detectedDuration, setDetectedDuration] = useState(meta.durationSeconds || null);

  useEffect(() => {
    setDetectedDuration(meta.durationSeconds || null);
  }, [meta.durationSeconds, resolvedCacheKey]);

  useEffect(() => {
    const cached = getCachedAttachmentPreview(resolvedCacheKey);
    setPreviewData(cached);
    setLoadError(false);
  }, [resolvedCacheKey]);

  useEffect(() => {
    if (inView || typeof IntersectionObserver === 'undefined') return undefined;
    const node = cardRef.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '220px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView]);

  const hasFetcher = Boolean(fetchPreviewBytes);
  const needsAsyncBytePreview = useMemo(() => {
    if (meta.category === ATTACHMENT_CATEGORIES.IMAGE) {
      return !meta.previewUrl && hasFetcher && shouldAutoFetchPreviewBytes(meta);
    }
    if (
      meta.category === ATTACHMENT_CATEGORIES.PDF
      || meta.category === ATTACHMENT_CATEGORIES.SPREADSHEET
      || meta.category === ATTACHMENT_CATEGORIES.DOCUMENT
      || meta.category === ATTACHMENT_CATEGORIES.PRESENTATION
      || meta.category === ATTACHMENT_CATEGORIES.TEXT
    ) {
      return hasFetcher && shouldAutoFetchPreviewBytes(meta);
    }
    return false;
  }, [meta, hasFetcher]);

  useEffect(() => {
    if (!inView || !needsAsyncBytePreview || previewData || loadError) return undefined;
    let cancelled = false;
    setLoading(true);

    loadCachedAttachmentPreview({
      cacheKey: resolvedCacheKey,
      meta,
      loader: async () => {
        const raw = await fetchPreviewBytesRef.current?.(meta);
        if (!raw) return null;

        if (meta.category === ATTACHMENT_CATEGORIES.IMAGE) {
          if (raw.objectUrl) return { objectUrl: raw.objectUrl };
          if (raw.blob) return { objectUrl: URL.createObjectURL(raw.blob) };
          if (raw.arrayBuffer) {
            const blob = new Blob([raw.arrayBuffer], { type: meta.mimeType || 'image/jpeg' });
            return { objectUrl: URL.createObjectURL(blob) };
          }
          return null;
        }

        if (meta.category === ATTACHMENT_CATEGORIES.PDF && raw.arrayBuffer) {
          return extractPdfFirstPageThumbnail(raw.arrayBuffer);
        }

        if (meta.category === ATTACHMENT_CATEGORIES.SPREADSHEET) {
          return {
            sheetPreview: await extractSpreadsheetMiniPreview({
              arrayBuffer: raw.arrayBuffer,
              textContent: raw.textContent,
              extension: meta.extension,
            }),
          };
        }

        if (meta.category === ATTACHMENT_CATEGORIES.TEXT) {
          const lines = String(raw.textContent || '')
            .slice(0, 1500)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 5);
          return { snippetLines: lines };
        }

        if (
          (meta.category === ATTACHMENT_CATEGORIES.DOCUMENT || meta.category === ATTACHMENT_CATEGORIES.PRESENTATION)
          && raw.arrayBuffer
        ) {
          return extractOoxmlPreview(raw.arrayBuffer, meta.category);
        }

        return null;
      },
    })
      .then((res) => {
        if (!cancelled && res) setPreviewData(res);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [inView, needsAsyncBytePreview, previewData, loadError, resolvedCacheKey, meta]);

  const handlePrimaryClick = () => {
    if (meta.isExecutablePackage) {
      onDownload?.(file, meta);
      return;
    }
    if (onOpen) {
      onOpen(file, { ...meta, resolvedImageUrl: previewData?.objectUrl || meta.previewUrl || streamUrl });
      return;
    }
    onDownload?.(file, meta);
  };

  const pageCount = previewData?.pageCount || meta.pageCount;
  const slideCount = previewData?.slideCount || meta.slideCount;
  const durationLabel = formatMediaDuration(detectedDuration) || meta.durationLabel;
  const imageSrc = previewData?.objectUrl || meta.previewUrl || streamUrl;
  const mediaStreamUrl = streamUrl || meta.previewUrl || '';

  const renderPreviewSection = () => {
    switch (meta.category) {
      case ATTACHMENT_CATEGORIES.IMAGE:
        return (
          <ImageFilePreview
            src={inView ? imageSrc : ''}
            alt={meta.fileName}
            loading={loading}
            error={loadError}
            onClick={handlePrimaryClick}
          />
        );
      case ATTACHMENT_CATEGORIES.PDF:
        return (
          <PdfFilePreview
            meta={meta}
            thumbnailUrl={previewData?.thumbnailUrl || null}
            pageCount={pageCount}
            loading={loading}
            error={loadError}
            onClick={handlePrimaryClick}
          />
        );
      case ATTACHMENT_CATEGORIES.VIDEO:
        return (
          <VideoFilePreview
            streamUrl={inView ? mediaStreamUrl : ''}
            meta={meta}
            onDurationDetected={setDetectedDuration}
            onClick={handlePrimaryClick}
          />
        );
      case ATTACHMENT_CATEGORIES.AUDIO:
        return (
          <AudioFilePreview
            streamUrl={inView ? mediaStreamUrl : ''}
            meta={meta}
            onDurationDetected={setDetectedDuration}
          />
        );
      case ATTACHMENT_CATEGORIES.DOCUMENT:
      case ATTACHMENT_CATEGORIES.TEXT:
        return (
          <DocumentFilePreview
            meta={meta}
            thumbnailUrl={previewData?.thumbnailUrl || null}
            snippetLines={previewData?.snippetLines || null}
            pageCount={pageCount}
            loading={loading}
            onClick={handlePrimaryClick}
          />
        );
      case ATTACHMENT_CATEGORIES.SPREADSHEET:
        return (
          <SpreadsheetFilePreview
            meta={meta}
            sheetPreview={previewData?.sheetPreview || null}
            loading={loading}
            onClick={handlePrimaryClick}
          />
        );
      case ATTACHMENT_CATEGORIES.PRESENTATION:
        return (
          <PresentationFilePreview
            meta={meta}
            thumbnailUrl={previewData?.thumbnailUrl || null}
            snippetLines={previewData?.snippetLines || null}
            slideCount={slideCount}
            loading={loading}
            onClick={handlePrimaryClick}
          />
        );
      default:
        return <GenericFilePreview meta={meta} onClick={handlePrimaryClick} />;
    }
  };

  const infoBadges = [];
  if (meta.extensionLabel) infoBadges.push(meta.extensionLabel);
  if (meta.fileSizeLabel) infoBadges.push(meta.fileSizeLabel);
  if (pageCount) infoBadges.push(`${pageCount} ${pageCount === 1 ? 'page' : 'pages'}`);
  if (slideCount) infoBadges.push(`${slideCount} ${slideCount === 1 ? 'slide' : 'slides'}`);
  if (durationLabel) infoBadges.push(durationLabel);

  return (
    <article
      ref={cardRef}
      className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs ${className}`}
    >
      {/* Section A: Visual Preview */}
      {renderPreviewSection()}

      {/* Section B: File Information */}
      <div className="px-3.5 py-3">
        <div
          className="flex cursor-pointer items-start gap-2.5"
          onClick={handlePrimaryClick}
        >
          <div className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${theme.bg} ${theme.text} ${theme.border}`}>
            <FileCategoryIcon category={meta.category} className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900" title={meta.fileName}>
              {meta.fileName}
            </p>
            {meta.description ? (
              <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                {meta.description}
              </p>
            ) : null}
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
              <span>{infoBadges.join(' · ') || 'File'}</span>
              {metaSubtitle ? <span>· {metaSubtitle}</span> : null}
            </p>
          </div>
        </div>

        {actions ? (
          <div className="mt-2.5 flex flex-wrap gap-2 pl-[2.875rem]">
            {actions}
          </div>
        ) : null}
      </div>
    </article>
  );
}
