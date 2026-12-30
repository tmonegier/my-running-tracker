import { Split, TrackPoint } from './models';

export interface Fix {
  lat: number;
  lng: number;
  /** Radius in metres, as reported by the device. */
  accuracy: number;
  /** In m/s, measured by the GPS chip itself; many devices leave it out. */
  speed?: number | null;
}

/**
 * Fixes less precise than this are ignored. Being stricter makes things worse: in
 * simulated town runs, a 15 m limit lost a quarter of the distance, while keeping
 * those fixes with less weight (see Smoother) was right to about 4%.
 */
export const MAX_ACCURACY_M = 40;
/** Below this the phone's own speed reading means standing still. */
const STILL_MS = 0.5;
/** How much a runner's speed can change; higher follows turns better but smooths less. */
const AGILITY = 0.5;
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
 * Kalman filter: predicts each position from the speed so far, then corrects it
 * with the new fix. The less precise the fix, the less it moves the result.
 */
class Smoother {
  private origin: Fix | null = null;
  private x = 0;
  private y = 0;
  private vx = 0;
  private vy = 0;
  // Uncertainty of position, of speed, and how the two are linked. Same for both axes.
  private pp = 0;
  private pv = 0;
  private vv = 0;
  private t = 0;

  reset(): void {
    this.origin = null;
  }

  next(fix: Fix, t: number): Fix {
    // The reported radius covers 68% of cases: about 1.5 deviations per axis.
    const noise = (Math.max(fix.accuracy, 3) / 1.5) ** 2;
    if (!this.origin) {
      this.origin = fix;
      this.x = this.y = this.vx = this.vy = this.pv = 0;
      this.pp = noise;
      this.vv = 9;
      this.t = t;
      return fix;
    }
    const mLat = 111_195;
    const mLng = mLat * Math.cos((this.origin.lat * Math.PI) / 180);
    const dt = (t - this.t) / 1000;
    this.t = t;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.pp += 2 * dt * this.pv + dt * dt * this.vv + (AGILITY * dt ** 3) / 3;
    this.pv += dt * this.vv + (AGILITY * dt * dt) / 2;
    this.vv += AGILITY * dt;

    const dx = (fix.lng - this.origin.lng) * mLng - this.x;
    const dy = (fix.lat - this.origin.lat) * mLat - this.y;
    const gp = this.pp / (this.pp + noise);
    const gv = this.pv / (this.pp + noise);
    this.x += gp * dx;
    this.y += gp * dy;
    this.vx += gv * dx;
    this.vy += gv * dy;
    this.vv -= gv * this.pv;
    this.pp *= 1 - gp;
    this.pv *= 1 - gp;
    return {
      lat: this.origin.lat + this.y / mLat,
      lng: this.origin.lng + this.x / mLng,
      accuracy: fix.accuracy,
    };
  }
}

/**
 * Turns raw GPS fixes into a clean track. A phone standing still reports
 * positions that wander by a few metres, so a point only counts once it is
 * clearly away from the previous one.
 */
export class TrackBuilder {
  private jumps = 0;
  private lastFix: Fix | null = null;
  private lastFixT: number | null = null;
  private readonly smoother = new Smoother();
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
    this.lastFix = null;
    this.lastFixT = null;
    this.jumps = 0;
  }

  add(fix: Fix, t: number): FixResult {
    if (!(fix.accuracy <= MAX_ACCURACY_M)) return 'weak';
    const last = this.points.at(-1);
    if (!last || this.breakNext) {
      this.restart(fix, t, last ? { brk: true } : {});
      return 'added';
    }
    if (t <= (this.lastFixT ?? last.t)) return 'still';

    const silent = t - (this.lastFixT ?? last.t) > GAP_MS;
    const from = this.lastFix ?? last;
    const dt = (t - (this.lastFixT ?? last.t)) / 1000;
    // Two honest fixes can still be apart by their own imprecision.
    const slack = fix.accuracy + (this.lastFix?.accuracy ?? 0);
    if ((haversine(from, fix) - slack) / dt > MAX_SPEED_MS) {
      if (++this.jumps < JUMPS_BEFORE_RESET) return 'jump';
      this.restart(fix, t, { brk: true });
      return 'added';
    }
    this.jumps = 0;
    this.lastFix = fix;
    this.lastFixT = t;

    // After a silence the previous speed says nothing about where the runner is.
    if (silent) this.smoother.reset();
    const p = this.smoother.next(fix, t);
    const dist = haversine(last, p);
    // A larger step is asked for when the phone says it is not moving, rather than
    // none at all, because some phones always report a speed of 0.
    const still = fix.speed != null && fix.speed < STILL_MS;
    if (dist < Math.max(8, fix.accuracy * (still ? 2.5 : 0.8))) return 'still';
    this.points.push({
      lat: p.lat,
      lng: p.lng,
      t,
      d: last.d + dist,
      ...(silent ? { gap: true } : {}),
    });
    return 'added';
  }

  /** Starts a new stretch at this fix, adding no distance. */
  private restart(fix: Fix, t: number, flags: { brk?: true }): void {
    this.smoother.reset();
    this.smoother.next(fix, t);
    this.points.push({ lat: fix.lat, lng: fix.lng, t, d: this.distanceM, ...flags });
    this.breakNext = false;
    this.jumps = 0;
    this.lastFix = fix;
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
