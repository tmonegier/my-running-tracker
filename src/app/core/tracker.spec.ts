import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { parseBackup, RunStore } from './run-store';
import { Tracker } from './tracker';

describe('Tracker with storage', () => {
  let fix: PositionCallback;
  let fail: PositionErrorCallback;
  let now = 1_800_000_000_000;

  const fresh = async () => {
    TestBed.resetTestingModule();
    const tracker = TestBed.inject(Tracker);
    const store = TestBed.inject(RunStore);
    await store.ready;
    await tracker.ready;
    return { tracker, store };
  };
  const move = (metres: number, seconds: number) => {
    now += seconds * 1000;
    fix({
      timestamp: now,
      coords: { latitude: 48 + metres / 111_195, longitude: 2, accuracy: 5 },
    } as GeolocationPosition);
  };

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        watchPosition: (ok: PositionCallback, ko: PositionErrorCallback) => (
          (fix = ok),
          (fail = ko),
          1
        ),
        clearWatch: () => undefined,
      },
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('records, pauses, survives a restart, and saves', async () => {
    let { tracker, store } = await fresh();
    tracker.start();
    move(0, 1);
    for (let i = 1; i <= 10; i++) move(i * 30, 10);
    expect(tracker.distanceM()).toBeCloseTo(300, 0);
    expect(tracker.elapsedMs()).toBe(101_000);
    tracker.pause();
    now += 600_000;
    expect(tracker.elapsedMs()).toBe(101_000);
    await store.loadDraft();

    ({ tracker, store } = await fresh());
    expect(tracker.recovered()).toBe(true);
    expect(tracker.status()).toBe('paused');
    expect(tracker.distanceM()).toBeCloseTo(300, 0);

    tracker.resume();
    move(900, 1);
    move(930, 10);
    const id = await tracker.finish();
    expect(tracker.status()).toBe('idle');
    expect(await store.loadDraft()).toBeUndefined();

    ({ store } = await fresh());
    const saved = store.runs().find((r) => r.id === id)!;
    expect(saved.distanceM).toBeCloseTo(330, 0);
    expect(saved.durationMs).toBe(112_000);
    expect((await store.track(id)).length).toBe(13);

    const copy = await store.exportJson();
    await store.remove(id);
    expect(store.runs().length).toBe(0);
    expect(await store.importJson(copy)).toBe(1);
    expect(await store.importJson(copy)).toBe(1);
    expect(store.runs().length).toBe(1);
  });

  it('goes back to idle when location is refused at the start', async () => {
    const { tracker } = await fresh();
    tracker.start();
    fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
    await vi.waitFor(() => expect(tracker.status()).toBe('idle'));
    await vi.waitFor(() => expect(tracker.gps()).toBe('denied'));
  });

  it('refuses files that are not a valid backup', () => {
    expect(() => parseBackup('nope')).toThrow('not a backup');
    expect(() => parseBackup('null')).toThrow('not a backup');
    expect(() => parseBackup('{"app":"running-tracker","version":1,"runs":[{"id":"x"}]}')).toThrow(
      'damaged',
    );
  });
});
