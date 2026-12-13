/**
 * Run: node --test backend/features/payments/__tests__/report-access.handler.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMUNITY_POSITION_REQUIRED_MESSAGE,
  getReportAccess,
  startReportTrial,
} from '../api/report-access.handler.js';
import { ValidationError } from '../../../shared/lib/ValidationError.js';

describe('startReportTrial', () => {
  it('saves the start once and keeps that window on a second tap', async () => {
    let stored = null;
    const deps = {
      readStart: async () => stored,
      saveStart: async () => {
        stored = '2026-11-05T02:00:00.000Z';
        return stored;
      },
      todayYmd: '2026-11-05',
      readCommunityPosition: async () => 'ASSOCIATE',
    };
    const first = await startReportTrial({ userId: 42 }, deps);
    const second = await startReportTrial({ userId: 42 }, deps);
    assert.equal(first.body.data.access, 'trial');
    assert.equal(first.body.data.daysLeft, 14);
    assert.equal(first.body.data.canSeeDetails, true);
    assert.equal(first.body.data.expiresAtDisplay, '19 Nov 2026, 12:00 AM');
    assert.deepEqual(second.body.data, first.body.data);
  });

  it('does not start a trial until Community Position is filled', async () => {
    let saved = false;
    await assert.rejects(
      () => startReportTrial({ userId: 42 }, {
        readStart: async () => null,
        readCommunityPosition: async () => '',
        saveStart: async () => {
          saved = true;
          return '2026-11-05T02:00:00.000Z';
        },
        todayYmd: '2026-11-05',
      }),
      (error) => error instanceof ValidationError
        && error.status === 422
        && error.message === COMMUNITY_POSITION_REQUIRED_MESSAGE,
    );
    assert.equal(saved, false);
  });
});

describe('getReportAccess', () => {
  it('reports an ended trial without creating a new one', async () => {
    const result = await getReportAccess({ userId: 7 }, {
      readStart: async () => '2026-11-05T02:00:00.000Z',
      todayYmd: '2026-11-19',
    });
    assert.equal(result.body.data.access, 'ended');
    assert.equal(result.body.data.daysLeft, 0);
    assert.equal(result.body.data.canSeeDetails, false);
  });

  it('reports none when no trial has started', async () => {
    const result = await getReportAccess({ userId: 7 }, {
      readStart: async () => null,
      todayYmd: '2026-11-13',
    });
    assert.equal(result.body.data.access, 'none');
    assert.equal(result.body.data.canSeeDetails, false);
  });
});
