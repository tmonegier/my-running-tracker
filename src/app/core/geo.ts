import { Split, TrackPoint } from './models';

export interface Fix {
  lat: number;
  lng: number;
  /** Radius in metres, as reported by the device. */
  accuracy: number;
}

/** Fixes less precise than this are ignored. */
export const MAX_ACCURACY_M = 40;
/** Faster than any runner: such a jump is a GPS error. */
const MAX_SPEED_MS = 11;
/** After this many "impossible" fixes in a row, the old position was the wrong one. */
const JUMPS_BEFORE_RESET = 4;
/** Silence longer than this is flagged as a gap. */
const GAP_MS = 20_000;

export type FixResult = 'added' | 'still' | 'weak' | 'jump';

export function haversine(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Turns raw GPS fixes into a clean track. A phone standing still reports
 * positions that wander by a few metres, so a point only counts once it is
 * clearly away from the previous one.
 */
export class TrackBuilder {
  private jumps = 0;
  private lastFixT: number | null = null;
  private breakNext: boolean;

  constructor(readonly points: TrackPoint[] = []) {
    this.breakNext = points.length > 0;
  }

  get distanceM(): number {
    return this.points.at(-1)?.d ?? 0;
  }

  /** Call on pause: movement during the pause must not count. */
  breakTrack(): void {
    this.breakNext = true;
    this.lastFixT = null;
    this.jumps = 0;
  }

  add(fix: Fix, t: number): FixResult {
    if (!(fix.accuracy <= MAX_ACCURACY_M)) return 'weak';
    const last = this.points.at(-1);
    if (!last || this.breakNext) {
      this.push(fix, t, this.distanceM, last ? { brk: true } : {});
      return 'added';
    }
    const dt = t - last.t;
    if (dt <= 0) return 'still';

    const dist = haversine(last, fix);
    const silent = t - (this.lastFixT ?? last.t) > GAP_MS;

    if (dist / (dt / 1000) > MAX_SPEED_MS) {
      this.lastFixT = t;
      if (++this.jumps < JUMPS_BEFORE_RESET) return 'jump';
      this.push(fix, t, last.d, { brk: true });
      return 'added';
    }
    this.jumps = 0;
    if (dist < Math.min(15, Math.max(8, fix.accuracy))) {
      this.lastFixT = t;
      return 'still';
    }
    this.push(fix, t, last.d + dist, silent ? { gap: true } : {});
    return 'added';
  }

  private push(fix: Fix, t: number, d: number, flags: { brk?: true; gap?: true }): void {
    this.points.push({ lat: fix.lat, lng: fix.lng, t, d, ...flags });
    this.breakNext = false;
    this.jumps = 0;
    this.lastFixT = t;
  }
}

/** Active time at which distance `d` was reached, searching from index `from`. */
function timeAt(points: TrackPoint[], d: number, from = 1): { t: number; i: number } | null {
  for (let i = Math.max(1, from); i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (b.d >= d) {
      const f = b.d === a.d ? 0 : Math.max(0, (d - a.d) / (b.d - a.d));
      return { t: a.t + f * (b.t - a.t), i };
    }
  }
  return null;
}

export function computeSplits(points: TrackPoint[], durationMs: number): Split[] {
  const total = points.at(-1)?.d ?? 0;
  const splits: Split[] = [];
  let prevT = 0;
  let from = 1;
  for (let km = 1; km * 1000 <= total; km++) {
    const hit = timeAt(points, km * 1000, from)!;
    splits.push({ distanceM: 1000, durationMs: hit.t - prevT });
    prevT = hit.t;
    from = hit.i;
  }
  const rest = total - splits.length * 1000;
  if (rest >= 50) splits.push({ distanceM: rest, durationMs: Math.max(0, durationMs - prevT) });
  return splits;
}

export function bestKilometreMs(points: TrackPoint[]): number | null {
  let best: number | null = null;
  let from = 1;
  for (const start of points) {
    const hit = timeAt(points, start.d + 1000, from);
    if (!hit) break;
    from = hit.i;
    const ms = hit.t - start.t;
    if (best === null || ms < best) best = ms;
  }
  return best;
}

/** Pace over the last `windowMs`, in seconds per km; null when not moving. */
export function currentPace(points: TrackPoint[], nowT: number, windowMs = 30_000): number | null {
  const last = points.at(-1);
  if (!last || nowT - last.t > 15_000) return null;
  let i = points.length - 1;
  while (i > 0 && !points[i].brk && last.t - points[i - 1].t <= windowMs) i--;
  const dist = last.d - points[i].d;
  return dist < 15 ? null : (last.t - points[i].t) / dist;
}
