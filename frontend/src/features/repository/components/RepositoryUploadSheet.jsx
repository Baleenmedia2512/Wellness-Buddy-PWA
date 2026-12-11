import React, { useEffect, useRef, useState } from 'react';
import { X, Upload, Link2 } from 'lucide-react';
import {
  ACCESS_PRESETS,
  INDIVIDUAL_POSITIONS,
} from '../domain/repository.rules';

/**
 * Bottom sheet: file or paste-link + description + access level.
 */
export default function RepositoryUploadSheet({
  open,
  busy = false,
  error = '',
  onClose,
  onSubmit,
}) {
  const inputRef = useRef(null);
  const [sourceKind, setSourceKind] = useState('file');
  const [file, setFile] = useState(null);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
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
      setSourceKind('file');
      setFile(null);
      setLinkUrl('');
      setLinkTitle('');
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
  const canSubmitFile = sourceKind === 'file' && Boolean(file);
  const canSubmitLink = sourceKind === 'link' && Boolean(trimmedUrl);
  const accessOk = accessKind !== 'exact' || exactCodes.length > 0;
  const canSubmit = !busy && accessOk && (canSubmitFile || canSubmitLink);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    const accessPayload = {
      description,
      presetId: accessKind === 'preset' ? presetId : null,
      accessMode: accessKind === 'exact' ? 'exact' : null,
      accessPositionCodes: accessKind === 'exact' ? exactCodes : null,
      accessPositionCode: accessKind === 'exact' ? exactCodes.join(',') : null,
    };
    if (sourceKind === 'link') {
      onSubmit?.({
        kind: 'link',
        url: trimmedUrl,
        title: linkTitle.trim(),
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
          <h2 className="text-base font-semibold text-slate-900">Add to Repository</h2>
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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSourceKind('file')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${
                sourceKind === 'file' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              File
            </button>
            <button
              type="button"
              onClick={() => setSourceKind('link')}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold ${
                sourceKind === 'link' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Link
            </button>
          </div>

          {sourceKind === 'file' ? (
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">File</p>
              <input
                ref={inputRef}
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-teal-300 bg-teal-50/60 px-3 py-4 text-sm font-medium text-teal-800"
              >
                <Upload className="h-4 w-4" />
                {file ? file.name : 'Choose file'}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Resource link</span>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://…"
                  inputMode="url"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-teal-400"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-slate-700">Title (optional)</span>
                <input
                  type="text"
                  value={linkTitle}
                  onChange={(e) => setLinkTitle(e.target.value)}
                  maxLength={255}
                  placeholder="Shown in the list"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-teal-400"
                />
              </label>
            </div>
          )}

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
              ? (sourceKind === 'link' ? 'Saving…' : 'Uploading…')
              : (sourceKind === 'link' ? 'Save link' : 'Upload')}
          </button>
        </form>
      </div>
    </div>
  );
}
