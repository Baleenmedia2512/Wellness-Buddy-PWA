/**
 * Run: node --test backend/features/module-performance/__tests__/modulePerformance.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDurationSummary,
  normalizeListEventsQuery,
  normalizeRecordEventInput,
} from '../domain/modulePerformance.rules.js';

describe('normalizeRecordEventInput', () => {
  it('accepts a valid home take-photo sample', () => {
    const parsed = normalizeRecordEventInput({
      userId: 42,
      moduleKey: 'home',
      actionKey: 'home.take_photo.open_camera',
      durationMs: 312,
      triggerSource: 'user_tap',
      platform: 'android',
      appVersion: '3.6.1',
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.userId, 42);
    assert.equal(parsed.value.durationMs, 312);
    assert.equal(parsed.value.actionKey, 'home.take_photo.open_camera');
  });

  it('rejects unknown actions', () => {
    const parsed = normalizeRecordEventInput({
      userId: 1,
      moduleKey: 'home',
      actionKey: 'home.unknown',
      durationMs: 10,
    });
    assert.equal(parsed.ok, false);
  });

  it('rejects oversized duration', () => {
    const parsed = normalizeRecordEventInput({
      userId: 1,
      moduleKey: 'home',
      actionKey: 'home.take_photo.open_camera',
      durationMs: 999999,
    });
    assert.equal(parsed.ok, false);
  });
});

describe('normalizeListEventsQuery', () => {
  it('requires viewer and target user ids', () => {
    assert.equal(normalizeListEventsQuery({}).ok, false);
    assert.equal(normalizeListEventsQuery({ viewerUserId: 1 }).ok, false);
  });

  it('accepts date bounds', () => {
    const parsed = normalizeListEventsQuery({
      viewerUserId: 1,
      userId: 2,
      from: '2026-03-18T00:00:00.000Z',
      to: '2026-03-18T23:59:59.999Z',
      limit: 25,
    });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.limit, 25);
    assert.equal(parsed.value.targetUserId, 2);
  });
});

describe('buildDurationSummary', () => {
  it('returns nulls for empty list', () => {
    assert.deepEqual(buildDurationSummary([]), {
      count: 0,
      avgMs: null,
      minMs: null,
      maxMs: null,
      p95Ms: null,
    });
  });

  it('computes avg/min/max/p95', () => {
    const summary = buildDurationSummary([
      { durationMs: 100 },
      { durationMs: 200 },
      { durationMs: 300 },
      { durationMs: 400 },
    ]);
    assert.equal(summary.count, 4);
    assert.equal(summary.avgMs, 250);
    assert.equal(summary.minMs, 100);
    assert.equal(summary.maxMs, 400);
    assert.equal(summary.p95Ms, 400);
  });
});
