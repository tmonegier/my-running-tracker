import { niceTicks } from '../shared/chart';
import { accuracyColor, formatDuration, formatPace, formatSpeed, paceOf } from './format';
import { Run } from './models';
import { progress, records, startOfWeek } from './stats';

const run = (date: Date, km: number, minPerKm: number, bestKmMs: number | null = null): Run => ({
  id: date.toISOString() + km,
  startedAt: date.getTime(),
  distanceM: km * 1000,
  durationMs: km * minPerKm * 60_000,
  splits: [],
  bestKmMs,
  hasGap: false,
});

describe('format', () => {
  it('formats time, pace and speed', () => {
    expect(formatDuration(65_000)).toBe('1:05');
    expect(formatDuration(3_665_000)).toBe('1:01:05');
    expect(formatPace(332)).toBe('5:32');
    expect(formatPace(359.7)).toBe('6:00');
    expect(formatPace(null)).toBe('–:––');
    expect(formatSpeed(300)).toBe('12.0');
    expect(paceOf(10, 5000)).toBeNull();
  });
});

describe('accuracyColor', () => {
  it('changes above 5 m and above 15 m', () => {
    const [green, orange, red] = [3, 10, 30].map(accuracyColor);
    expect(new Set([green, orange, red]).size).toBe(3);
    expect([5, 5.4, 6, 15, 15.4, 16, 80].map(accuracyColor)).toEqual([
      green,
      green,
      orange,
      orange,
      orange,
      red,
      red,
    ]);
  });
});

describe('progress', () => {
  const now = new Date(2026, 11, 30, 12).getTime(); // a Wednesday

  it('starts weeks on Monday, also on a Sunday', () => {
    expect(startOfWeek(now).getDate()).toBe(28);
    expect(startOfWeek(new Date(2026, 11, 27, 23).getTime()).getDate()).toBe(21);
  });

  it('groups by week and weighs pace by distance', () => {
    const p = progress(
      [
        run(new Date(2026, 11, 28, 8), 9, 5),
        run(new Date(2026, 11, 29, 8), 1, 10),
        run(new Date(2026, 11, 27, 8), 4, 6),
      ],
      '4w',
      now,
    );
    expect(p.buckets.map((b) => b.distanceM)).toEqual([0, 0, 4000, 10_000]);
    expect(p.buckets[3].pace).toBeCloseTo(330);
    expect(p.buckets[0].pace).toBeNull();
    expect(p.current.runs).toBe(3);
  });

  it('compares with the period before, up to the same moment', () => {
    const p = progress(
      [
        run(new Date(2026, 11, 2, 8), 5, 6), // Wednesday 4 weeks ago, before noon: counted
        run(new Date(2026, 11, 4, 8), 7, 6), // later that week: not reached yet this time
        run(new Date(2026, 10, 9, 8), 3, 6), // first Monday of the previous period
        run(new Date(2026, 10, 8, 8), 99, 6), // the day before: outside
      ],
      '4w',
      now,
    );
    expect(p.previous.distanceM).toBe(8000);
    expect(p.current.distanceM).toBe(0);
  });

  it('groups 12 months across the new year', () => {
    const p = progress(
      [run(new Date(2026, 0, 1, 0, 30), 5, 6), run(new Date(2025, 11, 31, 23), 6, 6)],
      '12m',
      now,
    );
    expect(p.buckets[0].distanceM).toBe(5000);
    expect(p.buckets[0].label).toBe('Jan');
    expect(p.previous.distanceM).toBe(0); // 31 December evening is after the same moment last year
  });
});

describe('records', () => {
  it('ignores short runs for best pace', () => {
    const a = run(new Date(2026, 1, 1), 0.5, 3);
    const b = run(new Date(2026, 1, 2), 5, 5, 290_000);
    const c = run(new Date(2026, 1, 3), 10, 6, 280_000);
    expect(records([a, b, c])).toEqual({ longest: c, fastestKm: c, fastestRun: b });
    expect(records([])).toEqual({ longest: null, fastestKm: null, fastestRun: null });
  });
});

describe('niceTicks', () => {
  it('covers the data with round steps', () => {
    expect(niceTicks(0, 37)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(311, 352, [5, 10, 15, 30])).toEqual([300, 315, 330, 345, 360]);
    expect(niceTicks(0, 1).at(-1)).toBeGreaterThanOrEqual(1);
  });
});
