/**
 * Run: node --test frontend/src/features/activity/utils/__tests__/activityReportPagination.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_REPORT_PAGE_SIZE,
  buildActivityReportPageNumbers,
  emptyActivityReportPagination,
  resolveActivityReportPageState,
} from '../activityReportPagination.js';

const makeRows = (count) => Array.from({ length: count }, (_, i) => ({
  userId: String(i + 1),
  memberName: `Member ${i + 1}`,
}));

describe('activityReportPagination', () => {
  it('defaults page size to 10 records', () => {
    assert.equal(ACTIVITY_REPORT_PAGE_SIZE, 10);
    assert.equal(emptyActivityReportPagination().pageSize, 10);
  });

  it('keeps 10 or fewer records on a single page without extra pages', () => {
    const rows = makeRows(10);
    const state = resolveActivityReportPageState(rows, null, 1);
    assert.equal(state.records.length, 10);
    assert.equal(state.pagination.totalRecords, 10);
    assert.equal(state.pagination.totalPages, 1);
    assert.equal(state.pagination.hasNextPage, false);
    assert.equal(state.pagination.hasPreviousPage, false);
  });

  it('paginates 10 by 10 when there are more than 10 records without apiPagination', () => {
    const rows = makeRows(25);
    const page1 = resolveActivityReportPageState(rows, null, 1);
    assert.equal(page1.records.length, 10);
    assert.equal(page1.records[0].memberName, 'Member 1');
    assert.equal(page1.records[9].memberName, 'Member 10');
    assert.deepEqual(page1.pagination, {
      totalRecords: 25,
      totalPages: 3,
      currentPage: 1,
      pageSize: 10,
      hasNextPage: true,
      hasPreviousPage: false,
    });

    const page2 = resolveActivityReportPageState(rows, null, 2);
    assert.equal(page2.records.length, 10);
    assert.equal(page2.records[0].memberName, 'Member 11');
    assert.equal(page2.records[9].memberName, 'Member 20');
    assert.equal(page2.pagination.hasNextPage, true);
    assert.equal(page2.pagination.hasPreviousPage, true);

    const page3 = resolveActivityReportPageState(rows, null, 3);
    assert.equal(page3.records.length, 5);
    assert.equal(page3.records[0].memberName, 'Member 21');
    assert.equal(page3.records[4].memberName, 'Member 25');
    assert.equal(page3.pagination.hasNextPage, false);
    assert.equal(page3.pagination.hasPreviousPage, true);
  });

  it('preserves server-sliced 10-record pages when apiPagination is returned', () => {
    const page2Rows = makeRows(10);
    const state = resolveActivityReportPageState(
      page2Rows,
      {
        totalRecords: 23,
        totalPages: 3,
        currentPage: 2,
        pageSize: 10,
        hasNextPage: true,
        hasPreviousPage: true,
      },
      2,
    );
    assert.equal(state.records.length, 10);
    assert.equal(state.pagination.currentPage, 2);
    assert.equal(state.pagination.totalPages, 3);
    assert.equal(state.pagination.totalRecords, 23);
    assert.equal(state.pagination.hasNextPage, true);
    assert.equal(state.pagination.hasPreviousPage, true);
  });

  it('slices locally if an endpoint returns more rows than pageSize despite apiPagination', () => {
    const allRows = makeRows(15);
    const state = resolveActivityReportPageState(
      allRows,
      {
        totalRecords: 15,
        totalPages: 2,
        currentPage: 2,
        pageSize: 10,
      },
      2,
    );
    assert.equal(state.records.length, 5);
    assert.equal(state.records[0].memberName, 'Member 11');
    assert.equal(state.pagination.hasNextPage, false);
    assert.equal(state.pagination.hasPreviousPage, true);
  });

  it('builds compact page number sequences with gaps for large page counts', () => {
    assert.deepEqual(buildActivityReportPageNumbers(1, 0), []);
    assert.deepEqual(buildActivityReportPageNumbers(2, 5), [1, 2, 3, 4, 5]);
    assert.deepEqual(buildActivityReportPageNumbers(1, 10), [1, 2, '…', 10]);
    assert.deepEqual(buildActivityReportPageNumbers(5, 10), [1, '…', 4, 5, 6, '…', 10]);
  });
});
