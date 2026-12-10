import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { formatBytes, previewKindForExtension } from '../domain/repository.rules';
import { fetchRepositoryPreview, repositoryStreamUrl } from '../services/repositoryApi';

const MAX_PREVIEW_ROWS = 500;

function parseCsvRows(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length > MAX_PREVIEW_ROWS) break;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length > MAX_PREVIEW_ROWS) break;
    } else {
      cell += ch;
    }
  }

  if ((cell.length > 0 || row.length > 0) && rows.length <= MAX_PREVIEW_ROWS) {
    row.push(cell);
    rows.push(row);
  }

  const truncated = rows.length > MAX_PREVIEW_ROWS;
  const trimmed = truncated ? rows.slice(0, MAX_PREVIEW_ROWS) : rows;
  return [{ name: 'CSV', rows: trimmed, truncated }];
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

export default function RepositoryPreviewModal({
  file,
  userId,
  onClose,
  onDownload,
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [objectUrl, setObjectUrl] = useState('');
  const [textContent, setTextContent] = useState('');
  const [sheets, setSheets] = useState([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);

  const kind = file ? previewKindForExtension(file.extension) : null;
  const ext = String(file?.extension || '').toLowerCase();

  useEffect(() => {
    if (!file || !userId || !kind || kind === 'video') {
      setObjectUrl('');
      setTextContent('');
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
    setTextContent('');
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
        if (kind === 'text') {
          setTextContent(res?.textContent || '');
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

  const videoUrl = kind === 'video' ? repositoryStreamUrl({ userId, fileId: file.id, inline: true }) : '';
  const currentSheet = sheets[activeSheetIdx] || null;
  const maxCols = currentSheet
    ? Math.max(1, ...currentSheet.rows.map((r) => r.length))
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 backdrop-blur-sm"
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
                onClick={() => onDownload(file)}
                className="inline-flex items-center gap-1 rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
              >
                <Download className="h-3.5 w-3.5" />
                Download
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
          ) : kind === 'pdf' && objectUrl ? (
            <iframe
              src={objectUrl}
              title={file.originalFileName}
              className="h-[72vh] w-full rounded-lg border border-slate-200 bg-white"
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
