/**
 * Coordinates programmatic `window.history.back()` calls with rapid tab switches.
 *
 * When a user taps Home (which queues an async `history.back()`) and immediately
 * taps another tab (e.g. Diary or Activity) before `popstate` fires, the delayed
 * `wvPage: 'main'` popstate event would otherwise close the newly opened tab.
 */

export function createNavHistoryGuard(initialPage = 'main') {
  let desiredPage = initialPage || 'main';
  let pendingBackCount = 0;
  let suppressedMainPops = 0;

  return {
    beginProgrammaticBack() {
      pendingBackCount += 1;
      desiredPage = 'main';
    },

    beginOpenPage(page) {
      const next = page || 'main';
      desiredPage = next;
      if (next !== 'main' && pendingBackCount > 0) {
        suppressedMainPops += pendingBackCount;
        pendingBackCount = 0;
      }
    },

    resetToMain() {
      desiredPage = 'main';
      pendingBackCount = 0;
      suppressedMainPops = 0;
    },

    resolvePopState(poppedPage) {
      const page = poppedPage || 'main';
      if (page === 'main' && suppressedMainPops > 0) {
        suppressedMainPops -= 1;
        if (desiredPage && desiredPage !== 'main') {
          return { action: 'restore_page', page: desiredPage };
        }
      }
      if (page === 'main' && pendingBackCount > 0) {
        pendingBackCount -= 1;
        return { action: 'apply', page: 'main' };
      }
      desiredPage = page;
      return { action: 'apply', page };
    },

    snapshot() {
      return { desiredPage, pendingBackCount, suppressedMainPops };
    },
  };
}
