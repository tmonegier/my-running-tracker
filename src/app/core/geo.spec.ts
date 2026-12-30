import { TrackBuilder, bestKilometreMs, computeSplits, currentPace, haversine } from './geo';
import { TrackPoint } from './models';

const M = 1 / 111_195; // degrees of latitude per metre
const at = (m: number, accuracy = 5) => ({ lat: 48 + m * M, lng: 2, accuracy });
/** Repeatable normal noise. */
function noise(seed = 1) {
  const u = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}

describe('haversine', () => {
  it('matches a known distance (Paris to London, about 344 km)', () => {
    const d = haversine({ lat: 48.8566, lng: 2.3522 }, { lat: 51.5074, lng: -0.1278 });
    expect(d / 1000).toBeCloseTo(343.6, 0);
  });
});

describe('TrackBuilder', () => {
  it('measures a steady run', () => {
    const b = new TrackBuilder();
    for (let s = 0; s <= 1000; s++) b.add(at(s * 3), s * 1000);
    expect(Math.abs(b.distanceM - 3000)).toBeLessThan(12);
    expect(b.points.some((p) => p.gap)).toBe(false);
  });

  it('stays within 3% with slowly wandering GPS error', () => {
    const b = new TrackBuilder();
    const n = noise();
    let ex = 0,
      ey = 0;
    for (let s = 0; s <= 1800; s++) {
      ex = ex * 0.98 + n() * 0.6;
      ey = ey * 0.98 + n() * 0.6;
      b.add(
        {
          lat: 48 + (s * 3 + ey) * M,
          lng: 2 + (ex * M) / Math.cos((48 * Math.PI) / 180),
          accuracy: 6,
        },
        s * 1000,
      );
    }
    expect(Math.abs(b.distanceM / 5400 - 1)).toBeLessThan(0.03);
  });

  it('adds nothing while standing still with jitter', () => {
    const b = new TrackBuilder();
    for (let s = 0; s < 60; s++) b.add(at(s % 2 ? 4 : 0), s * 1000);
    expect(b.distanceM).toBe(0);
  });

  it('stays close to the real distance in town, where accuracy varies from 4 to 24 m', () => {
    const b = new TrackBuilder();
    const n = noise(7);
    let ex = 0;
    let ey = 0;
    for (let s = 0; s <= 1800; s++) {
      const accuracy = 14 + 10 * Math.sin(s / 40);
      ex = ex * 0.975 + n() * 0.22;
      ey = ey * 0.975 + n() * 0.22;
      const error = accuracy / 1.5;
      b.add(
        { lat: 48 + (s * 3 + ey * error) * M, lng: 2 + (ex * error * M) / 0.669, accuracy },
        s * 1000,
      );
    }
    expect(Math.abs(b.distanceM / 5400 - 1)).toBeLessThan(0.08);
    expect(b.points.some((p) => p.gap)).toBe(false);
  });

  it('does not drift when the phone says it is standing still', () => {
    const b = new TrackBuilder();
    for (let s = 0; s < 600; s++) {
      b.add({ ...at(15 * Math.sin(s / 20), 12), speed: 0.1 }, s * 1000);
    }
    expect(b.distanceM).toBe(0);
  });

  it('still measures on a phone that always reports a speed of 0', () => {
    const b = new TrackBuilder();
    for (let s = 0; s <= 1000; s++) b.add({ ...at(s * 3, 8), speed: 0 }, s * 1000);
    expect(b.distanceM).toBeGreaterThan(2950);
    expect(b.distanceM).toBeLessThan(3010);
  });

  it('ignores weak fixes and single jumps', () => {
    const b = new TrackBuilder();
    b.add(at(0), 0);
    expect(b.add(at(500, 80), 1000)).toBe('weak');
    expect(b.add(at(500), 2000)).toBe('jump');
    expect(b.add(at(9), 3000)).toBe('added');
    // Smoothing may shift it by a metre; the 500 m jump must not count.
    expect(Math.abs(b.distanceM - 9)).toBeLessThan(2);
  });

  it('recovers when the first fix was wrong, without counting the jump', () => {
    const b = new TrackBuilder();
    b.add(at(0), 0);
    for (let s = 1; s <= 10; s++) b.add(at(5000 + s * 3), s * 1000);
    expect(b.distanceM).toBeLessThan(30);
    expect(b.distanceM).toBeGreaterThan(5);
  });

  it('does not count movement during a pause', () => {
    const b = new TrackBuilder();
    b.add(at(0), 0);
    b.add(at(10), 3000);
    b.breakTrack();
    b.add(at(400), 4000);
    expect(Math.abs(b.distanceM - 10)).toBeLessThan(2);
    expect(b.points.at(-1)!.brk).toBe(true);
  });

  it('flags a silence and counts the straight line', () => {
    const b = new TrackBuilder();
    b.add(at(0), 0);
    b.add(at(300), 100_000);
    expect(b.points[1].gap).toBe(true);
    expect(b.distanceM).toBeCloseTo(300, 0);
  });
});

describe('splits, best kilometre and pace', () => {
  // 1 km at 6:00, 1 km at 5:00, 500 m at 6:00
  const points: TrackPoint[] = [
    { lat: 0, lng: 0, d: 0, t: 0 },
    { lat: 0, lng: 0, d: 1000, t: 360_000 },
    { lat: 0, lng: 0, d: 2000, t: 660_000 },
    { lat: 0, lng: 0, d: 2500, t: 840_000 },
  ];

  it('splits each kilometre and the rest', () => {
    expect(computeSplits(points, 840_000)).toEqual([
      { distanceM: 1000, durationMs: 360_000 },
      { distanceM: 1000, durationMs: 300_000 },
      { distanceM: 500, durationMs: 180_000 },
    ]);
  });

  it('interpolates when a kilometre ends between two points', () => {
    const s = computeSplits([points[0], { ...points[0], d: 2000, t: 600_000 }], 600_000);
    expect(s.map((x) => x.durationMs)).toEqual([300_000, 300_000]);
  });

  it('handles an empty track', () => {
    expect(computeSplits([], 5000)).toEqual([]);
    expect(bestKilometreMs([])).toBeNull();
    expect(currentPace([], 5000)).toBeNull();
  });

  it('finds the best kilometre, and none under 1 km', () => {
    expect(bestKilometreMs(points)).toBe(300_000);
    expect(bestKilometreMs([points[0], { ...points[0], d: 900, t: 1 }])).toBeNull();
  });

  it('gives the current pace, and nothing once movement stops', () => {
    const p = Array.from({ length: 21 }, (_, i) => ({ lat: 0, lng: 0, d: i * 10, t: i * 3000 }));
    expect(currentPace(p, 60_000)).toBeCloseTo(300);
    expect(currentPace(p, 80_000)).toBeNull();
  });
});
