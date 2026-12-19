/**
 * Run: node --test frontend/src/features/gauges/domain/gauges.rules.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeGaugeTotals,
  formatGaugeDayLabel,
  formatGaugeWeekRange,
  gaugeTextToValue,
  gaugeValueToText,
  sanitizeGaugeInput,
  shiftYmd,
} from './gauges.rules.js';

describe('gauges input', () => {
  it('keeps up to 4 digits only', () => {
    assert.equal(sanitizeGaugeInput('12a3'), '123');
    assert.equal(sanitizeGaugeInput('-5'), '5');
    assert.equal(sanitizeGaugeInput('123456'), '1234');
    assert.equal(sanitizeGaugeInput(null), '');
  });

  it('maps empty text to null and back', () => {
    assert.equal(gaugeTextToValue(''), null);
    assert.equal(gaugeTextToValue('007'), 7);
    assert.equal(gaugeValueToText(null), '');
    assert.equal(gaugeValueToText(0), '0');
  });
});

describe('gauges labels', () => {
  it('formats a day', () => {
    assert.equal(formatGaugeDayLabel('2026-12-14'), 'Mon 14 Dec');
  });

  it('formats a week, adding the start year across a year change', () => {
    assert.equal(formatGaugeWeekRange('2026-12-14', '2026-12-20'), '14 Dec – 20 Dec 2026');
    assert.equal(formatGaugeWeekRange('2026-12-28', '2027-01-03'), '28 Dec 2026 – 3 Jan 2027');
  });

  it('shifts dates across months', () => {
    assert.equal(shiftYmd('2026-12-28', 7), '2027-01-04');
    assert.equal(shiftYmd('bad', 7), null);
  });
});

describe('computeGaugeTotals', () => {
  const days = [
    { date: '2026-12-14', values: { invites: 10, day1: 6, day2: 4, day3: 3, registered: 2 } },
    { date: '2026-12-19', values: { invites: 1, day1: null, day2: null, day3: null, registered: null } },
  ];

  it('sums saved values', () => {
    assert.deepEqual(computeGaugeTotals(days), { invites: 11, day1: 6, day2: 4, day3: 3, registered: 2 });
  });

  it("uses today's draft text instead of the saved row", () => {
    const draft = { invites: '5', day1: '2', day2: '', day3: '', registered: '1' };
    assert.deepEqual(
      computeGaugeTotals(days, '2026-12-19', draft),
      { invites: 15, day1: 8, day2: 4, day3: 3, registered: 3 },
    );
  });
});
