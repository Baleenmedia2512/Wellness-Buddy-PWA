/**
 * Run: node --test frontend/src/features/wellness-score-sheet/domain/__tests__/wellnessScoreShareCaption.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatWellnessScoreWhatsAppNoticeLines,
  advanceWellnessScoreBaseline,
  mergeWellnessScoreShareBaseline,
} from '../wellnessScoreShareCaption.js';

describe('formatWellnessScoreWhatsAppNoticeLines', () => {
  it('formats earned / possible', () => {
    assert.deepEqual(
      formatWellnessScoreWhatsAppNoticeLines(450.4, 900),
      ['*Wellness Score*', '450 / 900'],
    );
  });

  it('returns empty when totals are missing or invalid', () => {
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(null, 900), []);
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(450, 0), []);
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines('x', 900), []);
  });

  it('shows an up arrow with points when the score increased', () => {
    assert.deepEqual(
      formatWellnessScoreWhatsAppNoticeLines(592, 1000, 40),
      ['*Wellness Score*', '592 / 1000 ⬆️ 40'],
    );
  });

  it('shows a down arrow with points when the score decreased', () => {
    assert.deepEqual(
      formatWellnessScoreWhatsAppNoticeLines(552, 1000, -20),
      ['*Wellness Score*', '552 / 1000 ⬇️ 20'],
    );
  });

  it('shows no arrow when unchanged, missing, or invalid', () => {
    const plain = ['*Wellness Score*', '592 / 1000'];
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(592, 1000, 0), plain);
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(592, 1000, null), plain);
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(592, 1000, undefined), plain);
    assert.deepEqual(formatWellnessScoreWhatsAppNoticeLines(592, 1000, 'x'), plain);
  });
});

describe('advanceWellnessScoreBaseline', () => {
  const DAY = '2026-12-03';

  it('first post of the day has nothing to compare', () => {
    const { state, delta } = advanceWellnessScoreBaseline(null, DAY, 552);
    assert.equal(delta, null);
    assert.deepEqual(state, { ymd: DAY, last: 552, prev: null });
  });

  it('next post with a higher score reports the increase', () => {
    const first = advanceWellnessScoreBaseline(null, DAY, 552);
    const second = advanceWellnessScoreBaseline(first.state, DAY, 592);
    assert.equal(second.delta, 40);
    assert.deepEqual(second.state, { ymd: DAY, last: 592, prev: 552 });
  });

  it('next post with a lower score reports the decrease', () => {
    const first = advanceWellnessScoreBaseline(null, DAY, 600);
    const second = advanceWellnessScoreBaseline(first.state, DAY, 580);
    assert.equal(second.delta, -20);
  });

  it('subsequent post with unchanged score clears previous arrow and shows only current score', () => {
    const first = advanceWellnessScoreBaseline(null, DAY, 552);
    const second = advanceWellnessScoreBaseline(first.state, DAY, 592);
    assert.equal(second.delta, 40);

    const thirdSameScore = advanceWellnessScoreBaseline(second.state, DAY, 592);
    assert.equal(thirdSameScore.delta, null);
    assert.deepEqual(thirdSameScore.state, { ymd: DAY, last: 592, prev: 592 });
    assert.deepEqual(
      formatWellnessScoreWhatsAppNoticeLines(592, 1000, thirdSameScore.delta),
      ['*Wellness Score*', '592 / 1000'],
    );
  });

  it('a new IST day starts fresh: no arrow on the first post', () => {
    const yesterday = { ymd: '2026-12-02', last: 900, prev: 800 };
    const { state, delta } = advanceWellnessScoreBaseline(yesterday, DAY, 100);
    assert.equal(delta, null);
    assert.deepEqual(state, { ymd: DAY, last: 100, prev: null });
  });

  it('rounds the earned score so the arrow matches the displayed numbers', () => {
    const first = advanceWellnessScoreBaseline(null, DAY, 551.6);
    const second = advanceWellnessScoreBaseline(first.state, DAY, 591.4);
    assert.equal(second.delta, 39);
  });

  it('ignores a missing or invalid score and keeps the stored state', () => {
    const stored = { ymd: DAY, last: 552, prev: null };
    assert.deepEqual(advanceWellnessScoreBaseline(stored, DAY, null), { state: stored, delta: null });
    assert.deepEqual(advanceWellnessScoreBaseline(stored, DAY, 'x'), { state: stored, delta: null });
    assert.deepEqual(advanceWellnessScoreBaseline(null, DAY, undefined), { state: null, delta: null });
    assert.deepEqual(advanceWellnessScoreBaseline(stored, '', 600), { state: stored, delta: null });
  });
});

describe('mergeWellnessScoreShareBaseline', () => {
  const DAY = '2026-12-12';

  it('seeds local cache from DB baseline on a new device so 405 -> 418 keeps +13', () => {
    const dbBaseline = { ymd: DAY, last: 405, prev: 366, sharedAt: 2000 };
    const seeded = mergeWellnessScoreShareBaseline(null, dbBaseline, DAY);
    assert.deepEqual(seeded, dbBaseline);

    const next = advanceWellnessScoreBaseline(seeded, DAY, 418);
    assert.equal(next.delta, 13);
    assert.deepEqual(
      formatWellnessScoreWhatsAppNoticeLines(418, 1000, next.delta),
      ['*Wellness Score*', '418 / 1000 ⬆️ 13'],
    );
  });

  it('prefers the newer sharedAt timestamp between local and DB', () => {
    const olderLocal = { ymd: DAY, last: 366, prev: null, sharedAt: 1000 };
    const newerRemote = { ymd: DAY, last: 405, prev: 366, sharedAt: 2000 };
    assert.deepEqual(mergeWellnessScoreShareBaseline(olderLocal, newerRemote, DAY), newerRemote);

    const newerLocalOffline = { ymd: DAY, last: 418, prev: 405, sharedAt: 3000 };
    assert.deepEqual(mergeWellnessScoreShareBaseline(newerLocalOffline, newerRemote, DAY), newerLocalOffline);
  });

  it('ignores baselines from another calendar date and preserves prev on equal timestamps', () => {
    const yesterdayLocal = { ymd: '2026-12-11', last: 900, prev: 800, sharedAt: 9999 };
    const todayRemote = { ymd: DAY, last: 405, prev: 366, sharedAt: 1000 };
    assert.deepEqual(mergeWellnessScoreShareBaseline(yesterdayLocal, todayRemote, DAY), todayRemote);

    const legacyLocal = { ymd: DAY, last: 405, prev: 366 };
    const remoteNoPrev = { ymd: DAY, last: 405, prev: null };
    assert.deepEqual(mergeWellnessScoreShareBaseline(legacyLocal, remoteNoPrev, DAY), { ymd: DAY, last: 405, prev: 366 });
  });
});
