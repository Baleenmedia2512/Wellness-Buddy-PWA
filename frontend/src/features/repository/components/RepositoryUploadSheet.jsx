import React, { useEffect, useRef, useState } from 'react';
import { X, Upload, Link2 } from 'lucide-react';
import {
  ACCESS_PRESETS,
  INDIVIDUAL_POSITIONS,
} from '../domain/repository.rules';

/**
 * Bottom sheet: choose a file or paste a link on one screen (no tab switch).
 */
export default function RepositoryUploadSheet({
  open,
  busy = false,
  error = '',
  onClose,
  onSubmit,
}) {
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [description, setDescription] = useState('');
  const [accessKind, setAccessKind] = useState('preset');
  const [presetId, setPresetId] = useState('associate-above');
  const [exactCodes, setExactCodes] = useState(['WT']);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      setFile(null);
      setLinkUrl('');
      setDescription('');
      setAccessKind('preset');
      setPresetId('associate-above');
      setExactCodes(['WT']);
    }
  }, [open]);

  if (!open) return null;

  const toggleExactCode = (code) => {
    setExactCodes((prev) => {
      if (prev.includes(code)) {
        return prev.filter((item) => item !== code);
      }
      return [...prev, code];
    });
  };

  const trimmedUrl = linkUrl.trim();
  const trimmedDescription = description.trim();
  const hasFile = Boolean(file);
  const hasLink = Boolean(trimmedUrl);
  const accessOk = accessKind !== 'exact' || exactCodes.length > 0;
  // Prefer file when both are present.
  const submitKind = hasFile ? 'file' : (hasLink ? 'link' : null);
  const fileName = file?.name ? String(file.name).trim() : '';
  let linkHost = '';
  try {
    if (trimmedUrl) linkHost = new URL(trimmedUrl).hostname || '';
  } catch {
    linkHost = '';
  }
  // Description required, or file name / link host is used as description.
  const fallbackTitle = submitKind === 'file' ? fileName : linkHost;
  const resolvedDescription = trimmedDescription || fallbackTitle;
  const canSubmit = !busy && accessOk && Boolean(submitKind) && Boolean(resolvedDescription);

  const handlePickFile = (nextFile) => {
    setFile(nextFile || null);
    if (nextFile) setLinkUrl('');
  };

  const handleLinkChange = (value) => {
    setLinkUrl(value);
    if (String(value || '').trim()) setFile(null);
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    const accessPayload = {
      description: resolvedDescription,
      presetId: accessKind === 'preset' ? presetId : null,
      accessMode: accessKind === 'exact' ? 'exact' : null,
      accessPositionCodes: accessKind === 'exact' ? exactCodes : null,
      accessPositionCode: accessKind === 'exact' ? exactCodes.join(',') : null,
    };
    if (submitKind === 'link') {
      onSubmit?.({
        kind: 'link',
        url: trimmedUrl,
        title: '',
        ...accessPayload,
      });
      return;
    }
    onSubmit?.({
      kind: 'file',
      file,
      ...accessPayload,
    });
  };

  return (
    <div className="fixed inset-0 z-[80] flex flex-col justify-end" role="dialog" aria-modal="true">
      <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close" onClick={onClose} />
      <div className="relative max-h-[82vh] overflow-y-auto rounded-t-2xl bg-white shadow-2xl safe-bottom">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-4 py-3">
          <h2 className="text-base font-semibold text-slate-900">Add to Library</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Close upload"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form className="space-y-4 px-4 py-4" onSubmit={handleSubmit}>
          <div className="space-y-3">
            <p className="text-sm font-medium text-slate-700">Item to upload</p>

            <input
              ref={inputRef}
              type="file"
              className="hidden"
              onChange={(e) => handlePickFile(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-teal-300 bg-teal-50/60 px-3 py-4 text-sm font-medium text-teal-800"
            >
              <Upload className="h-4 w-4" />
              {file ? file.name : 'Choose file'}
            </button>

            <div className="flex items-center gap-2">
              <div className="h-px flex-1 bg-slate-200" />
              <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">or</span>
              <div className="h-px flex-1 bg-slate-200" />
            </div>

            <div className="relative">
              <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="url"
                value={linkUrl}
                onChange={(e) => handleLinkChange(e.target.value)}
                placeholder="Paste link (https://…)"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                aria-label="Paste link"
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm text-slate-800 outline-none focus:border-teal-400"
              />
            </div>
          </div>

          <label className="block">
            <span className="mb-1 block text-sm font-medium text-slate-700">Description</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Short note shown in the list"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-teal-400"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Add a description, or leave it empty and the file name / link will be used as the description.
            </p>
          </label>

          <fieldset>
            <legend className="mb-2 text-sm font-medium text-slate-700">Access level</legend>
            <div className="mb-2 flex gap-2">
              <button
                type="button"
                onClick={() => setAccessKind('preset')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  accessKind === 'preset' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                & above
              </button>
              <button
                type="button"
                onClick={() => setAccessKind('exact')}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                  accessKind === 'exact' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
                }`}
              >
                Individual level
              </button>
            </div>

            {accessKind === 'preset' ? (
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm"
              >
                {ACCESS_PRESETS.map((row) => (
                  <option key={row.id} value={row.id}>{row.label}</option>
                ))}
              </select>
            ) : (
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                {INDIVIDUAL_POSITIONS.map((code) => {
                  const checked = exactCodes.includes(code);
                  return (
                    <label
                      key={code}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${
                        checked ? 'bg-teal-50 text-teal-900' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleExactCode(code)}
                        className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                      />
                      <span>{code}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <p className="mt-1.5 text-xs text-slate-500">
              Default is Assoc &amp; above. Individual level lets you pick one or more exact positions.
              Viewers must also be in your downline or be your upline coach.
            </p>
            {accessKind === 'exact' && exactCodes.length === 0 ? (
              <p className="mt-1 text-xs text-amber-700">Select at least one level.</p>
            ) : null}
          </fieldset>

          {error ? (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
          ) : null}

          <button
            type="submit"
            disabled={!canSubmit}
            className="w-full rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            {busy
              ? (submitKind === 'link' ? 'Saving…' : 'Uploading…')
              : (submitKind === 'link' ? 'Save link' : 'Upload')}
          </button>
        </form>
      </div>
    </div>
  );
}
