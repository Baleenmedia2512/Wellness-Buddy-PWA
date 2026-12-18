import {
  buildPerfMonitorTimeBounds,
  formatDurationMs,
} from '../modulePerformance.rules';

describe('buildPerfMonitorTimeBounds', () => {
  const now = new Date('2026-12-18T12:00:00+05:30');

  it('builds today bounds', () => {
    const bounds = buildPerfMonitorTimeBounds({ dateRange: 'today', now });
    expect(bounds).not.toBeNull();
    expect(new Date(bounds.from).getDate()).toBe(18);
    expect(new Date(bounds.to).getDate()).toBe(18);
  });

  it('applies custom time range', () => {
    const bounds = buildPerfMonitorTimeBounds({
      dateRange: 'today',
      useCustomTime: true,
      startTime: '08:30',
      endTime: '10:00',
      now,
    });
    const from = new Date(bounds.from);
    const to = new Date(bounds.to);
    expect(from.getHours()).toBe(8);
    expect(from.getMinutes()).toBe(30);
    expect(to.getHours()).toBe(10);
  });

  it('returns null for incomplete custom dates', () => {
    expect(
      buildPerfMonitorTimeBounds({
        dateRange: 'custom',
        customStartDate: null,
        customEndDate: null,
        now,
      }),
    ).toBeNull();
  });
});

describe('formatDurationMs', () => {
  it('formats ms and seconds', () => {
    expect(formatDurationMs(420)).toBe('420 ms');
    expect(formatDurationMs(1500)).toBe('1.50 s');
    expect(formatDurationMs(null)).toBe('—');
  });
});
