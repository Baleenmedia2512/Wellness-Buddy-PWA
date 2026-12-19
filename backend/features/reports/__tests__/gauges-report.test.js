import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GAUGES_REPORT_MAX_LIMIT,
  buildGaugesMemberCards,
  normalizeGaugesReportPage,
  normalizeGaugesReportScope,
  orderGaugesReportMembers,
  pageGaugesReportMembers,
  selectGaugesReportMembers,
} from '../domain/gauges-report.js';

const members = [
  { UserId: 1, UserName: 'Anu', isDirectToRoot: true },
  { UserId: 2, UserName: 'Bala', isDirectToRoot: true },
  { UserId: 3, UserName: 'Chitra', isDirectToRoot: false },
  { UserId: 4, UserName: 'Deepa', isDirectToRoot: true },
];

describe('normalizeGaugesReportScope', () => {
  it('defaults to direct', () => {
    assert.equal(normalizeGaugesReportScope(undefined), 'direct');
    assert.equal(normalizeGaugesReportScope('weird'), 'direct');
  });

  it('accepts full and mine', () => {
    assert.equal(normalizeGaugesReportScope('FULL'), 'full');
    assert.equal(normalizeGaugesReportScope('full-team'), 'full');
    assert.equal(normalizeGaugesReportScope('mine'), 'mine');
    assert.equal(normalizeGaugesReportScope('self'), 'mine');
  });
});

describe('normalizeGaugesReportPage', () => {
  it('defaults to page 1 of 10', () => {
    assert.deepEqual(normalizeGaugesReportPage({}), { page: 1, limit: 10 });
    assert.deepEqual(normalizeGaugesReportPage({ page: '-2', limit: 'x' }), { page: 1, limit: 10 });
  });

  it('caps the page size', () => {
    assert.equal(normalizeGaugesReportPage({ limit: '500' }).limit, GAUGES_REPORT_MAX_LIMIT);
    assert.deepEqual(normalizeGaugesReportPage({ page: '3', limit: '5' }), { page: 3, limit: 5 });
  });
});

describe('selectGaugesReportMembers', () => {
  it('direct scope by default, full on request', () => {
    assert.deepEqual(selectGaugesReportMembers(members, 'direct', '').selected.map((m) => m.UserId), [1, 2, 4]);
    assert.deepEqual(selectGaugesReportMembers(members, 'full', '').selected.map((m) => m.UserId), [1, 2, 3, 4]);
  });

  it('search narrows by name inside the scope, case-insensitive', () => {
    const direct = selectGaugesReportMembers(members, 'direct', '  BAL ');
    assert.deepEqual(direct.selected.map((m) => m.UserId), [2]);
    assert.equal(direct.counts.matched, 1);
    assert.equal(selectGaugesReportMembers(members, 'direct', 'chitra').selected.length, 0);
    assert.equal(selectGaugesReportMembers(members, 'full', 'chitra').selected.length, 1);
  });

  it('chip counts ignore the search', () => {
    const { counts } = selectGaugesReportMembers(members, 'direct', 'zzz');
    assert.deepEqual(counts, { mine: 0, direct: 3, full: 4, matched: 0 });
  });

  describe('with the viewer (self)', () => {
    const self = { UserId: 99, UserName: 'Me Dev' };

    it('Mine is just the viewer', () => {
      const { selected, counts } = selectGaugesReportMembers(members, 'mine', '', self);
      assert.deepEqual(selected.map((m) => m.UserId), [99]);
      assert.equal(counts.mine, 1);
    });

    it('Mine without a viewer row is empty', () => {
      assert.deepEqual(selectGaugesReportMembers(members, 'mine', '', null).selected, []);
    });

    it('Full is the viewer first, then the whole downline', () => {
      const { selected, counts } = selectGaugesReportMembers(members, 'full', '', self);
      assert.deepEqual(selected.map((m) => m.UserId), [99, 1, 2, 3, 4]);
      assert.equal(counts.full, 5);
    });

    it('Direct never includes the viewer', () => {
      assert.deepEqual(selectGaugesReportMembers(members, 'direct', '', self).selected.map((m) => m.UserId), [1, 2, 4]);
    });

    it('does not list the viewer twice if the roster already has them', () => {
      const withSelf = [...members, { UserId: 99, UserName: 'Me Dev', isDirectToRoot: false }];
      assert.deepEqual(
        selectGaugesReportMembers(withSelf, 'full', '', self).selected.map((m) => m.UserId),
        [99, 1, 2, 3, 4],
      );
    });

    it('search finds the viewer by name', () => {
      assert.deepEqual(selectGaugesReportMembers(members, 'full', 'dev', self).selected.map((m) => m.UserId), [99]);
    });
  });
});

describe('orderGaugesReportMembers', () => {
  it('puts members who entered numbers first and keeps name order otherwise', () => {
    const ordered = orderGaugesReportMembers(members, new Set([4, 2]));
    assert.deepEqual(ordered.map((m) => m.UserId), [2, 4, 1, 3]);
  });

  it('keeps the order when nobody entered', () => {
    assert.deepEqual(orderGaugesReportMembers(members, new Set()).map((m) => m.UserId), [1, 2, 3, 4]);
  });
});

describe('pageGaugesReportMembers', () => {
  it('slices pages and reports whether more exist', () => {
    const first = pageGaugesReportMembers(members, { page: 1, limit: 3 });
    assert.deepEqual(first.items.map((m) => m.UserId), [1, 2, 3]);
    assert.equal(first.hasNextPage, true);
    assert.equal(first.total, 4);
    const second = pageGaugesReportMembers(members, { page: 2, limit: 3 });
    assert.deepEqual(second.items.map((m) => m.UserId), [4]);
    assert.equal(second.hasNextPage, false);
  });

  it('returns nothing past the end', () => {
    assert.deepEqual(pageGaugesReportMembers(members, { page: 9, limit: 3 }).items, []);
  });
});

describe('buildGaugesMemberCards', () => {
  const dates = ['2026-12-14', '2026-12-15', '2026-12-16'];
  const rows = [
    { userId: 2, date: '2026-12-14', invites: 10, day1: 4, day2: null, day3: null, registered: 1 },
    { userId: 2, date: '2026-12-15', invites: null, day1: null, day2: null, day3: null, registered: null },
    { userId: 2, date: '2026-12-16', invites: 99, day1: 99, day2: 99, day3: 99, registered: 99 },
    { userId: 1, date: '2026-12-14', invites: 3, day1: 1, day2: 1, day3: 1, registered: 0 },
  ];

  it("keeps each member's own numbers under their name", () => {
    const cards = buildGaugesMemberCards({
      members: [{ UserId: 2, UserName: 'Bala' }],
      dates,
      todayYmd: '2026-12-15',
      rows,
    });
    assert.equal(cards.length, 1);
    assert.equal(cards[0].userName, 'Bala');
    assert.deepEqual(cards[0].days[0].values, { invites: 10, day1: 4, day2: null, day3: null, registered: 1 });
  });

  it('treats an all-empty row as no entry and hides future days', () => {
    const [card] = buildGaugesMemberCards({
      members: [{ UserId: 2, UserName: 'Bala' }],
      dates,
      todayYmd: '2026-12-15',
      rows,
    });
    assert.equal(card.days[1].values, null);
    assert.equal(card.days[1].isToday, true);
    assert.equal(card.days[2].future, true);
    assert.equal(card.days[2].values, null);
  });

  it('a member with no rows gets empty days and a fallback name', () => {
    const [card] = buildGaugesMemberCards({
      members: [{ UserId: 7, UserName: ' ' }],
      dates,
      todayYmd: '2026-12-16',
      rows,
    });
    assert.equal(card.userName, 'Member 7');
    assert.ok(card.days.every((d) => d.values === null));
  });
});
