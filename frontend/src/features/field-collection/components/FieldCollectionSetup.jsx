/**
 * Admin Config — customize field collection Input timing, Recurrence, and Positions.
 */
import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Repeat,
  Save,
} from 'lucide-react';
import { getUserId } from '../../../shared/services/userIdentity';
import { EVENT_LEVEL_OPTIONS } from '../../user/domain/eventProfilePrefs';
import {
  fetchFieldCollectionPolicy,
  saveFieldCollectionPolicy,
} from '../services/fieldCollection.api';

const HIDDEN_ADMIN_FIELD_KEYS = new Set(['photoLeft', 'photoCentre', 'photoRight']);

const INPUT_OPTIONS = [
  { value: 'optional', label: 'Optional' },
  { value: 'immediate', label: 'Immediate' },
  { value: 'after_1_day', label: 'After 1 Day' },
  { value: 'after_2_days', label: 'After 2 Days' },
  { value: 'after_3_days', label: 'After 3 Days' },
  { value: 'after_1_week', label: 'After 1 Week' },
  { value: 'after_2_weeks', label: 'After 2 Weeks' },
  { value: 'after_3_weeks', label: 'After 3 Weeks' },
  { value: 'after_1_month', label: 'After 1 Month' },
  { value: 'after_2_months', label: 'After 2 Months' },
  { value: 'after_3_months', label: 'After 3 Months' },
  { value: 'after_1_year', label: 'After 1 Year' },
];

const RECURRENCE_OPTIONS = [
  { value: 'every_1_day', label: 'Every 1 Day' },
  { value: 'every_2_days', label: 'Every 2 Days' },
  { value: 'every_3_days', label: 'Every 3 Days' },
  { value: 'every_1_week', label: 'Every 1 Week' },
  { value: 'every_2_weeks', label: 'Every 2 Weeks' },
  { value: 'every_3_weeks', label: 'Every 3 Weeks' },
  { value: 'every_1_month', label: 'Every 1 Month' },
  { value: 'every_2_months', label: 'Every 2 Months' },
  { value: 'every_3_months', label: 'Every 3 Months' },
  { value: 'every_1_year', label: 'Every 1 Year' },
];

const SELECT_CLASS =
  'mt-1.5 w-full rounded-xl border border-gray-200 bg-gray-50/60 px-3 py-2.5 text-sm font-medium text-gray-800 shadow-xs transition-colors hover:border-gray-300 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20';

function positionsToSelection(positions) {
  if (positions === 'all' || !Array.isArray(positions)) {
    return { all: true, picked: [...EVENT_LEVEL_OPTIONS] };
  }
  return { all: false, picked: positions };
}

function defaultInputValue(field) {
  if (field.input) return field.input;
  if (field.phase === 'entry') return 'immediate';
  if (field.phase === 'scheduled') return 'after_1_day';
  return 'optional';
}

function defaultRecurrenceValue(field) {
  if (field.recurrence) return field.recurrence;
  if (field.askEveryDays === 3) return 'every_3_days';
  if (field.askEveryDays === 2) return 'every_2_days';
  return 'every_1_day';
}

export default function FieldCollectionSetup({ user, apiBaseUrl }) {
  const [fields, setFields] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const userId = (await getUserId(user)) || user?.id;
        const data = await fetchFieldCollectionPolicy({
          requesterUserId: userId,
          requesterEmail: user?.email || user?.Email || null,
          apiBaseUrl,
        });
        if (!cancelled) setFields(data?.fields || []);
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Could not load field rules.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [user, apiBaseUrl]);

  const updateField = (key, patch) => {
    setFields((prev) => prev.map((field) => (field.key === key ? { ...field, ...patch } : field)));
    setSaved(false);
  };

  const togglePosition = (key, position, currentlyAll, picked) => {
    if (currentlyAll) {
      updateField(key, { positions: EVENT_LEVEL_OPTIONS.filter((item) => item !== position) });
      return;
    }
    const next = picked.includes(position)
      ? picked.filter((item) => item !== position)
      : [...picked, position];
    const all = next.length === 0 || next.length === EVENT_LEVEL_OPTIONS.length;
    updateField(key, { positions: all ? 'all' : next });
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      const userId = (await getUserId(user)) || user?.id;
      const data = await saveFieldCollectionPolicy({
        requesterUserId: userId,
        requesterEmail: user?.email || user?.Email || null,
        fields,
        apiBaseUrl,
      });
      setFields(data?.fields || fields);
      setSaved(true);
    } catch (err) {
      setError(err?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-20">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
        <p className="text-xs font-medium text-gray-500">Loading field collection rules…</p>
      </div>
    );
  }

  const visibleFields = fields.filter((field) => !HIDDEN_ADMIN_FIELD_KEYS.has(field.key));

  return (
    <div className="mx-auto max-w-2xl px-4 py-5 space-y-4 pb-28">
      <div className="space-y-4">
        {visibleFields.map((field) => {
          const selection = positionsToSelection(field.positions);
          const inputValue = defaultInputValue(field);
          const showRecurrence = inputValue !== 'optional';

          return (
            <section
              key={field.key}
              className="rounded-2xl border border-gray-200/90 bg-white p-4 sm:p-5 space-y-4 shadow-sm transition-shadow hover:shadow-md"
            >
              <div className="border-b border-gray-100 pb-3">
                <h3 className="text-sm sm:text-base font-bold text-gray-900">{field.label}</h3>
              </div>

              <div className={`grid grid-cols-1 gap-3.5 ${showRecurrence ? 'sm:grid-cols-2' : ''}`}>
                <label className="block text-xs font-semibold text-gray-600">
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                    Input
                  </span>
                  <select
                    aria-label={`${field.label} Input`}
                    value={inputValue}
                    onChange={(e) => updateField(field.key, { input: e.target.value })}
                    className={SELECT_CLASS}
                  >
                    {INPUT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                {showRecurrence && (
                  <label className="block text-xs font-semibold text-gray-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Repeat className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                      Recurrence
                    </span>
                    <select
                      aria-label={`${field.label} Recurrence`}
                      value={defaultRecurrenceValue(field)}
                      onChange={(e) => updateField(field.key, { recurrence: e.target.value })}
                      className={SELECT_CLASS}
                    >
                      {RECURRENCE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              <div className="pt-1">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-gray-600">Positions</p>
                  <button
                    type="button"
                    className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 transition-colors cursor-pointer"
                    onClick={() => updateField(field.key, { positions: 'all' })}
                  >
                    All positions
                  </button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {EVENT_LEVEL_OPTIONS.map((position) => {
                    const on = selection.all || selection.picked.includes(position);
                    return (
                      <button
                        key={position}
                        type="button"
                        onClick={() => togglePosition(field.key, position, selection.all, selection.picked)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-semibold border transition-colors cursor-pointer ${
                          on
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-800 hover:bg-emerald-100/70'
                            : 'bg-white border-gray-200 text-gray-500 hover:border-gray-300 hover:text-gray-700'
                        } disabled:opacity-70`}
                      >
                        {position}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      ) : null}

      <div className="sticky bottom-4 z-20 pt-2">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || fields.length === 0}
          className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-sm font-bold shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save field rules
        </button>
      </div>

      {saved && (
        <div
          className="fixed inset-0 z-[10080] flex items-center justify-center bg-black/50 px-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="field-rules-saved-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h2 id="field-rules-saved-title" className="mt-3 text-lg font-bold text-gray-900">
              Field rules saved
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              The field rules are saved and will apply the next time a member opens the app.
            </p>
            <button
              type="button"
              onClick={() => setSaved(false)}
              className="mt-5 w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 py-3 text-sm font-bold text-white transition-colors cursor-pointer"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
