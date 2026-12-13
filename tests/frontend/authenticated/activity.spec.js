/**
 * tests/frontend/authenticated/activity.spec.js
 * E2E test suite for Activity Module.
 * 
 *
 * Requirements Covered:
 * - ACT-001: Initial Load and Elements Visibility
 * - ACT-002: Team Scope Toggles
 * - ACT-003: Date Range Filters (Yesterday & Custom)
 * - ACT-004: Category Switching & Dynamic Table Headers
 * - ACT-005: Data Fetching (Weight - Today - Mine)
 * - ACT-006: Data Fetching (Water - Yesterday - Direct Team)
 * - ACT-007: Empty State Handling
 * - ACT-008: Refresh Button
 * - ACT-009: Search Functionality
 * - ACT-010: Pagination
 * - ACT-011: Export Report
 * - ACT-012: Sorting Columns
 * - ACT-013: API Error Handling
 * - ACT-014: Role-Based Scope Visibility (No Team)
 * - ACT-015: Hide and Unhide Inactive Users Permission Check
 * - ACT-016: Filter Activity Report Records by Member Type
 * - ACT-017: Filter Activity Report Records by Level
 * - ACT-018: Filter Activity Report Records by Club
 * - ACT-019: Phone Contact Actions (WhatsApp and Call Icons)
 */

const { test, expect } = require('@playwright/test');

// Base response we can merge overlays into
const baseReportResponse = {
  success: true,
  summary: { attendance: 14, weight: 5, education: 10, breakfast: 2, lunch: 4, dinner: 1, water: 12, calories: 7 },
  teamScopeCounts: { hasTeam: true, mine: 5, direct: 15, full: 41 },
  members: [],
  stats: {},
  records: [],
  availableFilters: {
    memberType: ['member', 'sponsor'],
    level: [1, 2],
    clubName: ['Downtown Club', 'City Center']
  },
  pagination: {
    totalRecords: 0,
    totalPages: 0,
    currentPage: 1,
    pageSize: 20,
    hasNextPage: false,
    hasPreviousPage: false
  }
};

/** Activity Report filters are <select>s inside aria-label="Report filters". */
function reportFilterSelects(page) {
  return page.locator('section[aria-label="Report filters"] select');
}

function datePresetBtn(page, name) {
  return page.locator('section[aria-label="Report filters"]').getByRole('button', { name, exact: true });
}

function customDateBtn(page) {
  return page.locator('section[aria-label="Report filters"]').getByRole('button', { name: /Custom|Choose custom/i });
}

function teamSelect(page) {
  return page.locator('section[aria-label="Report filters"] label').filter({ hasText: 'Team' }).locator('select');
}

function categorySelect(page) {
  return page.locator('section[aria-label="Report filters"] label').filter({ hasText: 'Category' }).locator('select');
}

function attendanceSelect(page) {
  return page.locator('section[aria-label="Report filters"] label').filter({ hasText: 'Attendance' }).locator('select');
}

test.describe('Activity Report Module', () => {
  test.use({ storageState: 'playwright/.auth/user.json' });

  test.beforeEach(async ({ page }) => {
    // Mock authentication and user lookup to ensure the app loads
    await page.route('**/api/user/verify-session*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          userId: 99999,
          user: { id: 99999, UserId: 99999, UserName: 'Test User', phone: '+1234567890', role: 'coach', email: 'test@example.com' }
        })
      });
    });

    await page.route('**/api/user/lookup*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          isActive: true,
          details: { id: 99999, role: 'coach' }
        })
      });
    });

    await page.route('**/api/user/consent-status*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, consentRequired: false })
      });
    });

    await page.route('**/api/user/status*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ setupComplete: true, isActive: true })
      });
    });

    await page.route('**/api/user/profile*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            profileComplete: true,
            userName: 'Test User',
            email: 'test@example.com',
            phoneNumber: '+1234567890',
            physicalActivityLevel: 'moderate',
            // Required so onboarding Transformation Photos gate does not block nav tabs
            transformationPhotos: {
              left: 'https://example.com/left.jpg',
              front: 'https://example.com/front.jpg',
              right: 'https://example.com/right.jpg',
            },
          }
        })
      });
    });

    // Intercept API calls for activity report
    await page.route('**/api/activity/report*', async route => {
      const url = new URL(route.request().url());
      const activityType = url.searchParams.get('activityType');
      const teamScope = url.searchParams.get('teamScope') || 'mine';
      const dateRange = url.searchParams.get('dateRange') || 'today';
      const pageNum = parseInt(url.searchParams.get('page')) || 1;
      const exportAll = url.searchParams.get('exportAll') === '1';
      const search = url.searchParams.get('search') || '';

      // Create a response payload depending on query parameters
      let response = {
        ...baseReportResponse,
        pagination: { ...baseReportResponse.pagination }
      };

      if (activityType === 'bootstrap') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(response)
        });
      }

      if (activityType === 'weight') {
        if (teamScope === 'mine' && dateRange === 'today') {
          response.records = [{
            userId: '1', memberName: 'Clara K', weight: 78.8, clubName: 'Remote',
            date: '2026-08-24', time: '07:10:38', sponsorName: 'N/A',
            coachName: 'Coach X', phone: '9050000000', city: 'Seegampatti', village: 'Pudu Colony'
          }];
          response.pagination.totalRecords = 1;
          response.pagination.totalPages = 1;
        }
      } else if (activityType === 'water') {
        if (teamScope === 'direct' && dateRange === 'yesterday') {
          response.records = [{
            userId: '2', memberName: 'John Doe', waterLiters: 2.5, clubName: 'Wellness Club',
            date: '2026-08-23', time: '14:20:00', sponsorName: 'Sponsor Y',
            coachName: 'Coach Z', phone: '9000000000', city: 'Chennai', village: 'N/A'
          }];
          response.pagination.totalRecords = 1;
          response.pagination.totalPages = 1;
        }
      } else if (activityType === 'education') {
        const filterMemberType = url.searchParams.get('filter_memberType');
        const filterLevel = url.searchParams.get('filter_level');
        const filterClubName = url.searchParams.get('filter_clubName');

        if (filterMemberType || filterLevel || filterClubName) {
          let testRecords = [
            { userId: '101', memberName: 'Alice Customer', memberType: 'member', level: 1, clubName: 'Downtown Club', date: '2026-08-24', time: '10:00' },
            { userId: '102', memberName: 'Bob Sponsor', memberType: 'sponsor', level: 1, clubName: 'Downtown Club', date: '2026-08-24', time: '10:05' },
            { userId: '103', memberName: 'Level Two User', memberType: 'member', level: 2, clubName: 'City Center', date: '2026-08-24', time: '10:10' }
          ];

          if (filterMemberType) {
            testRecords = testRecords.filter(r => r.memberType.toLowerCase() === filterMemberType.toLowerCase());
          }
          if (filterLevel) {
            testRecords = testRecords.filter(r => String(r.level) === String(filterLevel));
          }
          if (filterClubName) {
            testRecords = testRecords.filter(r => r.clubName.toLowerCase() === filterClubName.toLowerCase());
          }

          response.records = testRecords;
          response.pagination = { totalRecords: testRecords.length, totalPages: 1, currentPage: 1, pageSize: 20, hasNextPage: false, hasPreviousPage: false };
        } else if (pageNum === 1) {
          response.records = [
            { userId: '101', memberName: 'Alice Customer', memberType: 'member', level: 1, clubName: 'Downtown Club', date: '2026-08-24', time: '10:00' },
            { userId: '102', memberName: 'Bob Sponsor', memberType: 'sponsor', level: 1, clubName: 'Downtown Club', date: '2026-08-24', time: '10:05' },
            { userId: '103', memberName: 'Level Two User', memberType: 'member', level: 2, clubName: 'City Center', date: '2026-08-24', time: '10:10' },
            ...Array.from({ length: 7 }).map((_, i) => ({
              userId: `${i}`, memberName: `User ${i}`, memberType: 'member', level: 1, clubName: 'Remote', date: '2026-08-24', time: '10:00'
            }))
          ];
          response.pagination = { totalRecords: 20, totalPages: 2, currentPage: 1, pageSize: 10, hasNextPage: true, hasPreviousPage: false };
        } else if (pageNum === 2) {
          response.records = Array.from({ length: 10 }).map((_, i) => ({
            userId: `${i+10}`, memberName: `User ${i+10}`, clubName: 'Remote', date: '2026-08-24', time: '10:00'
          }));
          response.pagination = { totalRecords: 20, totalPages: 2, currentPage: 2, pageSize: 10, hasNextPage: false, hasPreviousPage: true };
        }

        if (search === 'Clara') {
          response.records = [{ userId: '1', memberName: 'Clara K', clubName: 'Remote', date: '2026-08-24', time: '10:00' }];
          response.pagination = { totalRecords: 1, totalPages: 1, currentPage: 1, pageSize: 10, hasNextPage: false, hasPreviousPage: false };
        }
      }

      if (exportAll) {
        // Return 15 records for export test
        response.records = Array.from({ length: 15 }).map((_, i) => ({
          userId: `${i}`, memberName: `Export User ${i}`, clubName: 'Remote', date: '2026-08-24', time: '10:00'
        }));
      }

      // Empty states fallback
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(response)
      });
    });

    // We also need to mock teamSearchService / team check
    await page.route('**/api/users/team-search?*', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, teamMembers: [{ id: '2' }] })
      });
    });

    await page.route('**/api/team/has-members*', route => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, hasTeamMembers: true })
      });
    });

    // Navigate and go to Activity Tab
    await page.goto('/');
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible();
    await activityTab.click();
    await expect(page.getByRole('heading', { name: 'Activity Report' })).toBeVisible();
    await expect(page.getByLabel('Report filters')).toBeVisible();
  });

  test('ACT-001 Initial Load and Elements Visibility', async ({ page }) => {
    await expect(datePresetBtn(page, 'Today')).toBeVisible();
    await expect(datePresetBtn(page, 'Yesterday')).toBeVisible();
    await expect(customDateBtn(page)).toBeVisible();

    await expect(teamSelect(page)).toBeVisible();
    await expect(teamSelect(page).locator('option[value="mine"]')).toHaveCount(1);
    await expect(teamSelect(page).locator('option[value="direct"]')).toHaveCount(1);
    await expect(teamSelect(page).locator('option[value="full"]')).toHaveCount(1);

    await expect(categorySelect(page)).toBeVisible();
    for (const value of ['attendance', 'weight', 'education', 'breakfast', 'lunch', 'dinner', 'water', 'calories']) {
      await expect(categorySelect(page).locator(`option[value="${value}"]`)).toHaveCount(1);
    }
  });

  test('ACT-002 Team Scope Toggles', async ({ page }) => {
    await teamSelect(page).selectOption('mine');
    await expect(teamSelect(page)).toHaveValue('mine');

    await teamSelect(page).selectOption('direct');
    await expect(teamSelect(page)).toHaveValue('direct');

    await teamSelect(page).selectOption('full');
    await expect(teamSelect(page)).toHaveValue('full');
  });

  test('ACT-003 Date Range Filters (Yesterday & Custom)', async ({ page }) => {
    await datePresetBtn(page, 'Yesterday').click();
    await expect(datePresetBtn(page, 'Yesterday')).toHaveClass(/bg-green-600/);

    await expect(customDateBtn(page)).toBeEnabled();
    await customDateBtn(page).click();
    await expect(customDateBtn(page)).toHaveClass(/bg-green-600/);

    // Custom opens DateRangePicker — pick start then end day in the calendar grid
    const calendar = page.locator('.grid.grid-cols-7').last();
    await expect(calendar).toBeVisible();
    const dayBtns = calendar.locator('button:not([disabled])');
    await expect(dayBtns.first()).toBeVisible();
    await dayBtns.nth(0).click();
    await dayBtns.nth(Math.min(2, await dayBtns.count() - 1)).click();
  });

  test('ACT-004 Category Switching & Dynamic Table Headers', async ({ page }) => {
    await categorySelect(page).selectOption('weight');
    await expect(page.getByRole('heading', { name: /Weight · Posted/i })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Weight (kg)', exact: true })).toBeVisible();

    await categorySelect(page).selectOption('breakfast');
    await expect(page.getByRole('heading', { name: /Breakfast · Posted/i })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Meal', exact: true })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Calories', exact: true })).toBeVisible();

    await categorySelect(page).selectOption('water');
    await expect(page.getByRole('heading', { name: /Water · Posted/i })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Water (L)', exact: true })).toBeVisible();
  });

  test('ACT-005 Data Fetching (Weight - Today - Mine)', async ({ page }) => {
    await teamSelect(page).selectOption('mine');
    await datePresetBtn(page, 'Today').click();
    await categorySelect(page).selectOption('weight');

    await expect(page.getByRole('cell', { name: 'Clara K', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: '78.8', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Remote', exact: true })).toBeVisible();
  });

  test('ACT-006 Data Fetching (Water - Yesterday - Direct Team)', async ({ page }) => {
    await teamSelect(page).selectOption('direct');
    await datePresetBtn(page, 'Yesterday').click();
    await categorySelect(page).selectOption('water');

    await expect(page.getByRole('cell', { name: 'John Doe', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: '2.5', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'Wellness Club', exact: true })).toBeVisible();
  });

  test('ACT-007 Empty State Handling', async ({ page }) => {
    // For lunch, we didn't mock any records, so it will return empty array
    await categorySelect(page).selectOption('lunch');
    await expect(page.getByText('No records found')).toBeVisible();
  });

  test('ACT-008 Refresh Button', async ({ page }) => {
    // Wait until activity report header and initial records load
    const heading = page.getByRole('heading', { name: 'Activity Report' });
    await expect(heading).toBeVisible({ timeout: 10000 });

    // Locate the refresh button adjacent to the 'Activity Report' heading
    const headerRefresh = heading.locator('../..').locator('button').first();
    await expect(headerRefresh).toBeVisible();

    const requestPromise = page.waitForRequest(
      request => request.url().includes('api/activity/report') && request.method() === 'GET',
      { timeout: 15000 }
    );

    await headerRefresh.click({ force: true });

    const request = await requestPromise;
    expect(request.url()).toContain('api/activity/report');
  });

  test('ACT-009 Search Functionality', async ({ page }) => {
    // Stay on Education (default) and wait for search debounce request
    let capturedSearchParam = null;
    const searchRequestPromise = page.waitForRequest((request) => {
      const url = request.url();
      if (!url.includes('/api/activity/report')) return false;
      const urlObj = new URL(url);
      capturedSearchParam = urlObj.searchParams.get('search');
      return capturedSearchParam === 'Clara';
    }, { timeout: 15000 });

    const searchInput = page.getByPlaceholder('Search name or phone');
    await expect(searchInput).toBeVisible();
    await searchInput.click();
    await searchInput.fill('');
    await searchInput.pressSequentially('Clara', { delay: 40 });

    await searchRequestPromise;
    expect(capturedSearchParam).toBe('Clara');
    await expect(page.getByRole('cell', { name: 'Clara K', exact: true })).toBeVisible();
  });

  test('ACT-010 Pagination', async ({ page }) => {
    await categorySelect(page).selectOption('education');
    const searchInput = page.getByPlaceholder('Search name or phone');
    if (await searchInput.inputValue()) {
      await searchInput.clear();
      await page.waitForTimeout(400);
    }

    await expect(page.getByRole('cell', { name: 'User 0', exact: true })).toBeVisible();
    await expect(page.getByText('Showing 1 to 10 of 20 records')).toBeVisible();

    let capturedPage = null;
    const page2RequestPromise = page.waitForRequest(request => {
      const url = request.url();
      if (url.includes('/api/activity/report') && url.includes('page=')) {
        const urlObj = new URL(url);
        capturedPage = urlObj.searchParams.get('page');
        return capturedPage === '2';
      }
      return false;
    }, { timeout: 5000 });

    await page.getByRole('button', { name: 'Next' }).click();

    await page2RequestPromise;
    expect(capturedPage).toBe('2');

    await expect(page.getByRole('cell', { name: 'User 10', exact: true })).toBeVisible();
    await expect(page.getByText('Showing 11 to 20 of 20 records')).toBeVisible();
  });

  test('ACT-011 Export Report', async ({ page }) => {
    await categorySelect(page).selectOption('education');
    await expect(page.getByRole('cell', { name: 'User 0', exact: true })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export report/i }).click();

    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('activity-report-education');
    expect(download.suggestedFilename()).toContain('.csv');
  });

  test('ACT-012 Sorting Columns', async ({ page }) => {
    // Default category is already Education — wait for rows, then sort
    await expect(page.getByRole('cell', { name: 'User 0', exact: true })).toBeVisible();

    const memberNameHeader = page.getByRole('columnheader', { name: /Member Name/i });

    const sortAscPromise = page.waitForRequest((request) => {
      const url = request.url();
      return url.includes('/api/activity/report') &&
        url.includes('sort=memberName') &&
        url.includes('sortDir=asc');
    }, { timeout: 20000 });
    await memberNameHeader.click();
    await sortAscPromise;
    await expect(memberNameHeader).toContainText('↑');

    const sortDescPromise = page.waitForRequest((request) => {
      const url = request.url();
      return url.includes('/api/activity/report') &&
        url.includes('sort=memberName') &&
        url.includes('sortDir=desc');
    }, { timeout: 20000 });
    await memberNameHeader.click();
    await sortDescPromise;
    await expect(memberNameHeader).toContainText('↓');
  });

  test('ACT-013 API Error Handling', async ({ page }) => {
    await page.route('**/api/activity/report*', async (route) => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('activityType') === 'water') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Simulated Server Error' })
        });
        return;
      }
      await route.fallback();
    });

    await expect(categorySelect(page)).toBeEnabled();
    await categorySelect(page).selectOption('water');
    await expect(page.getByText('Simulated Server Error')).toBeVisible();
  });

  test('ACT-014 Role-Based Scope Visibility (No Team)', async ({ page }) => {
    await page.route('**/api/activity/report*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          summary: { weight: 0, education: 0, breakfast: 0, lunch: 0, dinner: 0, water: 0, calories: 0 },
          records: [],
          teamScopeCounts: {
            hasTeam: false,
            mine: 10,
            direct: 0,
            full: 0
          },
          pagination: { ...baseReportResponse.pagination }
        })
      });
    });

    await page.reload();
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible();
    await activityTab.click();
    await expect(page.getByLabel('Report filters')).toBeVisible();

    // Team scope select is hidden when hasTeam is false (Category + Attendance only)
    await expect(reportFilterSelects(page)).toHaveCount(2);
    await expect(page.locator('section[aria-label="Report filters"] option[value="mine"]')).toHaveCount(0);
    await expect(attendanceSelect(page).locator('option[value="posted"]')).toHaveCount(1);
  });

  test('ACT-015 Hide and Unhide Inactive Users Permission Check', async ({ page }) => {
    let isHidden = false;
    let currentRole = 'coach';

    // 1. Intercept user session & lookup dynamically based on currentRole
    await page.route('**/api/user/verify-session*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          userId: 99999,
          user: { id: 99999, UserId: 99999, UserName: 'Test User', phone: '+1234567890', role: currentRole, email: 'test@example.com' }
        })
      });
    });

    await page.route('**/api/user/lookup*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          isActive: true,
          details: { id: 99999, role: currentRole }
        })
      });
    });

    await page.route('**/api/team/has-members*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, hasTeamMembers: currentRole !== 'user' })
      });
    });

    // 2. Intercept hidden-users API endpoints
    await page.route('**/api/activity/report/hidden-users*', async (route) => {
      const method = route.request().method();
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            members: isHidden ? [{ userId: 101, memberName: 'Inactive Member', communityId: 'WB101' }] : []
          })
        });
        return;
      }
      if (method === 'POST') {
        isHidden = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, message: 'User hidden successfully' })
        });
        return;
      }
      if (method === 'DELETE') {
        isHidden = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, message: 'User unhidden successfully' })
        });
        return;
      }
      await route.fallback();
    });

    // 3. Intercept report details to provide records under Not Posted attendance
    await page.route('**/api/activity/report*', async (route) => {
      const url = new URL(route.request().url());
      const activityType = url.searchParams.get('activityType');
      const attendance = url.searchParams.get('attendance') || url.searchParams.get('attendanceStatus');

      if (activityType === 'bootstrap') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ...baseReportResponse,
            hiddenCount: isHidden ? 1 : 0,
            teamScopeCounts: { hasTeam: true, mine: 1, direct: 1, full: 1 }
          })
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...baseReportResponse,
          hiddenCount: isHidden ? 1 : 0,
          teamScopeCounts: { hasTeam: true, mine: 1, direct: 1, full: 1 },
          records: !isHidden
            ? [{ userId: 101, memberName: 'Inactive Member', memberType: 'member', level: 1, date: '2026-08-24', time: '10:00', phone: '9000000000' }]
            : [],
          pagination: { totalRecords: isHidden ? 0 : 1, totalPages: isHidden ? 0 : 1, currentPage: 1, pageSize: 20 }
        })
      });
    });

    // --- PART 1: AUTHORIZED ROLE (Coach / Admin / Developer / Upline / Sponsor) ---
    currentRole = 'coach';
    isHidden = false;

    await page.reload();
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible({ timeout: 15000 });
    await activityTab.click();

    await categorySelect(page).selectOption('education');
    await attendanceSelect(page).selectOption('not_posted');

    const memberCell = page.getByRole('cell', { name: 'Inactive Member', exact: true });
    await expect(memberCell).toBeVisible({ timeout: 15000 });
    await expect(memberCell).toHaveAttribute('title', 'Press and hold name to hide');

    // Touch long-press gesture (700ms timer)
    await memberCell.evaluate((el) => {
      const touch = new Touch({
        identifier: Date.now(),
        target: el,
        clientX: 100,
        clientY: 100,
        screenX: 100,
        screenY: 100,
        pageX: 100,
        pageY: 100,
      });
      el.dispatchEvent(new TouchEvent('touchstart', {
        cancelable: true,
        bubbles: true,
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
      }));
    });
    await page.waitForTimeout(850);

    const hideUserMenuBtn = page.getByRole('button', { name: 'Hide User' });
    await expect(hideUserMenuBtn).toBeVisible({ timeout: 10000 });
    await memberCell.evaluate((el) => {
      el.dispatchEvent(new TouchEvent('touchend', { cancelable: true, bubbles: true }));
    });

    // Click Hide User
    await hideUserMenuBtn.click();
    await expect(memberCell).not.toBeVisible({ timeout: 10000 });

    // Open Unhide modal and restore member
    const unhideBtn = page.getByRole('button', { name: 'Unhide' });
    await expect(unhideBtn).toBeVisible({ timeout: 10000 });
    await unhideBtn.click();

    const modalHeading = page.getByRole('heading', { name: 'Hidden Users' });
    await expect(modalHeading).toBeVisible({ timeout: 10000 });

    const restoreBtn = page.getByRole('button', { name: 'Unhide Inactive Member' });
    await expect(restoreBtn).toBeVisible({ timeout: 10000 });
    await restoreBtn.click();

    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(modalHeading).not.toBeVisible({ timeout: 10000 });

    // --- PART 2: ACTIVE MEMBERS (Posted Attendance - Cannot Hide) ---
    isHidden = false;

    await attendanceSelect(page).selectOption('posted');

    const activeCell = page.getByRole('cell', { name: 'Inactive Member', exact: true });
    await expect(activeCell).toBeVisible({ timeout: 15000 });
    await expect(activeCell).not.toHaveAttribute('title', 'Press and hold name to hide');

    // Long press touch gesture should NOT open Hide menu for posted/active members
    await activeCell.evaluate((el) => {
      const touch = new Touch({
        identifier: Date.now(),
        target: el,
        clientX: 100,
        clientY: 100,
        screenX: 100,
        screenY: 100,
        pageX: 100,
        pageY: 100,
      });
      el.dispatchEvent(new TouchEvent('touchstart', {
        cancelable: true,
        bubbles: true,
        touches: [touch],
        targetTouches: [touch],
        changedTouches: [touch],
      }));
    });
    await page.waitForTimeout(850);
    await activeCell.evaluate((el) => {
      el.dispatchEvent(new TouchEvent('touchend', { cancelable: true, bubbles: true }));
    });

    await expect(page.getByRole('button', { name: 'Hide User' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Unhide' })).not.toBeVisible();
  });

  test('ACT-016 Filter Activity Report Records by Member Type', async ({ page }) => {
    await page.goto('/');
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible({ timeout: 15000 });
    await activityTab.click();

    // Verify initial load has both Customer and Sponsor records visible
    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Bob Sponsor', exact: true })).toBeVisible({ timeout: 15000 });

    const filtersBtn = page.getByRole('button', { name: /Open more filters|More/i });
    await expect(filtersBtn).toBeVisible({ timeout: 10000 });
    await filtersBtn.click();

    const sheetHeading = page.getByRole('heading', { name: 'More filters' });
    await expect(sheetHeading).toBeVisible({ timeout: 10000 });

    // 1. Filter by Sponsor member type
    const sponsorChip = page.locator('button[aria-label="Add Type Sponsor"]');
    await expect(sponsorChip).toBeVisible({ timeout: 10000 });
    await sponsorChip.click();

    const applyBtn = page.getByRole('button', { name: /^Apply/i });
    await expect(applyBtn).toBeEnabled({ timeout: 10000 });
    await applyBtn.click();

    await expect(page.getByRole('cell', { name: 'Bob Sponsor', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).not.toBeVisible({ timeout: 15000 });

    // 2. Filter by Customer (member) member type
    await filtersBtn.click();
    await expect(sheetHeading).toBeVisible({ timeout: 10000 });

    const clearAllBtn = page.getByRole('button', { name: 'Clear all' });
    await clearAllBtn.click();

    const customerChip = page.locator('button[aria-label="Add Type Customer"]');
    await expect(customerChip).toBeVisible({ timeout: 10000 });
    await customerChip.click();

    await expect(applyBtn).toBeEnabled({ timeout: 10000 });
    await applyBtn.click();

    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Bob Sponsor', exact: true })).not.toBeVisible({ timeout: 15000 });
  });

  test('ACT-017 Filter Activity Report Records by Level', async ({ page }) => {
    await page.goto('/');
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible({ timeout: 15000 });
    await activityTab.click();

    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Level Two User', exact: true })).toBeVisible({ timeout: 15000 });

    const filtersBtn = page.getByRole('button', { name: /Open more filters|More/i });
    await expect(filtersBtn).toBeVisible({ timeout: 10000 });
    await filtersBtn.click();

    const sheetHeading = page.getByRole('heading', { name: 'More filters' });
    await expect(sheetHeading).toBeVisible({ timeout: 10000 });

    const level2Chip = page.locator('button[aria-label="Add Level 2"]');
    await expect(level2Chip).toBeVisible({ timeout: 10000 });
    await level2Chip.click();

    const applyBtn = page.getByRole('button', { name: /^Apply/i });
    await expect(applyBtn).toBeEnabled({ timeout: 10000 });
    await applyBtn.click();

    await expect(page.getByRole('cell', { name: 'Level Two User', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).not.toBeVisible({ timeout: 15000 });
  });

  test('ACT-018 Filter Activity Report Records by Club', async ({ page }) => {
    await page.goto('/');
    const activityTab = page.getByRole('button', { name: 'Activity Report' });
    await expect(activityTab).toBeVisible({ timeout: 15000 });
    await activityTab.click();

    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Level Two User', exact: true })).toBeVisible({ timeout: 15000 });

    const filtersBtn = page.getByRole('button', { name: /Open more filters|More/i });
    await expect(filtersBtn).toBeVisible({ timeout: 10000 });
    await filtersBtn.click();

    const sheetHeading = page.getByRole('heading', { name: 'More filters' });
    await expect(sheetHeading).toBeVisible({ timeout: 10000 });

    const cityClubChip = page.locator('button[aria-label="Add Club City Center"]');
    await expect(cityClubChip).toBeVisible({ timeout: 10000 });
    await cityClubChip.click();

    const applyBtn = page.getByRole('button', { name: /^Apply/i });
    await expect(applyBtn).toBeEnabled({ timeout: 10000 });
    await applyBtn.click();

    await expect(page.getByRole('cell', { name: 'Level Two User', exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('cell', { name: 'Alice Customer', exact: true })).not.toBeVisible({ timeout: 15000 });
  });

  test('ACT-019 Phone Contact Actions (WhatsApp and Call Icons)', async ({ page }) => {
    await teamSelect(page).selectOption('mine');
    await datePresetBtn(page, 'Today').click();
    await categorySelect(page).selectOption('weight');

    await expect(page.getByRole('cell', { name: 'Clara K', exact: true })).toBeVisible({ timeout: 15000 });

    const callBtn = page.getByRole('button', { name: 'Call 9050000000' });
    const whatsappBtn = page.getByRole('button', { name: 'WhatsApp 9050000000' });

    await expect(callBtn).toBeVisible();
    await expect(whatsappBtn).toBeVisible();

    // Track window.open calls for WhatsApp chat link
    let openedUrl = null;
    await page.exposeFunction('trackWindowOpen', (url) => {
      openedUrl = url;
    });
    await page.addInitScript(() => {
      const origOpen = window.open;
      window.open = function (url, target, features) {
        if (window.trackWindowOpen) window.trackWindowOpen(url);
        return origOpen ? origOpen.call(window, url, target, features) : null;
      };
    });

    const [popup] = await Promise.all([
      page.waitForEvent('popup').catch(() => null),
      whatsappBtn.click(),
    ]);

    if (popup) {
      expect(popup.url()).toMatch(/whatsapp\.com|wa\.me/);
    }

    await expect(callBtn).toBeEnabled();
  });
});