/**
 * Reports → Gauges — one named card per downline member with their own
 * Invites / Day 1–3 / Registered for each day of a Mon–Sun week (read only).
 * Direct downline by default; Full Team on demand; search narrows by name.
 * Members who entered numbers this week come first. Pages load 10 at a time.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import { getDbUserId } from '../../../shared/services/sessionStorage';
import { fetchGaugesTeamReport } from '../services/gaugesReportApi.js';
import ReportSearchBar from './ReportSearchBar';
import {
  GAUGE_COLUMNS,
  formatGaugeDayLabel,
  formatGaugeWeekRange,
  shiftYmd,
} from '../../gauges/domain/gauges.rules.js';

const SEARCH_DEBOUNCE_MS = 350;

const SCOPES = [
  { id: 'mine', label: 'Mine' },
  { id: 'direct', label: 'Direct' },
  { id: 'full', label: 'Full Team' },
];

const CHIP = (active) => `flex-shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-medium border transition-all ${
  active
    ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
}`;

function DayTable({ days }) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <table className="w-full table-fixed border-collapse text-center text-xs">
        <colgroup>
          <col style={{ width: '22%' }} />
          {GAUGE_COLUMNS.map(({ key }) => <col key={key} style={{ width: '15.6%' }} />)}
        </colgroup>
        <thead>
          <tr className="bg-green-600 text-white">
            <th scope="col" className="px-1 py-2 text-left font-semibold">Date</th>
            {GAUGE_COLUMNS.map(({ key, label }) => (
              <th key={key} scope="col" className="px-0 py-2 text-[10px] font-semibold leading-tight">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr
              key={day.date}
              className={`border-t border-gray-100 ${day.isToday ? 'bg-green-50' : ''}`}
            >
              <th scope="row" className="px-1 py-1.5 text-left font-medium text-gray-700">
                <span className="block leading-tight">{formatGaugeDayLabel(day.date)}</span>
                {day.isToday ? <span className="text-[10px] font-semibold text-green-700">Today</span> : null}
              </th>
              {GAUGE_COLUMNS.map(({ key }) => (
                <td key={key} className="px-0.5 py-1">
                  <div
                    className={`flex h-9 w-full items-center justify-center rounded-md border text-sm ${
                      day.future
                        ? 'border-dashed border-gray-200 bg-gray-50 text-gray-300'
                        : 'border-gray-200 bg-gray-50 text-gray-800'
                    }`}
                  >
                    {day.future ? '' : (day.values?.[key] ?? '–')}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function GaugesTeamReport({
  user,
  tabVisitKey = 0,
  isActive = true,
  embeddedStickyClass = 'sticky top-[6.5rem] z-20',
  onRefreshRegister,
}) {
  const coachId = user?.id ?? user?.UserId ?? getDbUserId() ?? null;
  const [weekStart, setWeekStart] = useState(null);
  const [scope, setScope] = useState('direct');
  const [searchQuery, setSearchQuery] = useState('');
  const [search, setSearch] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestIdRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchQuery.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const fetchPage = useCallback(async (page) => {
    if (!coachId) return;
    const requestId = ++requestIdRef.current;
    if (page === 1) setLoading(true);
    else setLoadingMore(true);
    setError('');
    try {
      const data = await fetchGaugesTeamReport({ coachId, weekStart, scope, search, page });
      if (requestId !== requestIdRef.current) return;
      setReport((prev) => (page === 1 || !prev
        ? data
        : { ...data, members: [...prev.members, ...(data?.members || [])] }));
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      console.warn('[Reports/Gauges] load failed', err?.message || err);
      setError('Gauges report could not load. Check your connection and try again.');
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, [coachId, weekStart, scope, search]);

  const load = useCallback(() => fetchPage(1), [fetchPage]);

  useEffect(() => {
    if (isActive) void load();
  }, [isActive, load, tabVisitKey]);

  useEffect(() => {
    if (typeof onRefreshRegister !== 'function') return;
    onRefreshRegister({ refresh: load, refreshing: loading });
  }, [onRefreshRegister, load, loading]);

  const counts = report?.counts || { mine: 1, direct: 0, full: 0, matched: 0 };
  const searching = Boolean(search);

  return (
    <div className="min-h-full bg-gray-50 flex flex-col">
      <div className={`${embeddedStickyClass} bg-white border-b border-gray-200`}>
        <div className="max-w-6xl mx-auto w-full px-3 sm:px-4 py-2.5 space-y-2">
          <div className="flex items-center gap-1.5" role="group" aria-label="Team scope">
            {SCOPES.map(({ id, label }) => (
              <TouchFeedbackButton
                key={id}
                onClick={() => setScope(id)}
                className={CHIP(scope === id)}
                ariaLabel={label}
              >
                {label} ({counts[id] ?? 0})
              </TouchFeedbackButton>
            ))}
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto w-full px-3 sm:px-4 py-3 space-y-3">
        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <p>{error}</p>
            <button type="button" onClick={load} className="mt-2 font-semibold underline">Try again</button>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-100 bg-white px-3 py-2.5 shadow-sm">
          <TouchFeedbackButton
            onClick={() => report && setWeekStart(shiftYmd(report.weekStart, -7))}
            disabled={!report || loading}
            className="p-2 rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
            ariaLabel="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </TouchFeedbackButton>
          <div className="text-center min-w-0">
            <p className="text-[11px] font-medium text-gray-500">
              {report && !report.hasNextWeek ? 'This week' : 'Week'}
            </p>
            <p className="text-sm font-bold text-teal-800">
              {report ? formatGaugeWeekRange(report.weekStart, report.weekEnd) : '…'}
            </p>
          </div>
          <TouchFeedbackButton
            onClick={() => report?.hasNextWeek && setWeekStart(shiftYmd(report.weekStart, 7))}
            disabled={!report?.hasNextWeek || loading}
            className="p-2 rounded-full border border-gray-200 bg-white text-gray-700 disabled:opacity-40"
            ariaLabel="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </TouchFeedbackButton>
        </div>

        <ReportSearchBar value={searchQuery} onChange={setSearchQuery} />

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-2 text-xs text-gray-500" role="status">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            <span>Loading team numbers… the first load can take a few seconds.</span>
          </div>
        ) : null}

        <div className={`space-y-3 transition-opacity ${loading && report ? 'opacity-40' : ''}`}>
        {report && report.totalMembers === 0 ? (
          <p className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-center text-sm text-gray-500">
            {searching ? 'No member matches your search.' : 'No downline members in this view.'}
            {searching && scope !== 'full' ? ' Try Full Team.' : ''}
          </p>
        ) : null}

        {report?.members?.map((member) => (
          <section key={member.userId} className="space-y-1.5" aria-label={`${member.userName} Gauges`}>
            <h2 className="px-1 text-sm font-bold text-gray-800 truncate">{member.userName}</h2>
            <DayTable days={member.days} />
          </section>
        ))}

        {report?.hasNextPage ? (
          <TouchFeedbackButton
            onClick={() => fetchPage((report.page || 1) + 1)}
            disabled={loadingMore || loading}
            className="w-full rounded-xl border border-teal-200 bg-white py-2.5 text-sm font-semibold text-teal-800 disabled:opacity-50"
            ariaLabel="Load more members"
          >
            {loadingMore
              ? 'Loading…'
              : `Load more (${report.members.length} of ${report.totalMembers})`}
          </TouchFeedbackButton>
        ) : null}
        </div>
      </div>
    </div>
  );
}
