/**
 * Run: node --test backend/features/gauges/__tests__/gauges.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GAUGE_MAX_VALUE,
  addDaysYmd,
  buildGaugesWeekView,
  isEditableDate,
  normalizeGaugeValues,
  parseGaugeValue,
  resolveWeekStart,
  weekDatesYmd,
  weekStartYmd,
} from '../domain/gauges.rules.js';

describe('weekStartYmd', () => {
  it('snaps every weekday to Monday', () => {
    assert.equal(weekStartYmd('2026-12-14'), '2026-12-14'); // Monday
    assert.equal(weekStartYmd('2026-12-16'), '2026-12-14'); // Wednesday
    assert.equal(weekStartYmd('2026-12-20'), '2026-12-14'); // Sunday
  });

  it('crosses month and year boundaries', () => {
    assert.equal(weekStartYmd('2027-01-01'), '2026-12-28');
    assert.equal(addDaysYmd('2026-12-28', 6), '2027-01-03');
  });

  it('throws on an invalid date', () => {
    assert.throws(() => weekStartYmd('2026-02-30'), RangeError);
  });
});

describe('weekDatesYmd', () => {
  it('lists Monday to Sunday', () => {
    assert.deepEqual(weekDatesYmd('2026-12-14'), [
      '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17',
      '2026-12-18', '2026-12-19', '2026-12-20',
    ]);
  });
});

describe('resolveWeekStart', () => {
  const today = '2026-12-19';

  it('defaults to the current week', () => {
    assert.equal(resolveWeekStart(null, today), '2026-12-14');
    assert.equal(resolveWeekStart('junk', today), '2026-12-14');
  });

  it('allows earlier weeks and snaps to Monday', () => {
    assert.equal(resolveWeekStart('2026-12-10', today), '2026-12-07');
  });

  it('never returns a future week', () => {
    assert.equal(resolveWeekStart('2026-12-28', today), '2026-12-14');
  });
});

describe('isEditableDate', () => {
  it('allows today only', () => {
    assert.equal(isEditableDate('2026-12-19', '2026-12-19'), true);
    assert.equal(isEditableDate('2026-12-18', '2026-12-19'), false);
    assert.equal(isEditableDate('2026-12-20', '2026-12-19'), false);
    assert.equal(isEditableDate('', '2026-12-19'), false);
  });
});

describe('parseGaugeValue', () => {
  it('treats empty as not entered', () => {
    assert.deepEqual(parseGaugeValue(null), { ok: true, value: null });
    assert.deepEqual(parseGaugeValue('  '), { ok: true, value: null });
  });

  it('accepts whole numbers 0 to max', () => {
    assert.deepEqual(parseGaugeValue('0'), { ok: true, value: 0 });
    assert.deepEqual(parseGaugeValue(12), { ok: true, value: 12 });
    assert.deepEqual(parseGaugeValue(String(GAUGE_MAX_VALUE)), { ok: true, value: GAUGE_MAX_VALUE });
  });

  it('rejects negatives, decimals, text, and too large', () => {
    for (const raw of ['-1', '1.5', 'abc', String(GAUGE_MAX_VALUE + 1), '1e3']) {
      assert.equal(parseGaugeValue(raw).ok, false, raw);
    }
  });
});

describe('normalizeGaugeValues', () => {
  it('returns all five fields', () => {
    const r = normalizeGaugeValues({ invites: '10', day1: 6, day2: '', registered: '2' });
    assert.deepEqual(r, {
      ok: true,
      values: { invites: 10, day1: 6, day2: null, day3: null, registered: 2 },
    });
  });

  it('names the bad field', () => {
    const r = normalizeGaugeValues({ invites: '-3' });
    assert.equal(r.ok, false);
    assert.match(r.message, /invites/);
  });
});

describe('buildGaugesWeekView', () => {
  it('fills 7 days, marks today editable, locks the future, and totals columns', () => {
    const view = buildGaugesWeekView({
      weekStart: '2026-12-14',
      todayYmd: '2026-12-19',
      rows: [
        { date: '2026-12-14', invites: 10, day1: 6, day2: 4, day3: 3, registered: 2 },
        { date: '2026-12-15', invites: 8, day1: 5, day2: null, day3: null, registered: 1 },
      ],
    });
    assert.equal(view.days.length, 7);
    assert.equal(view.weekEnd, '2026-12-20');
    assert.deepEqual(view.totals, { invites: 18, day1: 11, day2: 4, day3: 3, registered: 3 });

    const mon = view.days[0];
    assert.equal(mon.editable, false);
    assert.equal(mon.future, false);
    assert.equal(mon.values.invites, 10);

    const sat = view.days[5];
    assert.equal(sat.date, '2026-12-19');
    assert.equal(sat.isToday, true);
    assert.equal(sat.editable, true);
    assert.equal(sat.values.invites, null);

    const sun = view.days[6];
    assert.equal(sun.future, true);
    assert.equal(sun.editable, false);

    assert.equal(view.hasNextWeek, false);
  });

  it('offers the next week when looking at a past week', () => {
    const view = buildGaugesWeekView({ weekStart: '2026-12-07', todayYmd: '2026-12-19', rows: [] });
    assert.equal(view.hasNextWeek, true);
    assert.ok(view.days.every((d) => !d.editable));
    assert.deepEqual(view.totals, { invites: 0, day1: 0, day2: 0, day3: 0, registered: 0 });
  });
});
