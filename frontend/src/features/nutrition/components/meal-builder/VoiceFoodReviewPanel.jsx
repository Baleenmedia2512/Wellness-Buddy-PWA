/**
 * Review panel for voice-recognized foods.
 * Clear matches are auto-added to Your Meal; ambiguous ones need a tap.
 */
import React from 'react';
import { Check, Mic, Search, X } from 'lucide-react';

function statusLabel(entry) {
  const localized = entry.displayName
    || entry.item?.displayName
    || entry.item?.name
    || entry.canonicalName;
  if (entry.added && entry.item) {
    return `Selected · ${localized}${entry.canonicalName && entry.canonicalName !== localized ? ` (${entry.canonicalName})` : ''}`;
  }
  if (entry.status === 'matched' && entry.item) {
    return entry.canonicalName && entry.canonicalName !== localized
      ? `${localized} · ${entry.canonicalName}`
      : localized;
  }
  if (entry.status === 'ambiguous') return 'Pick a match';
  if (entry.status === 'unmatched') {
    return entry.canonicalName
      ? `No DB match for ${entry.canonicalName}`
      : 'No match found';
  }
  if (entry.status === 'error') return entry.error || 'Search failed';
  return 'Needs review';
}

function statusTone(entry) {
  if (entry.added || (entry.status === 'matched' && entry.item)) {
    return 'border-green-300 bg-green-50';
  }
  if (entry.status === 'ambiguous') return 'border-amber-300 bg-amber-50';
  return 'border-gray-200 bg-white';
}

/**
 * @param {{
 *   transcript: string,
 *   entries: Array<object>,
 *   resolving?: boolean,
 *   listening?: boolean,
 *   replacingId?: string|null,
 *   onRemove: (id: string) => void,
 *   onSelectCandidate: (id: string, item: object) => void,
 *   onSearchReplace: (id: string, spokenName: string) => void,
 *   onConfirm: () => void,
 *   onCancel: () => void,
 * }} props
 */
export default function VoiceFoodReviewPanel({
  transcript,
  entries,
  resolving = false,
  listening = false,
  replacingId = null,
  onRemove,
  onSelectCandidate,
  onSearchReplace,
  onConfirm,
  onCancel,
}) {
  const list = Array.isArray(entries) ? entries : [];
  const pending = list.filter((e) => !e.added && e.status !== 'matched');
  const selected = list.filter((e) => e.added || (e.status === 'matched' && e.item));
  const needsPick = list.filter((e) => e.status === 'ambiguous' || e.status === 'unmatched' || e.status === 'error');
  const readyToAdd = list.filter((e) => e.status === 'matched' && e.item && !e.added);
  const canConfirm = !resolving && readyToAdd.length > 0;

  return (
    <div
      className="rounded-xl border-2 border-green-200 bg-white p-3 space-y-3 shadow-sm"
      role="region"
      aria-label="Voice food review"
    >
      <div className="flex items-start gap-2">
        <div className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-green-100 text-green-700">
          <Mic className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-gray-900">Voice foods</p>
          <p className="text-xs text-gray-500 mt-0.5 break-words">
            {transcript ? `Heard: “${transcript}”` : 'Speak each food — it selects automatically'}
          </p>
          {listening ? (
            <p className="text-xs text-red-600 font-medium mt-1">
              Still listening — say the next food, or tap mic to stop
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="p-1.5 text-gray-400 hover:text-gray-600"
          aria-label="Dismiss voice results"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {resolving ? (
        <p className="text-sm text-gray-500 px-1">Matching foods in your database…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-gray-500 px-1">
          {listening ? 'Listening for food names…' : 'No food names found. Try typing in search.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {list.map((entry) => (
            <li
              key={entry.id}
              className={`rounded-xl border-2 px-3 py-2.5 ${statusTone(entry)}`}
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900 flex items-center gap-1.5">
                    {(entry.added || (entry.status === 'matched' && entry.item)) && (
                      <Check className="h-3.5 w-3.5 text-green-600 flex-shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {entry.displayName || entry.spokenName}
                      {entry.quantity != null ? (
                        <span className="ml-1 text-xs font-normal text-gray-500">
                          ×{entry.quantity}
                          {entry.measureHint ? ` ${entry.measureHint}` : ''}
                        </span>
                      ) : null}
                    </span>
                  </p>
                  <p className="text-xs text-gray-500 mt-0.5">{statusLabel(entry)}</p>
                </div>
                {!entry.added && (
                  <button
                    type="button"
                    onClick={() => onRemove(entry.id)}
                    className="text-xs font-medium text-gray-500 hover:text-red-600 px-1 py-0.5"
                  >
                    Remove
                  </button>
                )}
              </div>

              {entry.status === 'ambiguous' && Array.isArray(entry.candidates) && entry.candidates.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {entry.candidates.map((cand) => (
                    <button
                      key={`${entry.id}-${cand.name}`}
                      type="button"
                      onClick={() => onSelectCandidate(entry.id, cand)}
                      className="w-full text-left rounded-lg border border-amber-200 bg-white px-2.5 py-2 text-sm text-gray-800 hover:border-green-400 hover:bg-green-50"
                    >
                      {cand.displayName || cand.name}
                      {cand.name && cand.displayName && cand.displayName !== cand.name ? (
                        <span className="text-xs text-gray-400 ml-1">· {cand.name}</span>
                      ) : null}
                      {cand.calories != null ? (
                        <span className="text-xs text-gray-400 ml-1">· {cand.calories} kcal</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}

              {(entry.status === 'unmatched' || entry.status === 'error' || entry.status === 'ambiguous') && (
                <button
                  type="button"
                  onClick={() => onSearchReplace(entry.id, entry.spokenName)}
                  className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold ${
                    replacingId === entry.id ? 'text-green-700' : 'text-green-600'
                  }`}
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  {replacingId === entry.id ? 'Pick a result below…' : 'Search manually'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-xl border-2 border-gray-200 py-2.5 text-sm font-semibold text-gray-600"
        >
          {listening ? 'Stop voice' : 'Close'}
        </button>
        {canConfirm ? (
          <button
            type="button"
            onClick={onConfirm}
            className="flex-1 rounded-xl py-2.5 text-sm font-semibold text-white bg-green-600 hover:bg-green-700"
          >
            Add {readyToAdd.length} to meal
          </button>
        ) : (
          <div className="flex-1 rounded-xl py-2.5 text-center text-xs font-medium text-gray-500 bg-gray-50 border border-gray-100">
            {selected.length > 0
              ? `${selected.length} selected · keep speaking`
              : needsPick.length > 0
                ? 'Pick matches above'
                : pending.length > 0
                  ? 'Waiting…'
                  : listening
                    ? 'Say a food name'
                    : '—'}
          </div>
        )}
      </div>
      <p className="text-[11px] text-gray-400 px-0.5">
        Clear matches go to Your Meal automatically. Confirm Your Meal when you are done.
      </p>
    </div>
  );
}
