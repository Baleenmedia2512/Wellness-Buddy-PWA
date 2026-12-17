import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  RefreshCw, Download, Share2, Eye,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import PhoneContactActions from '../../../shared/components/PhoneContactActions.jsx';
import { ACTIVITY_REPORT_DATE_RANGES, formatCustomRangeLabel } from '../../../shared/domain/reportDateRanges';
import { fetchHasTeamMembers, invalidateHasTeamMembersCache } from '../../team/services/teamSearchService';
import { TEAM_SCOPES, TEAM_SCOPE_OPTIONS } from '../../reports/utils/reportFilters';
import {
  formatActivityReportLevel,
  formatActivityReportMemberType,
  formatActivityReportTime,
} from '../utils/activityReportShareText';
import {
  ACTIVITY_REPORT_SHARE_CARD_WIDTH,
  buildActivityReportShareImageModel,
  getActivityReportShareCardHeight,
  waitForActivityReportShareCard,
} from '../utils/activityReportShareImage';
import ActivityReportShareCard from './ActivityReportShareCard';
import {
  captureAndShare,
  composeBrandedShareCaption,
} from '../../../shared/utils/shareUtils.js';
import { enrichActivityReportWeightDeltas } from '../utils/activityReportWeightDelta';
import {
  ACTIVITY_REPORT_ATTENDANCE,
  activeActivityReportTableFilters,
  activityReportCategoryCounts,
  activityReportFilterQuery,
  emptyActivityReportFilterOptions,
  emptyActivityReportTableFilterValues,
  formatActivityReportAttendance,
  normalizeActivityReportTableFilters,
  removeActivityReportFilterValue,
  serializeActivityReportTableFilters,
} from '../utils/activityReportTableFilters';
import { canManageActivityReportHiddenUsers } from '../utils/activityReportHiddenUsers';
import {
  hideActivityReportUser,
  listActivityReportHiddenUsers,
} from '../services/activityReportHiddenUsers.api';
import { listActivityReportLabels } from '../services/activityReportLabels.api';
import {
  ACTIVITY_REPORT_NO_LABEL_VALUE,
} from '../domain/activityReportLabels.rules';
import { isFlagEnabled } from '../../../config/featureFlags';
import ActivityReportTableFiltersSheet from './ActivityReportTableFiltersSheet';
import ActivityReportFiltersBar from './ActivityReportFiltersBar';
import ActivityReportAttendanceQrModal from './ActivityReportAttendanceQrModal';
import ActivityReportHiddenUsersModal from './ActivityReportHiddenUsersModal';
import ActivityReportHideUserMenu from './ActivityReportHideUserMenu';
import ActivityReportLabelManagerModal from './ActivityReportLabelManagerModal';
import ActivityReportMemberNameCell from './ActivityReportMemberNameCell';
import TeamMemberProfileModal from '../../../shared/components/TeamMemberProfileModal';
import { formatWeightDeltaAmount } from '../../../shared/utils/weightDelta';
import { computeWeightDiff } from '../../weight/services/weightFormService';

const DEFAULT_PAGE_SIZE = 10;
const SEARCH_DEBOUNCE_MS = 300;

function mapRoleForApi(userRole) {
  const n = String(userRole || 'member').toLowerCase();
  if (n === 'admin' || n === 'developer') return 'admin';
  if (n === 'coach' || n === 'upline') return 'coach';
  return 'member';
}

function isBootstrapUnsupportedResponse(data) {
  const msg = String(data?.message || '').toLowerCase();
  return msg.includes('activitytype') || msg.includes('bootstrap');
}

function emptyPagination(page = 1, pageSize = DEFAULT_PAGE_SIZE) {
  return {
    totalRecords: 0,
    totalPages: 0,
    currentPage: page,
    pageSize,
    hasNextPage: false,
    hasPreviousPage: false,
  };
}

// Activity type metadata
const ACTIVITY_TYPES = [
  { id: 'attendance', label: 'Active' },
  { id: 'weight', label: 'Weight' },
  { id: 'education', label: 'Education' },
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'water', label: 'Water' },
  { id: 'calories', label: 'Exercise' },
];

/** Returns '—' for null, undefined, empty string, or the literal string "N/A" */
const display = (val) => (!val || val === 'N/A') ? '—' : val;

/** Green ↓ when weight dropped vs prior log; red ↑ when it rose. */
function ActivityReportWeightCell({ weight, previousWeight }) {
  const diff = computeWeightDiff(weight, previousWeight);
  const diffLabel = diff ? formatWeightDeltaAmount(diff.abs) : '';
  return (
    <td className="px-4 py-3 text-sm font-semibold text-blue-600 whitespace-nowrap">
      <span className="inline-flex items-center gap-1">
        <span>{weight}</span>
        {diff && diffLabel ? (
          <span
            className={`inline-flex items-center gap-0.5 text-xs font-semibold ${diff.gained ? 'text-red-500' : 'text-green-500'}`}
            title={`${diff.gained ? '+' : '−'}${diffLabel}`}
            aria-label={`${diff.gained ? 'Weight increased' : 'Weight reduced'} by ${diffLabel}`}
          >
            <span>{diff.arrow}</span>
            <span>{diffLabel}</span>
          </span>
        ) : null}
      </span>
    </td>
  );
}

// Main Component
const ActivityReport = ({ user, userRole, apiBaseUrl, onBack, tabVisitKey = 0, teamSearchRefreshKey = 0 }) => {
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareCardModel, setShareCardModel] = useState(null);
  const shareCardRef = useRef(null);
  const [error, setError] = useState('');
  const [dateRange, setDateRange] = useState('today');
  const [customStartDate, setCustomStartDate] = useState(null);
  const [customEndDate, setCustomEndDate] = useState(null);
  const [summary, setSummary] = useState(null);
  const [notPostedSummary, setNotPostedSummary] = useState(null);
  const [selectedActivity, setSelectedActivity] = useState('education');
  const [detailRecords, setDetailRecords] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [tableFilters, setTableFilters] = useState(() => emptyActivityReportTableFilterValues());
  const [availableFilters, setAvailableFilters] = useState(() => emptyActivityReportFilterOptions());
  const [sortColumn, setSortColumn] = useState('time');
  const [sortDirection, setSortDirection] = useState('asc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pagination, setPagination] = useState(() => emptyPagination());
  const itemsPerPage = DEFAULT_PAGE_SIZE;

  // Member summary state kept for legacy fallback responses (not rendered in UI).
  const [memberSummaries, setMemberSummaries] = useState([]);
  const [memberStats, setMemberStats] = useState(null);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [effectiveRole, setEffectiveRole] = useState(() => mapRoleForApi(userRole));
  const [roleReady, setRoleReady] = useState(() => mapRoleForApi(userRole) !== 'member');
  const labelsEnabled = isFlagEnabled('ff.activity-report-labels');
  const [teamScope, setTeamScope] = useState(TEAM_SCOPES.DIRECT);
  const [teamScopeCounts, setTeamScopeCounts] = useState(null);
  const [showTeamScope, setShowTeamScope] = useState(false);
  const [labels, setLabels] = useState([]);
  const [selectedLabelId, setSelectedLabelId] = useState(ACTIVITY_REPORT_NO_LABEL_VALUE);
  const [labelManagerOpen, setLabelManagerOpen] = useState(false);
  const [labelManagerMode, setLabelManagerMode] = useState('create');
  const [editingLabelId, setEditingLabelId] = useState(null);
  const [attendanceStatus, setAttendanceStatus] = useState(ACTIVITY_REPORT_ATTENDANCE.POSTED);
  const [showReportDatePicker, setShowReportDatePicker] = useState(false);
  const [showTableFiltersSheet, setShowTableFiltersSheet] = useState(false);
  const [showAttendanceQrModal, setShowAttendanceQrModal] = useState(false);
  const [showHiddenUsersModal, setShowHiddenUsersModal] = useState(false);
  const [hideMenu, setHideMenu] = useState(null);
  const [hideBusy, setHideBusy] = useState(false);
  const [profileUserId, setProfileUserId] = useState(null);
  /** Unhide button only when at least one team member is currently hidden. */
  const [hiddenCount, setHiddenCount] = useState(0);
  const fetchAbortRef = useRef(null);
  const fetchGenerationRef = useRef(0);
  const loadReportRef = useRef(null);
  const fetchDetailsRef = useRef(null);
  const selectedActivityRef = useRef(selectedActivity);
  const inFlightKeyRef = useRef('');
  /** @type {React.MutableRefObject<Map<string, { records: Array, pagination: object }>>} */
  const detailCacheRef = useRef(new Map());
  selectedActivityRef.current = selectedActivity;

  const formatDateForApi = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  // Debounce search so typing does not fire a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setCurrentPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const tableFiltersKey = serializeActivityReportTableFilters(tableFilters);

  const detailCacheKey = useCallback((activityType, page, search, sort, sortDir, filters, attendance) => (
    [
      teamScope,
      selectedLabelId || '',
      dateRange,
      customStartDate ? formatDateForApi(customStartDate) : '',
      customEndDate ? formatDateForApi(customEndDate) : '',
      activityType || '',
      String(page || 1),
      String(itemsPerPage),
      search || '',
      serializeActivityReportTableFilters(filters),
      sort || 'date',
      sortDir || 'desc',
      attendance || attendanceStatus,
    ].join('|')
  ), [teamScope, selectedLabelId, dateRange, customStartDate, customEndDate, itemsPerPage, attendanceStatus]);

  // Resolve coach role once before the first report fetch (avoids duplicate bootstrap calls).
  useEffect(() => {
    let cancelled = false;
    const baseRole = mapRoleForApi(userRole);
    if (baseRole !== 'member' || !user?.id) {
      setEffectiveRole(baseRole);
      setRoleReady(true);
      return undefined;
    }
    setRoleReady(false);
    if (teamSearchRefreshKey > 0) {
      invalidateHasTeamMembersCache(user.id);
    }
    fetchHasTeamMembers(user.id)
      .then((hasTeam) => {
        if (!cancelled) {
          setEffectiveRole(hasTeam ? 'coach' : 'member');
          setRoleReady(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setEffectiveRole('member');
          setRoleReady(true);
        }
      });
    return () => { cancelled = true; };
  }, [user?.id, userRole, teamSearchRefreshKey]);

  const buildReportParams = useCallback((activityType, extra = {}) => {
    const params = new URLSearchParams({
      userId: String(user.id),
      activityType,
      dateRange,
      role: effectiveRole,
      teamScope,
      attendanceStatus,
    });
    if (labelsEnabled && selectedLabelId) {
      params.set('labelId', String(selectedLabelId));
    }
    Object.entries(extra).forEach(([key, value]) => {
      if (value != null && value !== '') params.set(key, String(value));
    });
    if (dateRange === 'custom' && customStartDate && customEndDate) {
      params.set('startDate', formatDateForApi(customStartDate));
      params.set('endDate', formatDateForApi(customEndDate));
    }
    return params;
  }, [
    user?.id,
    effectiveRole,
    dateRange,
    customStartDate,
    customEndDate,
    teamScope,
    attendanceStatus,
    labelsEnabled,
    selectedLabelId,
  ]);

  const refreshLabels = useCallback(async () => {
    if (!labelsEnabled || !user?.id) {
      setLabels([]);
      return;
    }
    try {
      const data = await listActivityReportLabels(user.id);
      setLabels(Array.isArray(data.labels) ? data.labels : []);
    } catch {
      setLabels([]);
    }
  }, [labelsEnabled, user?.id]);

  useEffect(() => {
    void refreshLabels();
  }, [refreshLabels, tabVisitKey]);

  // Labels UI drops Mine — migrate any leftover Mine selection to Direct.
  useEffect(() => {
    if (labelsEnabled && teamScope === TEAM_SCOPES.MINE) {
      setTeamScope(TEAM_SCOPES.DIRECT);
    }
  }, [labelsEnabled, teamScope]);

  const applyReportMeta = useCallback((data) => {
    if (data.teamScopeCounts) {
      setTeamScopeCounts(data.teamScopeCounts);
      setShowTeamScope(Boolean(data.teamScopeCounts.hasTeam));
    }
  }, []);

  const applyPaginationMeta = useCallback((data, fallbackPage = 1) => {
    if (data?.pagination) {
      setPagination(data.pagination);
      if (data.pagination.currentPage) {
        setCurrentPage(data.pagination.currentPage);
      }
      return;
    }
    const records = Array.isArray(data?.records) ? data.records : [];
    setPagination({
      totalRecords: records.length,
      totalPages: records.length > 0 ? 1 : 0,
      currentPage: fallbackPage,
      pageSize: itemsPerPage,
      hasNextPage: false,
      hasPreviousPage: false,
    });
  }, [itemsPerPage]);

  const activeScopeLabel = useMemo(() => {
    const option = TEAM_SCOPE_OPTIONS.find((o) => o.value === teamScope);
    if (!option || teamScope === TEAM_SCOPES.MINE) return '';
    const count = teamScopeCounts?.[teamScope] ?? 0;
    return `${option.label} (${count})`;
  }, [teamScope, teamScopeCounts]);

  const activeDateLabel = useMemo(() => {
    const preset = ACTIVITY_REPORT_DATE_RANGES.find((r) => r.value === dateRange);
    if (dateRange === 'custom') {
      return formatCustomRangeLabel(customStartDate, customEndDate);
    }
    return preset?.label || 'Today';
  }, [dateRange, customStartDate, customEndDate]);

  const paginationQuery = useCallback((page = currentPage, overrides = {}) => {
    const filters = overrides.tableFilters ?? tableFilters;
    return {
      page: overrides.page ?? page,
      limit: overrides.limit ?? itemsPerPage,
      search: overrides.search ?? debouncedSearch,
      sort: overrides.sort ?? sortColumn,
      sortDir: overrides.sortDir ?? sortDirection,
      ...activityReportFilterQuery(filters),
      ...(overrides.exportAll ? { exportAll: '1' } : {}),
    };
  }, [currentPage, itemsPerPage, debouncedSearch, sortColumn, sortDirection, tableFilters]);

  const fetchLegacyReportBundle = useCallback(async (detailActivity = 'education') => {
    // Parallelize independent report GETs — previously sequential waterfalls (~3× RTT)
    const pageParams = paginationQuery(1);
    const [summaryRes, memberRes, detailRes] = await Promise.all([
      fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams('summary')}`,
        { cache: 'no-store' },
      ),
      fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams('member-summary')}`,
        { cache: 'no-store' },
      ),
      fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams(detailActivity, pageParams)}`,
        { cache: 'no-store' },
      ),
    ]);
    const [summaryData, memberData, detailData] = await Promise.all([
      summaryRes.json(),
      memberRes.json(),
      detailRes.json(),
    ]);
    if (!summaryRes.ok || !summaryData.success) {
      throw new Error(summaryData.message || 'Failed to fetch activity summary');
    }
    if (!memberRes.ok || !memberData.success) {
      throw new Error(memberData.message || 'Failed to fetch member summaries');
    }
    if (!detailRes.ok || !detailData.success) {
      throw new Error(detailData.message || 'Failed to fetch activity details');
    }

    setSummary(summaryData.summary || null);
    setNotPostedSummary(summaryData.notPostedSummary || null);
    applyReportMeta(summaryData);
    setMemberSummaries(memberData.members || []);
    setMemberStats(memberData.stats || null);
    const records = enrichActivityReportWeightDeltas(detailData.records || []);
    setDetailRecords(records);
    applyPaginationMeta(detailData, 1);
    detailCacheRef.current.set(
      detailCacheKey(
        detailActivity, 1, pageParams.search, pageParams.sort, pageParams.sortDir, tableFilters, attendanceStatus,
      ),
      { records, pagination: detailData.pagination || emptyPagination(1) },
    );
  }, [apiBaseUrl, buildReportParams, applyReportMeta, applyPaginationMeta, paginationQuery, detailCacheKey, tableFilters, attendanceStatus]);

  const fetchDetails = useCallback(async (activityType, {
    signal,
    page = 1,
    search = debouncedSearch,
    sort = sortColumn,
    sortDir = sortDirection,
    filters = tableFilters,
    attendance = attendanceStatus,
  } = {}) => {
    if (!user?.id || !apiBaseUrl || !activityType) return;
    if (dateRange === 'custom' && (!customStartDate || !customEndDate)) return;

    const cacheKey = detailCacheKey(activityType, page, search, sort, sortDir, filters, attendance);
    if (detailCacheRef.current.has(cacheKey)) {
      const cached = detailCacheRef.current.get(cacheKey);
      setDetailRecords(cached.records || []);
      setPagination(cached.pagination || emptyPagination(page));
      setCurrentPage(cached.pagination?.currentPage || page);
      setDetailLoading(false);
      setError('');
      return;
    }

    // Prevent duplicate in-flight requests for the same page key.
    if (inFlightKeyRef.current === cacheKey) return;
    inFlightKeyRef.current = cacheKey;

    setDetailLoading(true);
    setError('');

    try {
      const response = await fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams(activityType, {
          page,
          limit: itemsPerPage,
          search,
          sort,
          sortDir,
          attendanceStatus: attendance,
          ...activityReportFilterQuery(filters),
        })}`,
        { cache: 'no-store', signal },
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Failed to fetch activity details');
      }

      const records = enrichActivityReportWeightDeltas(data.records || []);
      const pageMeta = data.pagination || emptyPagination(page);
      if (data.teamScopeCounts && typeof data.teamScopeCounts === 'object') {
        setTeamScopeCounts(data.teamScopeCounts);
      }
      if (data.availableFilters && typeof data.availableFilters === 'object') {
        setAvailableFilters({
          ...emptyActivityReportFilterOptions(),
          ...data.availableFilters,
        });
      } else if (Array.isArray(data.availableClubs)) {
        setAvailableFilters((prev) => ({
          ...emptyActivityReportFilterOptions(),
          ...prev,
          clubName: data.availableClubs,
        }));
      }
      detailCacheRef.current.set(cacheKey, { records, pagination: pageMeta });
      setDetailRecords(records);
      setPagination(pageMeta);
      setCurrentPage(pageMeta.currentPage || page);
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Failed to load activity details');
    } finally {
      if (inFlightKeyRef.current === cacheKey) {
        inFlightKeyRef.current = '';
      }
      setDetailLoading(false);
    }
  }, [
    user?.id,
    apiBaseUrl,
    dateRange,
    customStartDate,
    customEndDate,
    buildReportParams,
    detailCacheKey,
    debouncedSearch,
    sortColumn,
    sortDirection,
    tableFilters,
    attendanceStatus,
    itemsPerPage,
  ]);

  /** Phase 1 + 2 in parallel: summary pills (no records) + first table page (one activity). */
  const loadReport = useCallback(async (detailActivity = 'education', { signal } = {}) => {
    if (!user?.id || !apiBaseUrl) return;
    if (dateRange === 'custom' && (!customStartDate || !customEndDate)) return;

    setSummaryLoading(true);
    setDetailLoading(true);
    setError('');
    detailCacheRef.current.clear();
    inFlightKeyRef.current = '';

    const activity = detailActivity || 'education';
    const pageParams = paginationQuery(1);

    try {
      // Summary bootstrap skips record enrichment; detail hits only one activity table.
      // Table can paint as soon as detail returns — often before pills finish.
      const bootstrapPromise = (async () => {
        const response = await fetch(
          `${apiBaseUrl}/api/activity/report?${buildReportParams('bootstrap', {
            detailActivity: activity,
            includeRecords: '0',
          })}`,
          { cache: 'no-store', signal },
        );
        const data = await response.json();

        if (response.status === 400 && isBootstrapUnsupportedResponse(data)) {
          return { kind: 'legacy' };
        }
        if (!response.ok || !data.success) {
          throw new Error(data.message || 'Failed to load activity report');
        }
        return { kind: 'ok', data };
      })();

      const detailPromise = fetchDetails(activity, {
        signal,
        page: 1,
        search: pageParams.search,
        sort: pageParams.sort,
        sortDir: pageParams.sortDir,
      });

      const bootstrapResult = await bootstrapPromise;

      if (bootstrapResult.kind === 'legacy') {
        await fetchLegacyReportBundle(activity);
        setSummaryLoading(false);
        setDetailLoading(false);
        return;
      }

      setSummary(bootstrapResult.data.summary || null);
      setNotPostedSummary(bootstrapResult.data.notPostedSummary || null);
      applyReportMeta(bootstrapResult.data);
      setMemberSummaries(bootstrapResult.data.members || []);
      setMemberStats(bootstrapResult.data.stats || null);
      setSummaryLoading(false);

      await detailPromise;
    } catch (err) {
      if (err.name === 'AbortError') return;
      setError(err.message || 'Failed to load activity report');
      setSummaryLoading(false);
      setDetailLoading(false);
    }
  }, [
    user?.id,
    apiBaseUrl,
    dateRange,
    customStartDate,
    customEndDate,
    buildReportParams,
    fetchLegacyReportBundle,
    applyReportMeta,
    paginationQuery,
    fetchDetails,
  ]);

  loadReportRef.current = loadReport;
  fetchDetailsRef.current = fetchDetails;

  // Fetch only when this page is open (component mounted) and role is resolved.
  // Refs keep loadReport/selectedActivity out of deps so callback identity churn
  // (and React Strict Mode) cannot fire duplicate bootstraps.
  useEffect(() => {
    if (!roleReady || !user?.id || !apiBaseUrl) return undefined;
    if (dateRange === 'custom' && (!customStartDate || !customEndDate)) return undefined;

    const controller = new AbortController();
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = controller;
    const generation = fetchGenerationRef.current + 1;
    fetchGenerationRef.current = generation;

    const timer = setTimeout(() => {
      const run = loadReportRef.current;
      if (typeof run !== 'function') return;
      run(selectedActivityRef.current || 'education', { signal: controller.signal }).finally(() => {
        if (fetchGenerationRef.current !== generation) return;
      });
    }, 120);

    return () => {
      clearTimeout(timer);
      controller.abort();
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
    };
  }, [
    roleReady,
    tabVisitKey,
    teamScope,
    selectedLabelId,
    dateRange,
    customStartDate,
    customEndDate,
    effectiveRole,
    user?.id,
    apiBaseUrl,
  ]);

  // Refetch current tab when debounced search / sort changes (not on every keystroke).
  // Bootstrap / tab switch may already be loading this exact page — do not abort it.
  useEffect(() => {
    if (!roleReady || !user?.id || !apiBaseUrl || !summary) return undefined;
    if (dateRange === 'custom' && (!customStartDate || !customEndDate)) return undefined;
    const pendingKey = detailCacheKey(
      selectedActivityRef.current || 'education',
      1,
      debouncedSearch,
      sortColumn,
      sortDirection,
      tableFilters,
      attendanceStatus,
    );
    if (inFlightKeyRef.current === pendingKey) return undefined;

    const controller = new AbortController();
    fetchAbortRef.current?.abort();
    fetchAbortRef.current = controller;

    const timer = setTimeout(() => {
      const run = fetchDetailsRef.current;
      if (typeof run !== 'function') return;
      run(selectedActivityRef.current || 'education', {
        signal: controller.signal,
        page: 1,
        search: debouncedSearch,
        sort: sortColumn,
        sortDir: sortDirection,
        filters: tableFilters,
      });
    }, 80);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // intentionally omit selectedActivity — tab switches use handleActivityClick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, sortColumn, sortDirection, tableFiltersKey, roleReady, user?.id, apiBaseUrl, summary]);

  const handleRefresh = () => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    setCurrentPage(1);
    loadReport(selectedActivity, { signal: controller.signal });
  };

  const handleActivityClick = (activityId) => {
    const clearedFilters = emptyActivityReportTableFilterValues();
    if (activityId === selectedActivity && !detailLoading) {
      const cacheKey = detailCacheKey(
        activityId, currentPage, debouncedSearch, sortColumn, sortDirection, tableFilters, attendanceStatus,
      );
      if (detailCacheRef.current.has(cacheKey)) return;
    }
    setSelectedActivity(activityId);
    setTableFilters(clearedFilters);
    setAvailableFilters(emptyActivityReportFilterOptions());
    setCurrentPage(1);
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    fetchDetails(activityId, {
      signal: controller.signal,
      page: 1,
      search: debouncedSearch,
      sort: sortColumn,
      sortDir: sortDirection,
      filters: clearedFilters,
    });
  };

  const handlePageChange = (nextPage) => {
    if (nextPage < 1) return;
    if (pagination.totalPages > 0 && nextPage > pagination.totalPages) return;
    if (nextPage === currentPage) return;

    setCurrentPage(nextPage);
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    fetchDetails(selectedActivity, {
      signal: controller.signal,
      page: nextPage,
      search: debouncedSearch,
      sort: sortColumn,
      sortDir: sortDirection,
      filters: tableFilters,
    });
  };

  const resetTableColumnFilter = () => {
    setTableFilters(emptyActivityReportTableFilterValues());
    setAvailableFilters(emptyActivityReportFilterOptions());
  };

  const handleRemoveTableFilterValue = (columnId, value) => {
    setTableFilters((prev) => removeActivityReportFilterValue(prev, columnId, value));
    setCurrentPage(1);
  };

  const handleApplyTableFilters = (nextFilters) => {
    setTableFilters(normalizeActivityReportTableFilters(nextFilters));
    setCurrentPage(1);
  };

  const handleClearTableFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setTableFilters(emptyActivityReportTableFilterValues());
    setCurrentPage(1);
  };

  const handleTeamScopeChange = (scope) => {
    setTeamScope(scope);
    setSearchQuery('');
    setDebouncedSearch('');
    resetTableColumnFilter();
    setCurrentPage(1);
    setDetailRecords([]);
    setPagination(emptyPagination());
    setMemberSummaries([]);
    setMemberStats(null);
    setError('');
  };

  const handleLabelChange = (value) => {
    setSelectedLabelId(value || ACTIVITY_REPORT_NO_LABEL_VALUE);
    setSearchQuery('');
    setDebouncedSearch('');
    resetTableColumnFilter();
    setCurrentPage(1);
    setDetailRecords([]);
    setPagination(emptyPagination());
    setMemberSummaries([]);
    setMemberStats(null);
    setError('');
  };

  const handleLabelSaved = async (label) => {
    await refreshLabels();
    if (label?.id) {
      setSelectedLabelId(String(label.id));
    }
  };

  const handleLabelDeleted = async (deletedId) => {
    await refreshLabels();
    if (String(selectedLabelId) === String(deletedId)) {
      setSelectedLabelId(ACTIVITY_REPORT_NO_LABEL_VALUE);
    }
  };

  const handleDateRangeChange = (range) => {
    setDateRange(range);
    resetTableColumnFilter();
    setCurrentPage(1);
    setDetailRecords([]);
    setPagination(emptyPagination());
    setMemberSummaries([]);
    setMemberStats(null);
    setError('');
    if (range !== 'custom') {
      setShowReportDatePicker(false);
    } else {
      // Always reopen the calendar — native <select> will not fire onChange when
      // "Custom" is already selected, so callers also open via the edit control.
      if (!customStartDate || !customEndDate) {
        setSummary(null);
      }
      setShowReportDatePicker(true);
    }
  };

  const handleAttendanceChange = (event) => {
    const next = event.target.value || ACTIVITY_REPORT_ATTENDANCE.POSTED;
    if (next === attendanceStatus) return;
    setAttendanceStatus(next);
    setCurrentPage(1);
    setDetailRecords([]);
    setPagination(emptyPagination());
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    fetchDetails(selectedActivity, {
      signal: controller.signal,
      page: 1,
      search: debouncedSearch,
      sort: sortColumn,
      sortDir: sortDirection,
      filters: tableFilters,
      attendance: next,
    });
  };

  const handleCustomDateSelect = (start, end) => {
    setCustomStartDate(start);
    setCustomEndDate(end);
    setShowReportDatePicker(false);
    resetTableColumnFilter();
    setCurrentPage(1);
    setDetailRecords([]);
    setPagination(emptyPagination());
    setMemberSummaries([]);
    setMemberStats(null);
  };

  // Filter member summaries by search query (legacy fallback only)
  const filteredMemberSummaries = useMemo(() => {
    if (!memberSearchQuery) return memberSummaries;
    const q = memberSearchQuery.toLowerCase();
    return memberSummaries.filter(m =>
      (m.memberName || '').toLowerCase().includes(q) ||
      (m.sponsorName || m.coachName || '').toLowerCase().includes(q)
      || (m.idealCoachName || '').toLowerCase().includes(q)
    );
  }, [memberSummaries, memberSearchQuery]);

  const handleSort = (column) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
    setCurrentPage(1);
  };

  const canManageHidden = !labelsEnabled && canManageActivityReportHiddenUsers({
    activityAvailable: true,
  });

  /** Hide User works on both Posted and Not Posted tables (legacy; off when labels ON). */
  const canHideInactiveUsers = canManageHidden;

  const showUnhideButton = canManageHidden && hiddenCount > 0;

  // Load how many team members are hidden — Unhide only appears when count > 0.
  useEffect(() => {
    if (!canManageHidden || !user?.id) {
      setHiddenCount(0);
      return undefined;
    }
    let cancelled = false;
    listActivityReportHiddenUsers(user.id)
      .then((data) => {
        if (cancelled) return;
        setHiddenCount(Array.isArray(data.members) ? data.members.length : 0);
      })
      .catch(() => {
        if (!cancelled) setHiddenCount(0);
      });
    return () => { cancelled = true; };
  }, [canManageHidden, user?.id, tabVisitKey]);

  const refreshAfterVisibilityChange = useCallback(async () => {
    // Soft refresh detail only — avoid full bootstrap (that made hide feel slow).
    detailCacheRef.current.clear();
    setCurrentPage(1);
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    if (typeof fetchDetailsRef.current === 'function') {
      await fetchDetailsRef.current(selectedActivityRef.current, {
        signal: controller.signal,
        page: 1,
      });
    }
  }, []);

  const handleHideUser = useCallback(async ({ userId: targetUserId }) => {
    if (!user?.id || !targetUserId) return;
    setHideBusy(true);
    setError('');
    try {
      await hideActivityReportUser(user.id, targetUserId);
      setHideMenu(null);
      setHiddenCount((count) => count + 1);
      // Instant UI update — remove row now; sync counts without waiting on network.
      setDetailRecords((prev) => prev.filter((row) => Number(row.userId) !== Number(targetUserId)));
      setPagination((prev) => {
        const totalRecords = Math.max(0, (prev.totalRecords || 0) - 1);
        const pageSize = prev.pageSize || itemsPerPage;
        const totalPages = totalRecords === 0 ? 0 : Math.ceil(totalRecords / pageSize);
        return {
          ...prev,
          totalRecords,
          totalPages,
          hasNextPage: (prev.currentPage || 1) < totalPages,
          hasPreviousPage: (prev.currentPage || 1) > 1 && totalPages > 0,
        };
      });
      detailCacheRef.current.clear();
      // Background sync (do not block the Hide action).
      void refreshAfterVisibilityChange();
    } catch (err) {
      // Shown in the error banner; do not re-throw (nothing awaits this from the menu).
      setHideMenu(null);
      setError(err?.message || 'Failed to hide user');
    } finally {
      setHideBusy(false);
    }
  }, [user?.id, itemsPerPage, refreshAfterVisibilityChange]);

  const handleUnhiddenUser = useCallback(async () => {
    // Keep Hidden Users modal open — restore this member only (soft detail refresh).
    setHiddenCount((count) => Math.max(0, count - 1));
    detailCacheRef.current.clear();
    void refreshAfterVisibilityChange();
  }, [refreshAfterVisibilityChange]);

  const handleHiddenUsersModalClose = useCallback(() => {
    setShowHiddenUsersModal(false);
    // Sync list once when the user closes the sheet.
    void refreshAfterVisibilityChange();
    if (user?.id) {
      listActivityReportHiddenUsers(user.id)
        .then((data) => {
          setHiddenCount(Array.isArray(data.members) ? data.members.length : 0);
        })
        .catch(() => { /* keep count */ });
    }
  }, [refreshAfterVisibilityChange, user?.id]);

  const buildCsvFromRecords = (records) => {
    const selectedActivityMeta = ACTIVITY_TYPES.find(a => a.id === selectedActivity);
    const activityLabel = selectedActivityMeta?.label || 'Activity';

    let headers = [
      'Member Name',
      'Type',
      'Level',
      'Club',
      'Sponsor Name',
      'Entry Date',
      'Entry Time',
      'Coach Name',
      'Phone Number',
      'City',
      'Village'
    ];

    // Activity metrics sit after Club + Sponsor (index 5).
    if (selectedActivity === 'weight') {
      headers.splice(5, 0, 'Weight (kg)');
    } else if (['breakfast', 'lunch', 'dinner'].includes(selectedActivity)) {
      headers.splice(5, 0, 'Meal Type', 'Calories');
    } else if (selectedActivity === 'water') {
      headers.splice(5, 0, 'Water (L)');
    } else if (selectedActivity === 'calories') {
      headers.splice(5, 0, 'Calories Burned');
    }

    const csvRows = [headers.join(',')];

    records.forEach((record) => {
      const displayClub = record.clubName && record.clubName !== 'N/A' ? record.clubName : 'Remote';
      const baseRow = [
        `"${record.memberName || 'N/A'}"`,
        `"${formatActivityReportMemberType(record.memberType)}"`,
        formatActivityReportLevel(record.level),
        `"${displayClub}"`,
        `"${record.sponsorName || record.coachName || 'N/A'}"`,
        record.date || 'N/A',
        formatActivityReportTime(record.time) || record.time || 'N/A',
        `"${record.idealCoachName || ''}"`,
        `"${record.phone || 'N/A'}"`,
        `"${record.city || 'N/A'}"`,
        `"${record.village || 'N/A'}"`,
      ];

      if (selectedActivity === 'weight') {
        baseRow.splice(5, 0, record.weight || 'N/A');
      } else if (['breakfast', 'lunch', 'dinner'].includes(selectedActivity)) {
        baseRow.splice(5, 0, `"${record.mealType || 'N/A'}"`, record.calories || 0);
      } else if (selectedActivity === 'water') {
        baseRow.splice(5, 0, record.waterLiters || 0);
      } else if (selectedActivity === 'calories') {
        baseRow.splice(5, 0, record.caloriesBurned || 0);
      }

      csvRows.push(baseRow.join(','));
    });

    return {
      csv: csvRows.join('\n'),
      fileName: `activity-report-${activityLabel.toLowerCase().replace(/\s+/g, '-')}-${dateRange}-${new Date().toISOString().slice(0, 10)}.csv`,
    };
  };

  const handleDownload = async () => {
    if ((pagination.totalRecords || 0) === 0 && detailRecords.length === 0) {
      alert('No records to export');
      return;
    }

    setExportLoading(true);
    try {
      // Export the complete filtered dataset (not just the current page).
      const response = await fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams(selectedActivity, {
          ...paginationQuery(1, { exportAll: true }),
        })}`,
        { cache: 'no-store' },
      );
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Failed to export activity report');
      }

      const exportRecords = Array.isArray(data.records) ? data.records : [];
      if (exportRecords.length === 0) {
        alert('No records to export');
        return;
      }

      const { csv, fileName } = buildCsvFromRecords(exportRecords);
      const isNative = Capacitor.isNativePlatform();

      if (isNative) {
        const result = await Filesystem.writeFile({
          path: fileName,
          data: csv,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });

        const canShare = await Share.canShare().catch(() => ({ value: false }));
        if (canShare.value) {
          await Share.share({
            title: 'Activity Report',
            text: 'Save or share your activity report',
            files: [result.uri],
            dialogTitle: 'Save or Share Report',
          });
        } else {
          alert(`File saved to: ${result.uri}`);
        }
      } else {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
      }
    } catch (err) {
      console.error('Export failed:', err);
      alert('Failed to export report. Please try again.');
    } finally {
      setExportLoading(false);
    }
  };

  const handleShare = async () => {
    if ((pagination.totalRecords || 0) === 0 && detailRecords.length === 0) {
      alert('No records to share');
      return;
    }

    setShareLoading(true);
    try {
      const response = await fetch(
        `${apiBaseUrl}/api/activity/report?${buildReportParams(selectedActivity, {
          ...paginationQuery(1, { exportAll: true }),
        })}`,
        { cache: 'no-store' },
      );
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Failed to load activity report for sharing');
      }

      const exportRecords = Array.isArray(data.records) ? data.records : [];
      if (exportRecords.length === 0) {
        alert('No records to share');
        return;
      }

      const activityMeta = ACTIVITY_TYPES.find((a) => a.id === selectedActivity);
      const activityLabel = activityMeta?.label || 'Activity';
      const fallbackDate = (() => {
        if (dateRange === 'custom' && customStartDate) return formatDateForApi(customStartDate);
        if (dateRange === 'yesterday') {
          const yesterday = new Date();
          yesterday.setDate(yesterday.getDate() - 1);
          return formatDateForApi(yesterday);
        }
        return formatDateForApi(new Date());
      })();
      const model = buildActivityReportShareImageModel({
        activityId: selectedActivity,
        activityLabel,
        dateLabel: activeDateLabel,
        fallbackDate,
        totalRecords: data.pagination?.totalRecords ?? exportRecords.length,
        records: exportRecords,
      });

      setShareCardModel(model);
      const cardEl = await waitForActivityReportShareCard(() => shareCardRef.current);
      if (!cardEl) {
        throw new Error('Share card was not ready');
      }

      const shareRowCount = (model.groups || []).reduce((sum, group) => sum + (group.rows?.length || 0), 0);
      const cardHeight = Math.ceil(cardEl.scrollHeight || cardEl.offsetHeight || 0)
        || getActivityReportShareCardHeight(shareRowCount, model.remainingCount, model.groups.length);
      await captureAndShare(cardEl, {
        title: 'Activity Report',
        text: composeBrandedShareCaption(`Activity Report — ${activityLabel}`, {
          savedUserName: user?.userName || user?.UserName || user?.name,
          user,
        }),
        fileName: `activity-report-${String(activityLabel).toLowerCase().replace(/\s+/g, '-')}-${Date.now()}.jpg`,
        quality: 0.92,
        width: ACTIVITY_REPORT_SHARE_CARD_WIDTH,
        height: cardHeight,
        targetWidth: ACTIVITY_REPORT_SHARE_CARD_WIDTH,
        targetHeight: cardHeight,
        scale: 2,
      });
    } catch (err) {
      const cancelled = (err?.name === 'AbortError')
        || (err?.message || '').toLowerCase().includes('cancel');
      if (!cancelled) {
        console.error('Share failed:', err);
        alert('Failed to share report. Please try again.');
      }
    } finally {
      setShareCardModel(null);
      setShareLoading(false);
    }
  };

  const totalPages = pagination.totalPages || 0;
  const totalRecords = pagination.totalRecords || 0;
  const pageSize = pagination.pageSize || itemsPerPage;
  const showingFrom = totalRecords === 0 ? 0 : ((pagination.currentPage || currentPage) - 1) * pageSize + 1;
  const showingTo = Math.min((pagination.currentPage || currentPage) * pageSize, totalRecords);
  const categorySummary = activityReportCategoryCounts(
    attendanceStatus,
    summary,
    notPostedSummary,
  );
  const activeFilterChips = activeActivityReportTableFilters(tableFilters);
  const hasActiveTableFilters = Boolean(searchQuery.trim() || activeFilterChips.length > 0);

  return (
    <div className="bg-gradient-to-br from-green-50 to-green-100 pb-16">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-2">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-lg font-bold text-gray-900">Activity Report</h1>
            </div>
            <TouchFeedbackButton
              onClick={handleRefresh}
              className="p-2 hover:bg-gray-100 rounded-lg"
              disabled={summaryLoading || detailLoading}
            >
              <RefreshCw className={`w-5 h-5 ${(summaryLoading || detailLoading) ? 'animate-spin' : ''}`} />
            </TouchFeedbackButton>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-3">
        <ActivityReportFiltersBar
          dateRange={dateRange}
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          showDatePicker={showReportDatePicker}
          onDateRangeChange={handleDateRangeChange}
          onOpenCustomPicker={() => setShowReportDatePicker(true)}
          onCustomDateSelect={handleCustomDateSelect}
          onCloseDatePicker={() => setShowReportDatePicker(false)}
          showTeamScope={showTeamScope}
          teamScope={teamScope}
          teamScopeCounts={teamScopeCounts}
          onTeamScopeChange={handleTeamScopeChange}
          labelsEnabled={labelsEnabled}
          labels={labels}
          selectedLabelId={selectedLabelId}
          onLabelChange={handleLabelChange}
          onManageLabels={() => {
            setLabelManagerMode('create');
            setEditingLabelId(null);
            setLabelManagerOpen(true);
          }}
          onEditSelectedLabel={() => {
            if (!selectedLabelId) return;
            setLabelManagerMode('edit');
            setEditingLabelId(Number(selectedLabelId));
            setLabelManagerOpen(true);
          }}
          selectedActivity={selectedActivity}
          activityTypes={ACTIVITY_TYPES}
          summary={categorySummary}
          onActivityChange={handleActivityClick}
          attendanceStatus={attendanceStatus}
          onAttendanceChange={handleAttendanceChange}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          activeFilterChips={activeFilterChips}
          onOpenTableFilters={() => setShowTableFiltersSheet(true)}
          onRemoveTableFilter={handleRemoveTableFilterValue}
          onClearTableFilters={handleClearTableFilters}
          onOpenAttendanceQr={() => setShowAttendanceQrModal(true)}
          summaryLoading={summaryLoading}
          detailLoading={detailLoading}
        />

        <ActivityReportAttendanceQrModal
          isOpen={showAttendanceQrModal}
          onClose={() => setShowAttendanceQrModal(false)}
        />

        <ActivityReportTableFiltersSheet
          isOpen={showTableFiltersSheet}
          onClose={() => setShowTableFiltersSheet(false)}
          appliedFilters={tableFilters}
          availableFilters={availableFilters}
          onApply={handleApplyTableFilters}
          disabled={detailLoading}
        />

        {labelsEnabled && (
          <ActivityReportLabelManagerModal
            open={labelManagerOpen}
            userId={user?.id}
            mode={labelManagerMode}
            labelId={editingLabelId}
            onClose={() => setLabelManagerOpen(false)}
            onSaved={handleLabelSaved}
            onDeleted={handleLabelDeleted}
          />
        )}

        {!labelsEnabled && (
          <ActivityReportHiddenUsersModal
            isOpen={showHiddenUsersModal}
            onClose={handleHiddenUsersModalClose}
            viewerUserId={user?.id}
            onUnhidden={handleUnhiddenUser}
          />
        )}

        {!labelsEnabled && (
          <ActivityReportHideUserMenu
            open={Boolean(hideMenu)}
            anchor={hideMenu}
            memberName={hideMenu?.memberName}
            onHide={() => handleHideUser(hideMenu)}
            onClose={() => setHideMenu(null)}
            busy={hideBusy}
          />
        )}

        {error && (
          <div className="mb-3 p-4 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-red-700 text-sm">{error}</p>
          </div>
        )}

        {selectedActivity && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-200">
            <div className="px-3 py-2 sm:px-4 border-b border-gray-200">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-gray-900">
                  {ACTIVITY_TYPES.find(a => a.id === selectedActivity)?.label}
                  {' · '}
                  {formatActivityReportAttendance(attendanceStatus)}
                </h2>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {(totalRecords > 0 || detailRecords.length > 0) && (
                    <>
                      <TouchFeedbackButton
                        onClick={handleShare}
                        disabled={shareLoading || exportLoading || detailLoading}
                        ariaLabel={shareLoading ? 'Sharing report image' : 'Share report as image'}
                        className="flex items-center justify-center p-1.5 bg-white border border-green-600 text-green-700 rounded-md hover:bg-green-50 disabled:opacity-50"
                      >
                        <Share2 className={`w-3.5 h-3.5 ${shareLoading ? 'animate-pulse' : ''}`} />
                      </TouchFeedbackButton>
                      <TouchFeedbackButton
                        onClick={handleDownload}
                        disabled={exportLoading || shareLoading || detailLoading}
                        ariaLabel={exportLoading ? 'Exporting report' : 'Export report'}
                        className="flex items-center justify-center p-1.5 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
                      >
                        <Download className={`w-3.5 h-3.5 ${exportLoading ? 'animate-pulse' : ''}`} />
                      </TouchFeedbackButton>
                    </>
                  )}
                  {showUnhideButton && (
                    <TouchFeedbackButton
                      onClick={() => setShowHiddenUsersModal(true)}
                      disabled={detailLoading || hideBusy}
                      ariaLabel="Unhide users"
                      className="flex items-center gap-1 px-2 py-1.5 bg-white border border-gray-300 text-gray-700 rounded-md hover:bg-gray-50 disabled:opacity-50 text-xs font-medium"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Unhide</span>
                    </TouchFeedbackButton>
                  )}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto relative">
              {detailLoading && (
                <div className="absolute inset-0 z-40 flex items-center justify-center bg-white/70">
                  <RefreshCw className="w-8 h-8 text-green-600 animate-spin" />
                </div>
              )}
              <table className="w-full">
                <thead className="border-b border-gray-200 bg-gray-50">
                  <tr>
                    <th
                      className="sticky left-0 z-30 bg-gray-50 px-3 py-2 text-left text-[10px] sm:text-xs font-semibold text-gray-600 uppercase min-w-[130px] cursor-pointer hover:bg-gray-100 shadow-[2px_0_5px_-1px_rgba(0,0,0,0.08)]"
                      onClick={() => handleSort('memberName')}
                    >
                      Member Name {sortColumn === 'memberName' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('memberType')}
                    >
                      Type {sortColumn === 'memberType' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('level')}
                    >
                      Level {sortColumn === 'level' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('clubName')}
                    >
                      Club {sortColumn === 'clubName' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('sponsorName')}
                    >
                      {['attendance', 'education'].includes(selectedActivity) ? 'Invited By' : 'Sponsor'}{' '}
                      {sortColumn === 'sponsorName' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>

                    {/* --- DYNAMIC ACTIVITY COLUMNS --- */}
                    {selectedActivity === 'weight' && (
                      <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Weight (kg)</th>
                    )}
                    {/* Education columns (Topic/Type) removed */}
                    {['breakfast', 'lunch', 'dinner'].includes(selectedActivity) && (
                      <>
                        <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Meal</th>
                        <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Calories</th>
                      </>
                    )}
                    {selectedActivity === 'water' && (
                      <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Water (L)</th>
                    )}
                    {selectedActivity === 'calories' && (
                      <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Calories Burned</th>
                    )}

                    {/* --- COMMON COLUMNS --- */}
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('date')}
                    >
                      Entry Date {sortColumn === 'date' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th
                      className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase whitespace-nowrap cursor-pointer hover:bg-gray-100"
                      onClick={() => handleSort('time')}
                    >
                      Entry Time {sortColumn === 'time' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Coach</th>
                    <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Phone</th>
                    <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">City</th>
                    <th className="bg-gray-50 px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Village</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {detailRecords.map((record, index) => (
                    <tr key={`${record.userId}-${record.date}-${record.time}-${index}`} className="hover:bg-gray-50">
                      <ActivityReportMemberNameCell
                        record={record}
                        canHide={canManageHidden && Number(record.userId) !== Number(user?.id)}
                        onOpenHideMenu={setHideMenu}
                        onOpenProfile={setProfileUserId}
                      />
                      <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">{formatActivityReportMemberType(record.memberType)}</td>
                      <td className="px-4 py-3 text-sm text-gray-900 whitespace-nowrap">{formatActivityReportLevel(record.level)}</td>
                      <td className="px-4 py-3 text-sm text-gray-600">
                        {record.clubName && record.clubName !== 'N/A'
                          ? <span className="text-green-700 font-medium">{record.clubName}</span>
                          : <span className="text-gray-400 italic">Remote</span>
                        }
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600">{display(record.sponsorName || record.coachName)}</td>

                      {/* --- DYNAMIC ACTIVITY DATA --- */}
                      {selectedActivity === 'weight' && (
                        <ActivityReportWeightCell
                          weight={record.weight}
                          previousWeight={record.previousWeight}
                        />
                      )}
                      {/* Education data (Topic/Type) removed */}
                      {['breakfast', 'lunch', 'dinner'].includes(selectedActivity) && (
                        <>
                          <td className="px-4 py-3 text-sm capitalize text-gray-600">{record.mealType}</td>
                          <td className="px-4 py-3 text-sm font-semibold text-orange-600">{record.calories}</td>
                        </>
                      )}
                      {selectedActivity === 'water' && (
                        <td className="px-4 py-3 text-sm font-semibold text-cyan-600">{record.waterLiters}</td>
                      )}
                      {selectedActivity === 'calories' && (
                        <td className="px-4 py-3 text-sm font-semibold text-red-600">{record.caloriesBurned}</td>
                      )}

                      {/* --- COMMON DATA --- */}
                      <td className="px-4 py-3 text-sm text-gray-900 whitespace-nowrap">{display(record.date)}</td>
                      <td className="px-4 py-3 text-sm text-gray-600 whitespace-nowrap">{display(formatActivityReportTime(record.time) || record.time)}</td>
                      <td className="px-4 py-3 text-sm text-gray-600">{record.idealCoachName ? display(record.idealCoachName) : '—'}</td>
                      <td className="px-4 py-3 text-sm text-gray-600">
                        <PhoneContactActions phone={record.phone} size="sm" />
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600">{display(record.city)}</td>
                      <td className="px-4 py-3 text-sm text-gray-600">{display(record.village)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="p-4 border-t border-gray-200 flex items-center justify-between">
                <p className="text-sm text-gray-600">
                  Showing {showingFrom} to {showingTo} of {totalRecords} records
                </p>
                <div className="flex items-center gap-2">
                  <TouchFeedbackButton
                    onClick={() => handlePageChange(currentPage - 1)}
                    disabled={!pagination.hasPreviousPage || detailLoading || currentPage <= 1}
                    className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Previous
                  </TouchFeedbackButton>
                  <span className="text-sm text-gray-600">
                    Page {pagination.currentPage || currentPage} of {totalPages}
                  </span>
                  <TouchFeedbackButton
                    onClick={() => handlePageChange(currentPage + 1)}
                    disabled={!pagination.hasNextPage || detailLoading || currentPage >= totalPages}
                    className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Next
                  </TouchFeedbackButton>
                </div>
              </div>
            )}

            {detailRecords.length === 0 && !detailLoading && (
              <div className="p-12 text-center">
                <p className="text-gray-500">
                  {hasActiveTableFilters
                    ? 'No records found'
                    : attendanceStatus === ACTIVITY_REPORT_ATTENDANCE.NOT_POSTED
                      ? 'Everyone in this team logged this activity'
                      : 'No records found'}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Initial load — summary / team scope */}
        {summaryLoading && !summary && (
          <div className="flex items-center justify-center py-12">
            <RefreshCw className="w-8 h-8 text-green-600 animate-spin" />
          </div>
        )}
      </div>
      <TeamMemberProfileModal
        isOpen={profileUserId != null}
        onClose={() => setProfileUserId(null)}
        memberUserId={profileUserId}
        apiBaseUrl={apiBaseUrl}
      />
      <ActivityReportShareCard ref={shareCardRef} model={shareCardModel} />
    </div>
  );
};

export default ActivityReport;
