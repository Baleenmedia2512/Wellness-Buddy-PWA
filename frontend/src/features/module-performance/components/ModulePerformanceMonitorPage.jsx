import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Gauge, RefreshCw } from 'lucide-react';
import ReportsMemberSearch from '../../reports/components/ReportsMemberSearch';
import ReportDateRangeFilter from '../../../shared/components/common/ReportDateRangeFilter';
import { isFlagEnabled } from '../../../config/featureFlags';
import { readNumericDbUserId } from '../../../shared/services/numericDbUserId';
import { fetchModulePerformanceEvents } from '../services/modulePerformanceApi';
import {
  ACTION_LABELS,
  HOME_MODULE_KEY,
  HOME_TAKE_PHOTO_OPEN_CAMERA,
  MODULE_PERFORMANCE_FLAG,
  PERF_MONITOR_DATE_RANGES,
  buildPerfMonitorTimeBounds,
  formatDurationMs,
} from '../domain/modulePerformance.rules';

function resolveUserId(user) {
  return readNumericDbUserId(user);
}

export default function ModulePerformanceMonitorPage({
  user,
  userRole,
  teamSearchRefreshKey = 0,
}) {
  const viewerUserId = resolveUserId(user);
  const [selectedMember, setSelectedMember] = useState(null);
  const [dateRange, setDateRange] = useState('today');
  const [customStartDate, setCustomStartDate] = useState(null);
  const [customEndDate, setCustomEndDate] = useState(null);
  const [useCustomTime, setUseCustomTime] = useState(false);
  const [startTime, setStartTime] = useState('00:00');
  const [endTime, setEndTime] = useState('23:59');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [events, setEvents] = useState([]);
  const [summary, setSummary] = useState(null);

  const targetUserId = useMemo(() => {
    if (selectedMember && !selectedMember.isSelf) {
      return resolveUserId(selectedMember) || Number(selectedMember.userId);
    }
    return viewerUserId;
  }, [selectedMember, viewerUserId]);

  const bounds = useMemo(
    () => buildPerfMonitorTimeBounds({
      dateRange,
      customStartDate,
      customEndDate,
      useCustomTime,
      startTime,
      endTime,
    }),
    [dateRange, customStartDate, customEndDate, useCustomTime, startTime, endTime],
  );

  const load = useCallback(async () => {
    if (!isFlagEnabled(MODULE_PERFORMANCE_FLAG)) return;
    if (!viewerUserId || !targetUserId || !bounds) {
      setEvents([]);
      setSummary(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchModulePerformanceEvents({
        viewerUserId,
        userId: targetUserId,
        from: bounds.from,
        to: bounds.to,
        moduleKey: HOME_MODULE_KEY,
        actionKey: HOME_TAKE_PHOTO_OPEN_CAMERA,
        limit: 100,
      });
      setEvents(res?.data?.events || []);
      setSummary(res?.data?.summary || null);
    } catch (err) {
      setError(err?.message || 'Failed to load performance events');
      setEvents([]);
      setSummary(null);
    } finally {
      setLoading(false);
    }
  }, [viewerUserId, targetUserId, bounds]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isFlagEnabled(MODULE_PERFORMANCE_FLAG)) {
    return (
      <div className="mx-auto max-w-lg px-4 py-6">
        <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          Module Performance Monitor is not available right now.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-3 pb-8 pt-3">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold text-emerald-900">
            <Gauge className="h-5 w-5 text-emerald-700" aria-hidden />
            Module Performance Monitor
          </h1>
          <p className="mt-0.5 text-xs text-emerald-800/80">
            Response time per action — starting with Home Take Photo → camera open.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 disabled:opacity-50"
          aria-label="Refresh"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="mb-3 rounded-2xl border border-emerald-100 bg-white p-3 shadow-sm">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-800/70">
          Member
        </p>
        <ReportsMemberSearch
          user={user}
          userRole={userRole}
          selectedMember={selectedMember}
          onMemberSelect={setSelectedMember}
          refreshKey={teamSearchRefreshKey}
        />
      </div>

      <div className="mb-3 rounded-2xl border border-emerald-100 bg-white p-3 shadow-sm">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-800/70">
          Date filter
        </p>
        <ReportDateRangeFilter
          ranges={PERF_MONITOR_DATE_RANGES}
          dateRange={dateRange}
          onDateRangeChange={setDateRange}
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          onCustomDateSelect={(start, end) => {
            setCustomStartDate(start);
            setCustomEndDate(end);
            setDateRange('custom');
          }}
          variant="compact"
        />

        <div className="mt-3 border-t border-emerald-50 pt-3">
          <label className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
            <input
              type="checkbox"
              checked={useCustomTime}
              onChange={(e) => setUseCustomTime(e.target.checked)}
              className="h-4 w-4 rounded border-emerald-300 text-emerald-700 focus:ring-emerald-500"
            />
            Custom time range
          </label>
          {useCustomTime && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-xs text-emerald-800">
                From
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-emerald-200 px-2 py-1.5 text-sm"
                />
              </label>
              <label className="text-xs text-emerald-800">
                To
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-emerald-200 px-2 py-1.5 text-sm"
                />
              </label>
            </div>
          )}
        </div>
      </div>

      {summary && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { label: 'Samples', value: summary.count ?? 0 },
            { label: 'Avg', value: formatDurationMs(summary.avgMs) },
            { label: 'Min', value: formatDurationMs(summary.minMs) },
            { label: 'Max', value: formatDurationMs(summary.maxMs) },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-xl border border-emerald-100 bg-emerald-50/60 px-3 py-2 text-center"
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700/70">
                {card.label}
              </p>
              <p className="text-sm font-bold text-emerald-900">{card.value}</p>
            </div>
          ))}
        </div>
      )}

      {error && (
        <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {!bounds && dateRange === 'custom' && (
        <p className="mb-3 text-sm text-amber-800">
          Select a custom start and end date to load results.
        </p>
      )}

      <div className="overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm">
        <div className="border-b border-emerald-50 px-3 py-2">
          <p className="text-xs font-semibold text-emerald-900">
            {ACTION_LABELS[HOME_TAKE_PHOTO_OPEN_CAMERA]}
          </p>
        </div>
        {loading && events.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-slate-500">Loading…</p>
        ) : events.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-slate-500">
            No samples in this range yet. Open Home and tap Take Photo to record one.
          </p>
        ) : (
          <ul className="divide-y divide-emerald-50">
            {events.map((ev) => (
              <li key={ev.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-emerald-950">
                    {formatDurationMs(ev.durationMs)}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    {formatEventWhen(ev.createdAt)}
                    {ev.triggerSource === 'auto_open' ? ' · auto-open' : ' · tap'}
                    {ev.platform ? ` · ${ev.platform}` : ''}
                    {ev.status && ev.status !== 'ok' ? ` · ${ev.status}` : ''}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    durationTone(ev.durationMs)
                  }`}
                >
                  {ev.durationMs < 500 ? 'fast' : ev.durationMs < 1500 ? 'ok' : 'slow'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function formatEventWhen(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

function durationTone(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return 'bg-slate-100 text-slate-600';
  if (n < 500) return 'bg-emerald-100 text-emerald-800';
  if (n < 1500) return 'bg-amber-100 text-amber-800';
  return 'bg-red-100 text-red-800';
}
