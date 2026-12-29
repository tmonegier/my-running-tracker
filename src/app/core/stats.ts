import { formatDate, paceOf } from './format';
import { Run } from './models';

export type Range = '4w' | '12w' | '12m';

export interface Bucket {
  start: number;
  /** Short axis label. */
  label: string;
  /** Label for the tooltip and the table. */
  title: string;
  runs: number;
  distanceM: number;
  /** Total time over total distance, so long runs weigh more. */
  pace: number | null;
}

export interface Totals {
  runs: number;
  distanceM: number;
  durationMs: number;
  pace: number | null;
}

export interface Progress {
  buckets: Bucket[];
  current: Totals;
  /** The same length of time just before, up to the same weekday or date. */
  previous: Totals;
}

/** Local midnight on the Monday of that week. */
export function startOfWeek(ts: number): Date {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

export function totals(runs: Run[]): Totals {
  const distanceM = runs.reduce((s, r) => s + r.distanceM, 0);
  const durationMs = runs.reduce((s, r) => s + r.durationMs, 0);
  return { runs: runs.length, distanceM, durationMs, pace: paceOf(distanceM, durationMs) };
}

export function progress(runs: Run[], range: Range, now: number): Progress {
  const count = range === '4w' ? 4 : 12;
  const monthly = range === '12m';
  const base = monthly ? new Date(now) : startOfWeek(now);
  // Built from calendar fields, so daylight saving changes do not shift weeks.
  const startAt = (i: number) =>
    monthly
      ? new Date(base.getFullYear(), base.getMonth() + i, 1).getTime()
      : new Date(base.getFullYear(), base.getMonth(), base.getDate() + i * 7).getTime();

  const between = (from: number, to: number) =>
    runs.filter((r) => r.startedAt >= from && r.startedAt < to);

  const buckets = Array.from({ length: count }, (_, k): Bucket => {
    const start = startAt(k - count + 1);
    const t = totals(between(start, startAt(k - count + 2)));
    return {
      start,
      label: formatDate(start, monthly ? { month: 'short' } : { day: 'numeric', month: 'short' }),
      title: monthly
        ? formatDate(start, { month: 'long', year: 'numeric' })
        : `Week of ${formatDate(start, { day: 'numeric', month: 'short' })}`,
      runs: t.runs,
      distanceM: t.distanceM,
      pace: t.pace,
    };
  });

  const n = new Date(now);
  const sameMoment = monthly
    ? Math.min(
        new Date(
          n.getFullYear() - 1,
          n.getMonth(),
          n.getDate(),
          n.getHours(),
          n.getMinutes(),
        ).getTime(),
        startAt(-count + 1),
      )
    : new Date(
        n.getFullYear(),
        n.getMonth(),
        n.getDate() - count * 7,
        n.getHours(),
        n.getMinutes(),
      ).getTime();

  return {
    buckets,
    current: totals(between(buckets[0].start, Infinity)),
    previous: totals(between(startAt(1 - 2 * count), sameMoment)),
  };
}

export interface Records {
  longest: Run | null;
  fastestKm: Run | null;
  /** Best average pace among runs of at least 1 km. */
  fastestRun: Run | null;
}

export function records(runs: Run[]): Records {
  const best = (list: Run[], score: (r: Run) => number) =>
    list.reduce<Run | null>((b, r) => (b === null || score(r) < score(b) ? r : b), null);
  return {
    longest: best(
      runs.filter((r) => r.distanceM > 0),
      (r) => -r.distanceM,
    ),
    fastestKm: best(
      runs.filter((r) => r.bestKmMs !== null),
      (r) => r.bestKmMs!,
    ),
    fastestRun: best(
      runs.filter((r) => r.distanceM >= 1000),
      (r) => r.durationMs / r.distanceM,
    ),
  };
}
