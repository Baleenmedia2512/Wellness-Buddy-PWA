import React, { useEffect, useRef, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import {
  extractOoxmlPreview,
  parseCsvPreviewRows,
} from '../../../shared/utils/filePreviewCache';
import { formatBytes, previewKindForExtension } from '../domain/repository.rules';
import { fetchRepositoryPreview, repositoryStreamUrl } from '../services/repositoryApi';

const MAX_PREVIEW_ROWS = 500;
const MAX_PDF_PAGES = 40;

function parseCsvRows(rawText) {
  return parseCsvPreviewRows(rawText, MAX_PREVIEW_ROWS);
}

function formatCellValue(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toLocaleDateString();
  if (typeof value === 'object') {
    if (value.text != null) return String(value.text);
    if (Array.isArray(value.richText)) return value.richText.map((r) => r.text || '').join('');
    if (value.result !== undefined) return String(value.result ?? '');
    if (value.hyperlink) return String(value.text || value.hyperlink);
  }
  return String(value);
}

async function parseXlsxSheets(arrayBuffer) {
  const ExcelJS = (await import('exceljs')).default || (await import('exceljs'));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  const sheets = [];
  workbook.eachSheet((ws) => {
    const rows = [];
    const totalRows = ws.rowCount || 0;
    const limit = Math.min(totalRows, MAX_PREVIEW_ROWS);
    const colCount = ws.columnCount || 0;
    for (let r = 1; r <= limit; r += 1) {
      const wsRow = ws.getRow(r);
      const cells = [];
      for (let c = 1; c <= colCount; c += 1) {
        cells.push(formatCellValue(wsRow.getCell(c).value));
      }
      rows.push(cells);
    }
    sheets.push({
      name: ws.name || `Sheet ${sheets.length + 1}`,
      rows,
      truncated: totalRows > MAX_PREVIEW_ROWS,
      totalRows,
    });
  });
  return sheets;
}

function PdfCanvasViewer({ arrayBuffer, fileName, onDownload, file, downloading }) {
  const containerRef = useRef(null);
  const canvasHostRef = useRef(null);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [pageInfo, setPageInfo] = useState({ rendered: 0, total: 0 });
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    if (!arrayBuffer) return undefined;
    let cancelled = false;
    let pdfDoc = null;
    let activeRenderTask = null;

    const hostEl = canvasHostRef.current;
    if (hostEl) hostEl.innerHTML = '';
    setStatus('loading');
    setErrMsg('');
    setPageInfo({ rendered: 0, total: 0 });

    const run = async () => {
      try {
        const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf');
        if (cancelled) return;
        const workerPath = `${process.env.PUBLIC_URL || ''}/pdf.worker.min.js`;
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerPath;

        const openDoc = async (disableWorker) => {
          const loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(arrayBuffer.slice(0)),
            disableWorker,
            isEvalSupported: false,
          });
          return loadingTask.promise;
        };

        try {
          pdfDoc = await openDoc(false);
        } catch (workerErr) {
          if (cancelled) return;
          pdfDoc = await openDoc(true);
        }

        if (cancelled) {
          await pdfDoc.destroy().catch(() => {});
          return;
        }

        const totalPages = pdfDoc.numPages || 0;
        const renderLimit = Math.min(totalPages, MAX_PDF_PAGES);
        setPageInfo({ rendered: 0, total: totalPages });

        const targetCssWidth = Math.max(
          260,
          Math.min((containerRef.current?.clientWidth || 360) - 8, 720),
        );
        const outputScale = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= renderLimit; pageNum += 1) {
          if (cancelled) break;
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) break;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = targetCssWidth / Math.max(baseViewport.width, 1);
          const viewport = page.getViewport({ scale: fitScale });

          const wrapper = document.createElement('div');
          wrapper.className = 'overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm';

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
          canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.style.display = 'block';
          canvas.style.margin = '0 auto';

          const caption = document.createElement('div');
          caption.className = 'border-t border-slate-100 bg-slate-50 px-2.5 py-1 text-center text-[10px] font-medium text-slate-500';
          caption.textContent = `Page ${pageNum} of ${totalPages}`;

          wrapper.appendChild(canvas);
          wrapper.appendChild(caption);

          const ctx = canvas.getContext('2d');
          const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
          activeRenderTask = page.render({ canvasContext: ctx, transform, viewport });
          await activeRenderTask.promise;
          activeRenderTask = null;

          if (cancelled) break;
          if (canvasHostRef.current) {
            canvasHostRef.current.appendChild(wrapper);
          }
          setPageInfo({ rendered: pageNum, total: totalPages });
        }

        if (!cancelled) setStatus('ready');
      } catch (err) {
        if (!cancelled) {
          setErrMsg(err?.message || 'Could not display PDF inline.');
          setStatus('error');
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      try {
        activeRenderTask?.cancel();
      } catch {
        /* ignore */
      }
      if (pdfDoc) {
        pdfDoc.destroy().catch(() => {});
      }
      if (hostEl) hostEl.innerHTML = '';
    };
  }, [arrayBuffer, fileName]);

  if (status === 'error') {
    return (
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-center">
        <p className="text-sm text-slate-700">
          {errMsg || 'Inline PDF preview is not supported on this device.'}
        </p>
        {onDownload && file ? (
          <button
            type="button"
            disabled={downloading}
            onClick={() => onDownload(file)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            {downloading ? 'Downloading…' : 'Download / Open PDF'}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="space-y-3">
      {status === 'loading' ? (
        <p className="py-4 text-center text-xs font-medium text-slate-500">
          {pageInfo.total > 0
            ? `Rendering PDF (${pageInfo.rendered}/${Math.min(pageInfo.total, MAX_PDF_PAGES)})…`
            : 'Rendering PDF…'}
        </p>
      ) : null}
      <div ref={canvasHostRef} className="space-y-3" />
      {status === 'ready' && pageInfo.total > MAX_PDF_PAGES ? (
        <p className="text-center text-[11px] text-slate-500">
          Showing first {MAX_PDF_PAGES} of {pageInfo.total} pages. Use Download to view the full PDF.
        </p>
      ) : null}
    </div>
  );
}

export default function RepositoryPreviewModal({
  file,
  userId,
  onClose,
  onDownload,
  downloading = false,
  downloadNotice = null,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [objectUrl, setObjectUrl] = useState('');
  const [pdfBuffer, setPdfBuffer] = useState(null);
  const [textContent, setTextContent] = useState('');
  const [officePreview, setOfficePreview] = useState(null);
  const [sheets, setSheets] = useState([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  const kind = file ? previewKindForExtension(file.extension, file.mimeType) : null;
  const ext = String(file?.extension || '').toLowerCase();

  useEffect(() => {
    if (!file || !userId || !kind || kind === 'video' || kind === 'audio') {
      setObjectUrl('');
      setPdfBuffer(null);
      setTextContent('');
      setOfficePreview(null);
      setSheets([]);
      setActiveSheetIdx(0);
      setError('');
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    let createdUrl = '';
    setLoading(true);
    setError('');
    setObjectUrl('');
    setPdfBuffer(null);
    setTextContent('');
    setOfficePreview(null);
    setSheets([]);
    setActiveSheetIdx(0);

    fetchRepositoryPreview({ userId, fileId: file.id, kind, extension: ext })
      .then(async (res) => {
        if (cancelled) {
          if (res?.objectUrl) URL.revokeObjectURL(res.objectUrl);
          return;
        }
        if (res?.objectUrl) {
          createdUrl = res.objectUrl;
          setObjectUrl(res.objectUrl);
        }
        if (kind === 'pdf') {
          setPdfBuffer(res?.arrayBuffer || null);
        } else if (kind === 'text') {
          setTextContent(res?.textContent || '');
        } else if ((kind === 'document' || kind === 'presentation') && res?.arrayBuffer) {
          const parsed = await extractOoxmlPreview(res.arrayBuffer, kind);
          if (!cancelled) setOfficePreview(parsed);
        } else if (kind === 'sheet') {
          if (ext === 'csv') {
            setSheets(parseCsvRows(res?.textContent || ''));
          } else if (res?.arrayBuffer) {
            const parsed = await parseXlsxSheets(res.arrayBuffer);
            if (!cancelled) setSheets(parsed);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || 'Could not load preview');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file, userId, kind, ext]);

  if (!file) return null;

  const streamUrl = (kind === 'video' || kind === 'audio')
    ? repositoryStreamUrl({ userId, fileId: file.id, inline: true })
    : '';
  const videoUrl = kind === 'video' ? streamUrl : '';
  const audioUrl = kind === 'audio' ? streamUrl : '';
  const currentSheet = sheets[activeSheetIdx] || null;
  const maxCols = currentSheet
    ? Math.max(1, ...currentSheet.rows.map((r) => r.length))
    : 0;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/70 p-3 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={file.originalFileName || 'File preview'}
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900">
              {file.originalFileName}
            </p>
            <p className="text-[11px] text-slate-500">
              {formatBytes(file.fileSizeBytes)} · .{file.extension}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {onDownload ? (
              <button
                type="button"
                disabled={downloading}
                onClick={() => onDownload(file)}
                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60"
              >
                {downloading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {downloading ? 'Downloading…' : 'Download'}
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {downloadNotice?.text ? (
          <div
            className={`border-b px-4 py-2 text-xs font-medium ${
              downloadNotice.type === 'error'
                ? 'border-red-100 bg-red-50 text-red-700'
                : 'border-teal-100 bg-teal-50 text-teal-800'
            }`}
          >
            {downloadNotice.text}
          </div>
        ) : null}

        <div className="flex-1 overflow-auto bg-slate-50 p-3">
          {loading ? (
            <p className="py-16 text-center text-sm text-slate-500">Loading preview…</p>
          ) : error ? (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
          ) : kind === 'image' && objectUrl ? (
            <div className="flex items-center justify-center">
              <img
                src={objectUrl}
                alt={file.originalFileName}
                className="max-h-[72vh] max-w-full rounded-lg object-contain"
              />
            </div>
          ) : kind === 'video' && videoUrl ? (
            <video
              src={videoUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[72vh] w-full rounded-lg bg-black"
            />
          ) : kind === 'audio' && audioUrl ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <audio src={audioUrl} controls autoPlay className="w-full" />
            </div>
          ) : (kind === 'document' || kind === 'presentation') ? (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              {officePreview?.thumbnailUrl ? (
                <img
                  src={officePreview.thumbnailUrl}
                  alt={file.originalFileName}
                  className="max-h-[55vh] w-full rounded-lg border border-slate-100 object-contain"
                />
              ) : null}
              {officePreview?.snippetLines?.length ? (
                <div className="space-y-1.5 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                  {officePreview.snippetLines.map((line, idx) => (
                    <p key={idx}>{line}</p>
                  ))}
                </div>
              ) : (
                <p className="text-center text-sm text-slate-500">
                  Full formatting preview is not available for .{file.extension} files. Use Download to open.
                </p>
              )}
            </div>
          ) : kind === 'pdf' && pdfBuffer ? (
            <PdfCanvasViewer
              arrayBuffer={pdfBuffer}
              fileName={file.originalFileName}
              onDownload={onDownload}
              file={file}
              downloading={downloading}
            />
          ) : kind === 'text' ? (
            <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-800">
              {textContent}
            </pre>
          ) : kind === 'sheet' && currentSheet ? (
            <div className="space-y-2">
              {sheets.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {sheets.map((s, idx) => (
                    <button
                      key={s.name}
                      type="button"
                      onClick={() => setActiveSheetIdx(idx)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                        idx === activeSheetIdx
                          ? 'bg-teal-700 text-white'
                          : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              ) : null}

              {currentSheet.rows.length === 0 ? (
                <p className="rounded-xl border border-slate-200 bg-white py-10 text-center text-sm text-slate-500">
                  Sheet is empty.
                </p>
              ) : (
                <div className="max-h-[68vh] overflow-auto rounded-xl border border-slate-200 bg-white">
                  <table className="min-w-full border-collapse text-left text-xs text-slate-800">
                    <tbody>
                      {currentSheet.rows.map((cells, rIdx) => (
                        <tr
                          key={rIdx}
                          className={
                            rIdx === 0
                              ? 'sticky top-0 z-10 bg-teal-50 font-semibold text-teal-950'
                              : rIdx % 2 === 1
                                ? 'bg-white'
                                : 'bg-slate-50/70'
                          }
                        >
                          <td className="border-b border-r border-slate-200 bg-slate-100 px-2 py-1.5 text-center font-mono text-[10px] text-slate-500">
                            {rIdx + 1}
                          </td>
                          {Array.from({ length: maxCols }, (_, cIdx) => (
                            <td
                              key={cIdx}
                              className="max-w-[240px] truncate border-b border-r border-slate-200 px-2.5 py-1.5"
                              title={cells[cIdx] || ''}
                            >
                              {cells[cIdx] || ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {currentSheet.truncated ? (
                <p className="text-center text-[11px] text-slate-500">
                  Showing first {MAX_PREVIEW_ROWS} rows. Use Download to view the full file.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="py-12 text-center text-sm text-slate-500">
              Preview is not supported for .{file.extension} files. Use Download to open.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
