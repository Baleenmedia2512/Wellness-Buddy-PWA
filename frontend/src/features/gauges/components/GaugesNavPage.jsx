/**
 * Gauges — Mon–Sun table of Invites / Day 1–3 / Registered for the signed-in user.
 * Only today's row is editable (server enforces IST); it saves when a box loses focus.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { isFlagEnabled } from '../../../config/featureFlags';
import { fetchGaugesWeek, saveGaugesDay } from '../services/gaugesApi';
import {
  GAUGES_FLAG,
  GAUGE_COLUMNS,
  formatGaugeDayLabel,
  formatGaugeWeekRange,
  gaugeTextToValue,
  gaugeValueToText,
  sanitizeGaugeInput,
  shiftYmd,
} from '../domain/gauges.rules';

function draftFromValues(values) {
  return Object.fromEntries(GAUGE_COLUMNS.map(({ key }) => [key, gaugeValueToText(values?.[key])]));
}

function sameAsSaved(draft, values) {
  return GAUGE_COLUMNS.every(({ key }) => gaugeTextToValue(draft[key]) === (values?.[key] ?? null));
}

function GaugesTable({ userId, isActive }) {
  const [weekStart, setWeekStart] = useState(null);
  const [view, setView] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [draft, setDraft] = useState(null);
  const [saveState, setSaveState] = useState('idle');
  const [saveError, setSaveError] = useState('');
  const requestIdRef = useRef(0);

  const todayRow = useMemo(() => view?.days?.find((d) => d.editable) || null, [view]);

  const load = useCallback(async (start) => {
    if (!userId) return;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const data = await fetchGaugesWeek(userId, start);
      if (requestId !== requestIdRef.current) return;
      setView(data);
      const editable = data?.days?.find((d) => d.editable);
      setDraft(editable ? draftFromValues(editable.values) : null);
      setSaveState('idle');
      setSaveError('');
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.warn('[Gauges] week load failed', err?.message || err);
      setLoadError('Gauges could not load. Check your connection and try again.');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [userId]);

  // Reload when the tab is shown again so a new day unlocks without a restart.
  useEffect(() => {
    if (isActive) void load(weekStart);
  }, [isActive, weekStart, load]);

  const save = useCallback(async () => {
    if (!todayRow || !draft || sameAsSaved(draft, todayRow.values)) return;
    const values = Object.fromEntries(
      GAUGE_COLUMNS.map(({ key }) => [key, gaugeTextToValue(draft[key])]),
    );
    setSaveState('saving');
    setSaveError('');
    try {
      await saveGaugesDay({ userId, date: todayRow.date, values });
      setView((prev) => (prev ? {
        ...prev,
        days: prev.days.map((d) => (d.date === todayRow.date ? { ...d, values } : d)),
      } : prev));
      setSaveState('saved');
    } catch (err) {
      console.warn('[Gauges] save failed', err?.message || err);
      setSaveState('error');
      if (err?.status === 403) {
        setSaveError("This day is closed. Only today's numbers can be changed.");
        void load(weekStart);
      } else {
        setSaveError('Not saved. Check your connection and tap a box again.');
      }
    }
  }, [draft, todayRow, userId, load, weekStart]);

  const onChangeCell = (key, raw) => {
    setDraft((prev) => ({ ...(prev || {}), [key]: sanitizeGaugeInput(raw) }));
    if (saveState === 'saved') setSaveState('idle');
  };

  if (!userId) {
    return <p className="px-4 py-6 text-sm text-gray-600">Sign in again to see your Gauges.</p>;
  }

  return (
    <div className="mx-auto w-full max-w-lg px-2 py-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => view && setWeekStart(shiftYmd(view.weekStart, -7))}
          disabled={!view || loading}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
          aria-label="Previous week"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <h2 className="text-base font-semibold text-gray-800">
          {view ? formatGaugeWeekRange(view.weekStart, view.weekEnd) : 'Gauges'}
        </h2>
        <button
          type="button"
          onClick={() => view?.hasNextWeek && setWeekStart(shiftYmd(view.weekStart, 7))}
          disabled={!view?.hasNextWeek || loading}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
          aria-label="Next week"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {loadError ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p>{loadError}</p>
          <button type="button" onClick={() => load(weekStart)} className="mt-2 font-semibold underline">
            Try again
          </button>
        </div>
      ) : null}

      {!view && loading ? (
        <div className="flex items-center justify-center py-10 text-gray-500">
          <Loader2 className="h-6 w-6 animate-spin" aria-label="Loading" />
        </div>
      ) : null}

      {view ? (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="w-full table-fixed border-collapse text-center text-xs">
            <colgroup>
              <col style={{ width: '20%' }} />
              {GAUGE_COLUMNS.map(({ key }) => <col key={key} style={{ width: `${80 / GAUGE_COLUMNS.length}%` }} />)}
            </colgroup>
            <thead>
              <tr className="bg-green-600 text-white">
                <th scope="col" className="px-1 py-2 text-left font-semibold">Date</th>
                {GAUGE_COLUMNS.map(({ key, label }) => (
                  <th key={key} scope="col" className="px-0 py-2 text-[10.5px] font-semibold leading-tight">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.days.map((day) => {
                const editing = day.editable && draft;
                return (
                  <tr
                    key={day.date}
                    className={`border-t border-gray-100 ${day.isToday ? 'bg-green-50' : ''}`}
                  >
                    <th scope="row" className="px-1 py-1.5 text-left font-medium text-gray-700">
                      <span className="block leading-tight">{formatGaugeDayLabel(day.date)}</span>
                      {day.isToday ? <span className="text-[10px] font-semibold text-green-700">Today</span> : null}
                    </th>
                    {GAUGE_COLUMNS.map(({ key, label }) => (
                      <td key={key} className="px-0.5 py-1">
                        {editing ? (
                          <input
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={draft[key] ?? ''}
                            onChange={(e) => onChangeCell(key, e.target.value)}
                            onBlur={save}
                            aria-label={`${label} for ${formatGaugeDayLabel(day.date)}`}
                            className="h-9 w-full rounded-md border border-green-400 bg-white text-center text-sm text-gray-900 focus:border-green-600 focus:outline-none focus:ring-2 focus:ring-green-500"
                            style={{ fontSize: '16px' }}
                          />
                        ) : (
                          <div
                            className={`flex h-9 w-full items-center justify-center rounded-md border text-sm ${
                              day.future
                                ? 'border-dashed border-gray-200 bg-gray-50 text-gray-300'
                                : 'border-gray-200 bg-gray-50 text-gray-800'
                            }`}
                          >
                            {day.future ? '' : gaugeValueToText(day.values[key]) || '–'}
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {view ? (
        <p className="mt-2 min-h-[1.25rem] text-xs" aria-live="polite">
          {saveState === 'saving' ? <span className="text-gray-500">Saving…</span> : null}
          {saveState === 'saved' ? <span className="text-green-700">Saved.</span> : null}
          {saveState === 'error' ? <span className="text-red-600">{saveError}</span> : null}
        </p>
      ) : null}
    </div>
  );
}

export default function GaugesNavPage({ userId, isActive = true }) {
  if (!isFlagEnabled(GAUGES_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Gauges is not available right now.
        </p>
      </div>
    );
  }
  return <GaugesTable userId={userId} isActive={isActive} />;
}
