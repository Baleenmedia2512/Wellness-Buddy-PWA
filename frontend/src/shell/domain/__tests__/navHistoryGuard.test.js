/**
 * Run: node --test frontend/src/shell/domain/__tests__/navHistoryGuard.test.js
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createNavHistoryGuard } from '../navHistoryGuard.js';

describe('createNavHistoryGuard', () => {
  it('applies normal Home back navigation once popstate arrives', () => {
    const guard = createNavHistoryGuard();
    guard.beginOpenPage('dashboard');
    guard.beginProgrammaticBack();

    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'apply',
      page: 'main',
    });
    assert.deepEqual(guard.snapshot(), {
      desiredPage: 'main',
      pendingBackCount: 0,
      suppressedMainPops: 0,
    });
  });

  it('prevents delayed Home popstate from closing a newly opened tab (Diary -> Home -> Activity)', () => {
    const guard = createNavHistoryGuard();
    guard.beginOpenPage('dashboard');
    guard.beginProgrammaticBack();
    guard.beginOpenPage('activity-report');

    // Delayed popstate from Home's async history.back() arrives after Activity already opened:
    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'restore_page',
      page: 'activity-report',
    });

    // Subsequent real hardware/browser Back from Activity still navigates to main:
    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'apply',
      page: 'main',
    });
  });

  it('handles multiple rapid Home -> tab switches without losing desiredPage', () => {
    const guard = createNavHistoryGuard();
    guard.beginOpenPage('dashboard');
    guard.beginProgrammaticBack();
    guard.beginOpenPage('activity-report');
    guard.beginProgrammaticBack();
    guard.beginOpenPage('events');

    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'restore_page',
      page: 'events',
    });
    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'restore_page',
      page: 'events',
    });
    assert.deepEqual(guard.resolvePopState('main'), {
      action: 'apply',
      page: 'main',
    });
  });
});
