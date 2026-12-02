/**
 * Admin Config — who must fill each profile field, and on what schedule.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, Save } from 'lucide-react';
import { getUserId } from '../../../shared/services/userIdentity';
import { EVENT_LEVEL_OPTIONS } from '../../user/domain/eventProfilePrefs';
import {
  fetchFieldCollectionPolicy,
  saveFieldCollectionPolicy,
} from '../services/fieldCollection.api';

const HIDDEN_ADMIN_FIELD_KEYS = new Set(['photoLeft', 'photoCentre', 'photoRight']);

function parseBoundedInt(raw, min, max) {
  if (raw === '' || raw == null) return null;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, n));
}

function minMustFillDays(askEveryDays, maxSkips) {
  const every = parseBoundedInt(askEveryDays, 1, 365);
  const skips = parseBoundedInt(maxSkips, 0, 30);
  if (every == null || skips == null) return null;
  return Math.min(365, every * (skips + 1));
}

function enforceGoldenSchedule(field) {
  if (field.phase !== 'scheduled') return field;
  const every = parseBoundedInt(field.askEveryDays, 1, 365) ?? 1;
  const skips = parseBoundedInt(field.maxSkips, 0, 30) ?? 0;
  const minDays = Math.min(365, every * (skips + 1));
  const currentMustFill = parseBoundedInt(field.mustFillWithinDays, 1, 365);
  return {
    ...field,
    askEveryDays: every,
    maxSkips: skips,
    mustFillWithinDays: currentMustFill == null || currentMustFill < minDays
      ? minDays
      : currentMustFill,
  };
}

function positionsToSelection(positions) {
  if (positions === 'all' || !Array.isArray(positions)) {
    return { all: true, picked: [...EVENT_LEVEL_OPTIONS] };
  }
  return { all: false, picked: positions };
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
    const normalizedFields = fields.map(enforceGoldenSchedule);
    setFields(normalizedFields);
    try {
      const userId = (await getUserId(user)) || user?.id;
      const data = await saveFieldCollectionPolicy({
        requesterUserId: userId,
        requesterEmail: user?.email || user?.Email || null,
        fields: normalizedFields,
        apiBaseUrl,
      });
      setFields(data?.fields || normalizedFields);
      setSaved(true);
    } catch (err) {
      setError(err?.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-4 space-y-3 pb-24">
      <p className="text-xs text-gray-600 leading-relaxed">
        Introduce a field without mandating it. Choose Not required yet until you are ready.
        Required while entering and Ask later are the mandate. Ask later is where you set days, skips, and must-fill.
      </p>
      {fields
        .filter((field) => !HIDDEN_ADMIN_FIELD_KEYS.has(field.key))
        .map((field) => {
          const selection = positionsToSelection(field.positions);
          return (
            <section key={field.key} className="rounded-2xl border border-gray-200 bg-white p-3 space-y-2 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-gray-900">{field.label}</h2>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[11px] font-semibold text-gray-500">
                  Who
                  <select
                    value={field.audience}
                    onChange={(e) => updateField(field.key, { audience: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                  >
                    <option value="both">Customer and Sponsor</option>
                    <option value="member">Customer only</option>
                    <option value="coach">Sponsor only</option>
                  </select>
                </label>
                <label className="text-[11px] font-semibold text-gray-500">
                  When
                  <select
                    value={field.phase}
                    onChange={(e) => {
                      const phase = e.target.value;
                      const patch = { phase };
                      if (phase === 'scheduled' && field.askEveryDays == null) {
                        patch.askEveryDays = 1;
                        patch.maxSkips = 2;
                        patch.mustFillWithinDays = 3;
                      }
                      updateField(field.key, patch);
                    }}
                    className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm text-gray-800"
                  >
                    <option value="profile">Not required yet</option>
                    <option value="entry">Required while entering</option>
                    <option value="scheduled">Ask later — mandate</option>
                  </select>
                  <p className="mt-1 text-[10px] font-normal leading-snug text-gray-400">
                    {field.phase === 'profile'
                      ? 'On the profile only. Members are not stopped. Switch this when you are ready to mandate it.'
                      : field.phase === 'entry'
                        ? 'Mandated now. The member cannot continue until this is filled.'
                        : 'Mandate on a schedule. Every (days) is days after onboarding before the first ask (1 or more; 0 is not allowed). Then set skips and the must-fill day.'}
                  </p>
                </label>
              </div>
              {field.phase === 'scheduled' && (() => {
                const minDays = minMustFillDays(field.askEveryDays, field.maxSkips);
                const parsedMustFill = parseBoundedInt(field.mustFillWithinDays, 1, 365);
                const belowGoldenMin = minDays != null && parsedMustFill != null && parsedMustFill < minDays;
                return (
                  <div className="space-y-1">
                    <div className="grid grid-cols-3 gap-2">
                      <label className="text-[11px] font-semibold text-gray-500">
                        Every (days)
                        <input
                          inputMode="numeric"
                          min={1}
                          value={field.askEveryDays ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === '') {
                              updateField(field.key, { askEveryDays: '' });
                              return;
                            }
                            const n = parseInt(raw, 10);
                            const nextEvery = Number.isFinite(n) && n < 1 ? 1 : raw;
                            const nextMin = minMustFillDays(nextEvery, field.maxSkips);
                            const patch = { askEveryDays: nextEvery };
                            if (nextMin != null && (parsedMustFill == null || parsedMustFill < nextMin)) {
                              patch.mustFillWithinDays = nextMin;
                            }
                            updateField(field.key, patch);
                          }}
                          onBlur={() => updateField(field.key, enforceGoldenSchedule(field))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-gray-500">
                        Skips
                        <input
                          inputMode="numeric"
                          min={0}
                          value={field.maxSkips ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const nextMin = minMustFillDays(field.askEveryDays, raw);
                            const patch = { maxSkips: raw };
                            if (nextMin != null && (parsedMustFill == null || parsedMustFill < nextMin)) {
                              patch.mustFillWithinDays = nextMin;
                            }
                            updateField(field.key, patch);
                          }}
                          onBlur={() => updateField(field.key, enforceGoldenSchedule(field))}
                          className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm"
                        />
                      </label>
                      <label className="text-[11px] font-semibold text-gray-500">
                        Must fill (days)
                        <input
                          inputMode="numeric"
                          min={minDays || 1}
                          value={field.mustFillWithinDays ?? ''}
                          onChange={(e) => updateField(field.key, { mustFillWithinDays: e.target.value })}
                          onBlur={() => updateField(field.key, enforceGoldenSchedule(field))}
                          className={`mt-1 w-full rounded-lg border px-2 py-2 text-sm ${
                            belowGoldenMin ? 'border-amber-400 bg-amber-50' : 'border-gray-200'
                          }`}
                        />
                      </label>
                    </div>
                    {belowGoldenMin && (
                      <p className="text-[11px] text-amber-700">
                        Minimum Must fill is {minDays} days (Every × (Skips + 1)) so all skips can be used. It will adjust to {minDays} on save.
                      </p>
                    )}
                  </div>
                );
              })()}
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold text-gray-500">Positions</p>
                  <button
                    type="button"
                    className="text-[11px] font-semibold text-emerald-700"
                    onClick={() => updateField(field.key, { positions: 'all' })}
                  >
                    All positions
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {EVENT_LEVEL_OPTIONS.map((position) => {
                    const on = selection.all || selection.picked.includes(position);
                    return (
                      <button
                        key={position}
                        type="button"
                        onClick={() => togglePosition(field.key, position, selection.all, selection.picked)}
                        className={`rounded-full px-2 py-1 text-[10px] font-semibold border ${on
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-800'
                            : 'bg-white border-gray-200 text-gray-500'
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
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <button
        type="button"
        onClick={handleSave}
        disabled={saving || fields.length === 0}
        className="w-full py-3 rounded-xl bg-emerald-600 text-white font-bold flex items-center justify-center gap-2 disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
        Save field rules
      </button>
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
              className="mt-5 w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white"
            >
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
