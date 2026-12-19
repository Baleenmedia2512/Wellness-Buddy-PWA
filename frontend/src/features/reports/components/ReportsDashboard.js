/**
 * ReportsDashboard — single reports hub with in-page tabs.
 *
 * Tabs:
 *   1. Ideal Weight (default) — existing DownlineWeightReport
 *   2. Wellness Score Report — existing WellnessScoreReport (ff.wellness-score-sheet)
 *   3. Trend — selected member's body-metric history (weight + BPC fields)
 *
 * Downline nutrition / full wellness score detail lives on the Wellness Score
 * sheet (Home), not here. Ideal Weight and Wellness Score stay mounted after
 * first visit so filters survive tab switches. Trend has its own member search.
 * The page title follows the active tab. Refresh lives in this header and
 * reloads whichever tab is showing.
 */
import React, { useCallback, useEffect, useRef, useState, startTransition } from 'react';
import { RefreshCw } from 'lucide-react';
import { isFlagEnabled } from '../../../config/featureFlags';
import TouchFeedbackButton from '../../../shared/components/TouchFeedbackButton';
import useReportAccess from '../hooks/useReportAccess';
import { isReportTrialExemptRole } from '../domain/reportsAccess.rules.js';
import ReportAccessBanner from './ReportAccessBanner';
import DownlineWeightReport from './DownlineWeightReport';
import WellnessScoreReport from './WellnessScoreReport';
import ReportsMemberSearch from './ReportsMemberSearch';
import ReportsTrendTab from './ReportsTrendTab';
import GaugesTeamReport from './GaugesTeamReport';
import {
  REPORT_DASHBOARD_TABS,
  canSeeGaugesReportTab,
  getReportsDashboardTitle,
  resolveReportsDashboardTab,
} from '../utils/reportsDashboardTabs.js';
import { reportsMemberPossessiveTitle } from '../utils/reportsViewedMember.js';

export { REPORT_DASHBOARD_TABS } from '../utils/reportsDashboardTabs.js';

function scrollReportsViewportToTop() {
  const scrollBody = document.querySelector('.ios-scroll-body');
  if (scrollBody) {
    scrollBody.scrollTop = 0;
    return;
  }
  window.scrollTo(0, 0);
}

const TAB_BTN = (active) =>
  `flex-1 min-w-0 py-2 sm:py-2.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all duration-150 cursor-pointer px-1.5 sm:px-2 ${
    active
      ? 'bg-teal-700 text-white shadow-sm'
      : 'text-teal-900 hover:bg-teal-50'
  }`;

export default function ReportsDashboard({
  user,
  userRole,
  tabVisitKey = 0,
  teamSearchRefreshKey = 0,
  initialTab = REPORT_DASHBOARD_TABS.IDEAL_WEIGHT,
  onLeave,
}) {
  const wellnessScoreEnabled = isFlagEnabled('ff.wellness-score-sheet');
  const gaugesEnabled = canSeeGaugesReportTab(userRole, isFlagEnabled('ff.gauges'));
  const trialEnabled = isFlagEnabled('ff.report-trial') && !isReportTrialExemptRole(userRole);
  const reportUserId = user?.id || user?.UserId || user?.userId || null;
  const reportAccess = useReportAccess(trialEnabled ? reportUserId : null);
  const detailsLocked = trialEnabled && !reportAccess.canSeeDetails;
  const couldSeeDetailsRef = useRef(false);
  const [activeTab, setActiveTab] = useState(() =>
    resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled),
  );
  const [wellnessScoreMounted, setWellnessScoreMounted] = useState(
    () => resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled)
      === REPORT_DASHBOARD_TABS.WELLNESS_SCORE,
  );
  const [trendMounted, setTrendMounted] = useState(
    () => resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled)
      === REPORT_DASHBOARD_TABS.TREND,
  );
  const [gaugesMounted, setGaugesMounted] = useState(
    () => resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled)
      === REPORT_DASHBOARD_TABS.GAUGES,
  );
  const [trendMember, setTrendMember] = useState(null);
  const [trendDisplayTitle, setTrendDisplayTitle] = useState(null);
  const refreshFnsRef = useRef({});
  const [refreshingByTab, setRefreshingByTab] = useState({});

  const bindTabRefresh = useCallback((tabId, api) => {
    refreshFnsRef.current[tabId] = api?.refresh || null;
    const refreshing = Boolean(api?.refreshing);
    setRefreshingByTab((prev) => (
      prev[tabId] === refreshing ? prev : { ...prev, [tabId]: refreshing }
    ));
  }, []);

  const bindIdealRefresh = useCallback(
    (api) => bindTabRefresh(REPORT_DASHBOARD_TABS.IDEAL_WEIGHT, api),
    [bindTabRefresh],
  );
  const bindWellnessRefresh = useCallback(
    (api) => bindTabRefresh(REPORT_DASHBOARD_TABS.WELLNESS_SCORE, api),
    [bindTabRefresh],
  );
  const bindTrendRefresh = useCallback(
    (api) => bindTabRefresh(REPORT_DASHBOARD_TABS.TREND, api),
    [bindTabRefresh],
  );
  const bindGaugesRefresh = useCallback(
    (api) => bindTabRefresh(REPORT_DASHBOARD_TABS.GAUGES, api),
    [bindTabRefresh],
  );

  useEffect(() => {
    const canSee = reportAccess.canSeeDetails;
    if (trialEnabled && canSee && !couldSeeDetailsRef.current) {
      Object.values(refreshFnsRef.current).forEach((refresh) => refresh?.());
    }
    couldSeeDetailsRef.current = canSee;
  }, [reportAccess.canSeeDetails, trialEnabled]);

  useEffect(() => {
    const next = resolveReportsDashboardTab(initialTab, wellnessScoreEnabled, gaugesEnabled);
    setActiveTab(next);
    if (next === REPORT_DASHBOARD_TABS.WELLNESS_SCORE) setWellnessScoreMounted(true);
    if (next === REPORT_DASHBOARD_TABS.TREND) setTrendMounted(true);
    if (next === REPORT_DASHBOARD_TABS.GAUGES) setGaugesMounted(true);
  }, [initialTab, wellnessScoreEnabled, gaugesEnabled]);

  const selectTab = (tab) => {
    if (tab === activeTab) return;
    if (tab === REPORT_DASHBOARD_TABS.WELLNESS_SCORE && !wellnessScoreEnabled) {
      return;
    }
    if (tab === REPORT_DASHBOARD_TABS.GAUGES && !gaugesEnabled) return;
    startTransition(() => {
      setActiveTab(tab);
      if (tab === REPORT_DASHBOARD_TABS.WELLNESS_SCORE) setWellnessScoreMounted(true);
      if (tab === REPORT_DASHBOARD_TABS.TREND) setTrendMounted(true);
      if (tab === REPORT_DASHBOARD_TABS.GAUGES) setGaugesMounted(true);
      scrollReportsViewportToTop();
    });
  };

  const idealActive = activeTab === REPORT_DASHBOARD_TABS.IDEAL_WEIGHT;
  const wellnessActive = activeTab === REPORT_DASHBOARD_TABS.WELLNESS_SCORE;
  const trendActive = activeTab === REPORT_DASHBOARD_TABS.TREND;
  const gaugesActive = activeTab === REPORT_DASHBOARD_TABS.GAUGES;
  const memberSearchVisible = trendActive;
  const embeddedStickyClass = memberSearchVisible
    ? 'sticky top-[9.75rem] z-20'
    : 'sticky top-[6.5rem] z-20';
  const pageTitle = trendActive && trendDisplayTitle
    ? trendDisplayTitle
    : trendActive
      ? reportsMemberPossessiveTitle(trendMember, 'Trend', user)
      : getReportsDashboardTitle(activeTab);
  const isRefreshing = Boolean(refreshingByTab[activeTab]);

  const handleRefresh = () => {
    refreshFnsRef.current[activeTab]?.();
  };

  return (
    <div className="min-h-full bg-gray-50 flex flex-col">
      {detailsLocked ? null : (
      <div className="sticky top-0 z-30 bg-white border-b border-gray-200">
        <div className="max-w-6xl mx-auto w-full px-3 sm:px-4 pt-3 pb-3">
          {detailsLocked ? null : (
          <div className="flex items-center gap-2">
            <h1 className="flex-1 min-w-0 text-base sm:text-lg font-bold text-gray-900 leading-tight truncate">
              {pageTitle}
            </h1>
            <TouchFeedbackButton
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="flex-shrink-0 p-2 rounded-xl hover:bg-gray-100 transition-colors disabled:opacity-40"
              ariaLabel="Refresh"
            >
              <RefreshCw className={`h-4 w-4 text-gray-600 ${isRefreshing ? 'animate-spin' : ''}`} />
            </TouchFeedbackButton>
          </div>
          )}

          {detailsLocked ? null : (
          <div
            className="mt-3 bg-white rounded-xl border border-gray-200 shadow-sm p-1 flex gap-1 w-full"
            role="tablist"
            aria-label="Reports Dashboard tabs"
          >
            <button
              type="button"
              role="tab"
              id="reports-tab-ideal-weight"
              aria-controls="reports-panel-ideal-weight"
              aria-selected={idealActive}
              tabIndex={idealActive ? 0 : -1}
              onClick={() => selectTab(REPORT_DASHBOARD_TABS.IDEAL_WEIGHT)}
              className={TAB_BTN(idealActive)}
            >
              <span className="truncate">Ideal Weight</span>
            </button>
            {wellnessScoreEnabled && (
              <button
                type="button"
                role="tab"
                id="reports-tab-wellness-score"
                aria-controls="reports-panel-wellness-score"
                aria-selected={wellnessActive}
                tabIndex={wellnessActive ? 0 : -1}
                onClick={() => selectTab(REPORT_DASHBOARD_TABS.WELLNESS_SCORE)}
                className={TAB_BTN(wellnessActive)}
              >
                <span className="truncate">Wellness Score</span>
              </button>
            )}
            <button
              type="button"
              role="tab"
              id="reports-tab-trend"
              aria-controls="reports-panel-trend"
              aria-selected={trendActive}
              tabIndex={trendActive ? 0 : -1}
              onClick={() => selectTab(REPORT_DASHBOARD_TABS.TREND)}
              className={TAB_BTN(trendActive)}
            >
              <span className="truncate">Trend</span>
            </button>
            {gaugesEnabled && (
              <button
                type="button"
                role="tab"
                id="reports-tab-gauges"
                aria-controls="reports-panel-gauges"
                aria-selected={gaugesActive}
                tabIndex={gaugesActive ? 0 : -1}
                onClick={() => selectTab(REPORT_DASHBOARD_TABS.GAUGES)}
                className={TAB_BTN(gaugesActive)}
              >
                <span className="truncate">Gauges</span>
              </button>
            )}
          </div>
          )}

          {trialEnabled && reportAccess.loaded && !detailsLocked ? (
            <ReportAccessBanner
              access={reportAccess.access}
              daysLeft={reportAccess.daysLeft}
              error={reportAccess.error}
              starting={reportAccess.starting}
              onStartTrial={reportAccess.startTrial}
              onRetry={reportAccess.refresh}
              userId={reportUserId}
              onPremiumCheck={async () => {
                const next = await reportAccess.refresh();
                return next?.access === 'premium';
              }}
            />
          ) : null}

          {!detailsLocked && trendMounted && (
            <div className={`mt-3 ${trendActive ? '' : 'hidden'}`}>
              <ReportsMemberSearch
                user={user}
                userRole={userRole}
                selectedMember={trendMember}
                onMemberSelect={setTrendMember}
                refreshKey={teamSearchRefreshKey}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {detailsLocked && trialEnabled && reportAccess.loaded ? (
        <div className="flex flex-1 items-center justify-center bg-gradient-to-b from-emerald-50 via-white to-white px-6 min-h-[70vh]">
          <ReportAccessBanner
            centered
            featureName="Reports"
            access={reportAccess.access}
            daysLeft={reportAccess.daysLeft}
            error={reportAccess.error}
            starting={reportAccess.starting}
            onStartTrial={reportAccess.startTrial}
            onRetry={reportAccess.refresh}
            userId={reportUserId}
            onPremiumCheck={async () => {
              const next = await reportAccess.refresh();
              return next?.access === 'premium';
            }}
            onLeave={onLeave}
          />
        </div>
      ) : null}

      {!detailsLocked && (
      <div
        id="reports-panel-ideal-weight"
        role="tabpanel"
        aria-labelledby="reports-tab-ideal-weight"
        hidden={!idealActive}
        className={idealActive ? undefined : 'hidden'}
      >
        <DownlineWeightReport
          user={user}
          tabVisitKey={tabVisitKey}
          hidePageTitle
          hideDetails={detailsLocked}
          onRefreshRegister={bindIdealRefresh}
        />
      </div>
      )}

      {!detailsLocked && wellnessScoreEnabled && wellnessScoreMounted && (
        <div
          id="reports-panel-wellness-score"
          role="tabpanel"
          aria-labelledby="reports-tab-wellness-score"
          hidden={!wellnessActive}
          className={wellnessActive ? undefined : 'hidden'}
        >
          <WellnessScoreReport
            user={user}
            tabVisitKey={tabVisitKey}
            hidePageTitle
            hideDetails={detailsLocked}
            embeddedStickyClass={embeddedStickyClass}
            onRefreshRegister={bindWellnessRefresh}
          />
        </div>
      )}

      {!detailsLocked && trendMounted && (
        <div
          id="reports-panel-trend"
          role="tabpanel"
          aria-labelledby="reports-tab-trend"
          hidden={!trendActive}
          className={trendActive ? undefined : 'hidden'}
        >
          {detailsLocked ? null : (
            <ReportsTrendTab
              user={user}
              selectedMember={trendMember}
              onRefreshRegister={bindTrendRefresh}
              onDisplayTitleChange={setTrendDisplayTitle}
            />
          )}
        </div>
      )}

      {!detailsLocked && gaugesEnabled && gaugesMounted && (
        <div
          id="reports-panel-gauges"
          role="tabpanel"
          aria-labelledby="reports-tab-gauges"
          hidden={!gaugesActive}
          className={gaugesActive ? undefined : 'hidden'}
        >
          <GaugesTeamReport
            user={user}
            tabVisitKey={tabVisitKey}
            isActive={gaugesActive}
            embeddedStickyClass={embeddedStickyClass}
            onRefreshRegister={bindGaugesRefresh}
          />
        </div>
      )}
    </div>
  );
}
