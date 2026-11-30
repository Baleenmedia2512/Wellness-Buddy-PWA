/**
 * Run: node --test frontend/src/features/payments/domain/entitlementStore.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEntitlementStore,
  ENTITLEMENT_TTL_MS,
} from './entitlementStore.js';

function makeStore(answers, extra = {}) {
  let clock = 1_000;
  let calls = 0;
  const store = createEntitlementStore({
    loadStatus: async () => {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    },
    now: () => clock,
    ...extra,
  });
  return {
    store,
    calls: () => calls,
    advance(ms) { clock += ms; },
  };
}

const trialPacket = {
  entitlementPacket: true,
  reportConfirmed: true,
  report: {
    access: 'trial',
    daysLeft: 12,
    canSeeDetails: true,
    expiresAtDisplay: '28 Nov 2026, 12:00 AM',
  },
};

describe('entitlement store', () => {
  it('asks the server once and then reuses the answer', async () => {
    const t = makeStore([trialPacket]);
    await t.store.load(42);
    await t.store.load(42);
    assert.equal(t.calls(), 1);
    assert.equal(t.store.getStatus(42).access, 'trial');
    assert.equal(t.store.getStatus(42).trialDaysLeft, 12);
  });

  it('shares one request between screens that ask at the same time', async () => {
    const t = makeStore([trialPacket]);
    const [a, b] = await Promise.all([t.store.load(42), t.store.load(42)]);
    assert.equal(a.access, 'trial');
    assert.equal(b.access, 'trial');
    assert.equal(t.calls(), 1);
  });

  it('asks again after the saved answer gets old', async () => {
    const t = makeStore([
      trialPacket,
      {
        entitlementPacket: true,
        reportConfirmed: true,
        report: { access: 'ended', daysLeft: 0, canSeeDetails: false },
      },
    ]);
    await t.store.load(42);
    t.advance(ENTITLEMENT_TTL_MS + 1);
    await t.store.load(42);
    assert.equal(t.calls(), 2);
    assert.equal(t.store.getStatus(42).access, 'ended');
  });

  it('force asks again right away and tells listeners', async () => {
    const t = makeStore([
      {
        entitlementPacket: true,
        reportConfirmed: true,
        report: { access: 'none', daysLeft: null, canSeeDetails: false },
      },
      trialPacket,
    ]);
    const seen = [];
    t.store.subscribe(42, (value) => seen.push(value));
    await t.store.load(42);
    await t.store.load(42, { force: true });
    assert.equal(seen[0].access, 'none');
    assert.equal(seen[1].access, 'trial');
  });

  it('keeps members separate', async () => {
    const t = makeStore([trialPacket]);
    await t.store.load(42);
    assert.equal(t.store.getStatus(7).access, 'none');
  });

  it('never invents trial when the server cannot be reached', async () => {
    const t = makeStore([null]);
    await t.store.load(42);
    assert.equal(t.store.getStatus(42).reportLoaded, false);
    const failing = makeStore([new Error('boom')]);
    await failing.store.load(42);
    assert.equal(failing.store.getStatus(42).access, 'none');
  });

  it('keeps a known trial when a later check cannot reach the server', async () => {
    const t = makeStore([trialPacket, null]);
    await t.store.load(42);
    await t.store.load(42, { force: true });
    assert.equal(t.store.getStatus(42).access, 'trial');
    assert.equal(t.store.getStatus(42).trialDaysLeft, 12);
  });

  it('shows the last saved trial before the server answers', async () => {
    const saved = new Map();
    const t = makeStore([trialPacket], {
      recall: (userId) => saved.get(String(userId)) || null,
      remember: (userId, status) => saved.set(String(userId), status),
    });
    assert.equal(t.store.getStatus(42).access, 'none');
    await t.store.load(42);
    assert.equal(saved.get('42').trialDaysLeft, 12);

    const reopened = makeStore([null], {
      recall: (userId) => saved.get(String(userId)) || null,
      remember: (userId, status) => saved.set(String(userId), status),
    });
    assert.equal(reopened.store.getStatus(42).access, 'trial');
    assert.equal(reopened.store.getStatus(42).trialDaysLeft, 12);
  });

  it('applyReport updates trial without a full reload', async () => {
    const t = makeStore([]);
    t.store.applyReport(42, {
      access: 'trial',
      daysLeft: 14,
      canSeeDetails: true,
      expiresAtDisplay: '1 Dec 2026, 12:00 AM',
    });
    assert.equal(t.store.getStatus(42).access, 'trial');
    assert.equal(t.store.getStatus(42).trialDaysLeft, 14);
    assert.equal(t.store.getStatus(42).canSeeReportDetails, true);
  });

  it('ignores a missing member id', async () => {
    const t = makeStore([trialPacket]);
    const status = await t.store.load(null);
    assert.equal(status.access, 'none');
    assert.equal(t.calls(), 0);
  });
});
