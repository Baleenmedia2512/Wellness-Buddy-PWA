// App top navigation — responsive from iPhone SE (320px) to Pro Max.
// The container uses overflow-x-auto so extra tabs scroll naturally on small screens.
// Page switches remount Header, so scroll is restored + active tab is scrolled into view.
import React, { useEffect, useRef } from 'react';
import {
  Home,
  LayoutDashboard,
  BarChart2,
  GraduationCap,
  Heart,
  Map,
  Trophy,
  FileBarChart,
  CalendarPlus,
  Sparkles,
  MapPinned,
  CalendarDays,
  ScanLine,
  FolderOpen,
  Gauge,
} from 'lucide-react';
import NavTabButton from './NavTabButton';
import { isFlagEnabled } from '../../config/featureFlags';
import { canAccessNavPage } from '../../features/nav-page-access/domain/navAccess.rules.js';

/** Survives Header remount when switching pages (Home → Reports, etc.). */
let savedNavScrollLeft = 0;

const AppNavTabs = React.memo(function AppNavTabs({
  activePage,
  onShowHome,
  onShowEvents,
  onShowBackgroundHistory,
  onShowActivityReport,
  onShowWellnessEnrollment,
  onShowWellnessCounselling,
  onShowNutritionCentersMap,
  onShowTestimonials,
  onShowCreateEvent,
  onShowPaidFeatures,
  onShowMapBusiness,
  onShowRepository,
  onShowPerformanceMonitor,
  onShowEventCheckIn,
  onShowReports,
  reportsEnabled = false,
  /** null = fail-open (all tabs); object = role page map from DB */
  allowedPages = null,
}) {
  const allow = (pageKey) => canAccessNavPage(allowedPages, pageKey);
  const createEventEnabled = isFlagEnabled('ff.create-event');
  const paidFeaturesEnabled = isFlagEnabled('ff.coach-portfolio');
  const mapBusinessEnabled = isFlagEnabled('ff.gbp-listing');
  const repositoryEnabled = isFlagEnabled('ff.repository');
  const performanceMonitorEnabled = isFlagEnabled('ff.module-performance');
  const upcomingEventsEnabled = isFlagEnabled('ff.events');
  const scrollerRef = useRef(null);
  /** True while the user is dragging the strip — do not fight them with scrollIntoView. */
  const userScrollingRef = useRef(false);
  const userScrollIdleTimerRef = useRef(null);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return undefined;
    const markUserScroll = () => {
      userScrollingRef.current = true;
      if (userScrollIdleTimerRef.current) clearTimeout(userScrollIdleTimerRef.current);
      userScrollIdleTimerRef.current = setTimeout(() => {
        userScrollingRef.current = false;
      }, 150);
      savedNavScrollLeft = root.scrollLeft;
    };
    root.addEventListener('scroll', markUserScroll, { passive: true });
    root.addEventListener('touchstart', markUserScroll, { passive: true });
    return () => {
      root.removeEventListener('scroll', markUserScroll);
      root.removeEventListener('touchstart', markUserScroll);
      if (userScrollIdleTimerRef.current) clearTimeout(userScrollIdleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const root = scrollerRef.current;
    if (!root) return undefined;

    // Restore last scroll first so remount doesn't flash at Home.
    root.scrollLeft = savedNavScrollLeft;

    const activeEl = root.querySelector('[aria-current="page"]');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      // Only scroll into view if the active tab is clipped — never during a drag.
      requestAnimationFrame(() => {
        if (userScrollingRef.current) return;
        const left = activeEl.offsetLeft;
        const right = left + activeEl.offsetWidth;
        const viewLeft = root.scrollLeft;
        const viewRight = viewLeft + root.clientWidth;
        if (left < viewLeft || right > viewRight) {
          activeEl.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'auto' });
          savedNavScrollLeft = root.scrollLeft;
        }
      });
    }
    return undefined;
  }, [activePage]);

  return (
    <div
      ref={scrollerRef}
      className="max-w-lg mx-auto px-1 xs:px-2 flex items-center justify-start gap-0.5 xs:gap-1 overflow-x-auto scrollbar-hide w-full"
      style={{
        scrollbarWidth: 'none',
        WebkitOverflowScrolling: 'touch',
        touchAction: 'pan-x',
        overscrollBehaviorX: 'contain',
      }}
    >
      {allow('home') && (
        <NavTabButton
          onClick={onShowHome ?? (() => { })}
          active={activePage === 'home'}
          icon={Home}
          label="Home"
        />
      )}
      {upcomingEventsEnabled && allow('events') && (
        <NavTabButton
          onClick={onShowEvents ?? (() => { })}
          active={activePage === 'events' || activePage === 'create-event'}
          icon={CalendarDays}
          label="Events"
          ariaLabel="Events"
        />
      )}
      {allow('dashboard') && (
        <NavTabButton
          onClick={() => (onShowBackgroundHistory ?? (() => { }))()}
          active={activePage === 'dashboard'}
          icon={LayoutDashboard}
          label="Diary"
        />
      )}
      {allow('activity-report') && (
        <NavTabButton
          onClick={onShowActivityReport ?? (() => { })}
          active={activePage === 'activity-report'}
          icon={BarChart2}
          iconActiveClass="text-teal-700"
          iconClass="text-teal-600"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-800"
          label="Activity"
          ariaLabel="Activity Report"
        />
      )}
      {allow('enrollment') && (
        <NavTabButton
          onClick={onShowWellnessEnrollment ?? (() => { })}
          active={activePage === 'enrollment'}
          icon={GraduationCap}
          iconActiveClass="text-emerald-800"
          iconClass="text-emerald-700"
          labelActiveClass="text-emerald-900"
          labelClass="text-emerald-800"
          label="Programmes"
          ariaLabel="Enrollment"
        />
      )}
      {allow('counselling') && (
        <NavTabButton
          onClick={onShowWellnessCounselling ?? (() => { })}
          active={activePage === 'counselling'}
          icon={Heart}
          iconActiveClass="text-teal-700"
          iconClass="text-teal-600"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-800"
          label="BCM"
          ariaLabel="Counselling"
        />
      )}
      {allow('physical-club') && (
        <NavTabButton
          onClick={onShowNutritionCentersMap ?? (() => { })}
          active={activePage === 'physical-club'}
          icon={Map}
          iconActiveClass="text-teal-700"
          iconClass="text-teal-600"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-800"
          label="Club"
          ariaLabel="Physical Club"
        />
      )}
      {allow('testimonials') && (
        <NavTabButton
          onClick={onShowTestimonials ?? (() => { })}
          active={activePage === 'testimonials'}
          icon={Trophy}
          iconActiveClass="text-teal-700"
          iconClass="text-teal-600"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-700"
          label="Transformation"
          ariaLabel="Testimonials"
        />
      )}
      {reportsEnabled && allow('reports') && (
        <NavTabButton
          onClick={onShowReports ?? (() => { })}
          active={activePage === 'reports'}
          icon={FileBarChart}
          iconActiveClass="text-teal-700"
          iconClass="text-teal-600"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-700"
          label="Reports"
          ariaLabel="Reports Dashboard"
        />
      )}

      {paidFeaturesEnabled && allow('paid-features') && (
        <NavTabButton
          onClick={onShowPaidFeatures ?? (() => { })}
          active={activePage === 'paid-features'}
          icon={Sparkles}
          iconActiveClass="text-emerald-800"
          iconClass="text-emerald-700"
          labelActiveClass="text-emerald-900"
          labelClass="text-emerald-800"
          label="Paid Feature"
          ariaLabel="Paid Feature"
        />
      )}
      {mapBusinessEnabled && allow('map-business') && (
        <NavTabButton
          onClick={onShowMapBusiness ?? (() => { })}
          active={activePage === 'map-business'}
          icon={MapPinned}
          iconActiveClass="text-emerald-800"
          iconClass="text-emerald-700"
          labelActiveClass="text-emerald-900"
          labelClass="text-emerald-800"
          label="Google Map Business"
          ariaLabel="Google Map Business"
        />
      )}
      {repositoryEnabled && allow('repository') && (
        <NavTabButton
          onClick={onShowRepository ?? (() => { })}
          active={activePage === 'repository'}
          icon={FolderOpen}
          iconActiveClass="text-teal-800"
          iconClass="text-teal-700"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-800"
          label="Library"
          ariaLabel="Library"
        />
      )}
      {performanceMonitorEnabled && allow('performance-monitor') && (
        <NavTabButton
          onClick={onShowPerformanceMonitor ?? (() => { })}
          active={activePage === 'performance-monitor'}
          icon={Gauge}
          iconActiveClass="text-teal-800"
          iconClass="text-teal-700"
          labelActiveClass="text-teal-900"
          labelClass="text-teal-800"
          label="Perf"
          ariaLabel="Module Performance Monitor"
        />
      )}
      {createEventEnabled && allow('event-check-in') && (
        <NavTabButton
          onClick={onShowEventCheckIn ?? onShowCreateEvent ?? (() => { })}
          active={activePage === 'event-check-in'}
          icon={ScanLine}
          iconActiveClass="text-emerald-800"
          iconClass="text-emerald-700"
          labelActiveClass="text-emerald-900"
          labelClass="text-emerald-800"
          label="Check-in"
          ariaLabel="Event Check-in"
        />
      )}
    </div>
  );
});

export default AppNavTabs;
