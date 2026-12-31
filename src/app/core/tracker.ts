import { Injectable, computed, inject, signal } from '@angular/core';
import { TrackBuilder, bestKilometreMs, computeSplits, currentPace } from './geo';
import { Run, TrackPoint } from './models';
import { RunStore } from './run-store';
import { RunSync } from './run-sync';

export type GpsState =
  'off' | 'searching' | 'good' | 'weak' | 'denied' | 'unavailable' | 'insecure';

const DRAFT_EVERY_MS = 5000;
const SEND_EVERY_MS = 15_000;
const STALE_FIX_MS = 12_000;

/** Records a run. Lives outside the pages, so browsing the app never stops it. */
@Injectable({ providedIn: 'root' })
export class Tracker {
  private readonly store = inject(RunStore);
  private readonly sync = inject(RunSync);

  readonly status = signal<'idle' | 'running' | 'paused'>('idle');
  readonly recovered = signal(false);
  readonly position = signal<{ lat: number; lng: number; accuracy: number } | null>(null);
  readonly points = signal<readonly TrackPoint[]>([]);
  readonly screenAwake = signal(false);
  readonly draftFailed = signal(false);

  private readonly rawGps = signal<GpsState>('off');
  private readonly lastFixAt = signal(0);
  private readonly now = signal(Date.now());
  private readonly bankedMs = signal(0);
  private readonly resumedAt = signal(0);

  readonly elapsedMs = computed(() =>
    this.status() === 'running'
      ? this.bankedMs() + Math.max(0, this.now() - this.resumedAt())
      : this.bankedMs(),
  );
  readonly distanceM = computed(() => this.points().at(-1)?.d ?? 0);
  readonly pace = computed(() =>
    this.status() === 'running'
      ? currentPace(this.points() as TrackPoint[], this.elapsedMs())
      : null,
  );
  readonly gps = computed<GpsState>(() => {
    const g = this.rawGps();
    const live = g === 'good' || g === 'weak';
    return live && this.now() - this.lastFixAt() > STALE_FIX_MS ? 'searching' : g;
  });

  private builder = new TrackBuilder();
  private id = '';
  private startedAt = 0;
  private watchId: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastDraftAt = 0;
  private lastSentAt = 0;
  /** The run page is open, so GPS may be on without a run. */
  private wanted = false;
  private wakeLock: WakeLockSentinel | null = null;

  /** Resolves once an interrupted run, if any, has been brought back. */
  readonly ready = this.recover();

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.saveDraft();
      } else {
        this.now.set(Date.now());
        // The browser drops the wake lock whenever the page is hidden.
        if (this.status() === 'running') void this.keepAwake();
      }
    });
    window.addEventListener('pagehide', () => this.saveDraft());
  }

  /** Shows the position before a run, without recording anything. */
  locate(): void {
    if (!window.isSecureContext) return this.rawGps.set('insecure');
    if (!('geolocation' in navigator)) return this.rawGps.set('unavailable');
    this.stopWatch();
    this.rawGps.set('searching');
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.onFix(p),
      (e) => this.onError(e),
      { enableHighAccuracy: true, maximumAge: 0 },
    );
    this.timer ??= setInterval(() => this.tick(), 500);
  }

  /** Locates straight away if the user has already allowed it; never prompts. */
  async locateIfAllowed(): Promise<void> {
    this.wanted = true;
    if (this.watchId !== null) return;
    try {
      const p = await navigator.permissions.query({ name: 'geolocation' });
      if (p.state === 'granted' && this.wanted && this.watchId === null) this.locate();
    } catch {
      // Not supported: the Locate button remains.
    }
  }

  /** Turns GPS off when leaving the page, unless a run needs it. */
  release(): void {
    this.wanted = false;
    if (this.status() !== 'running') this.gpsOff();
  }

  start(): void {
    if (this.status() !== 'idle') return;
    this.builder = new TrackBuilder();
    this.points.set([]);
    this.bankedMs.set(0);
    this.id = crypto.randomUUID();
    this.startedAt = Date.now();
    this.run();
  }

  resume(): void {
    if (this.status() !== 'paused') return;
    this.recovered.set(false);
    this.run();
  }

  private run(): void {
    if (this.watchId === null) this.locate();
    const g = this.rawGps();
    if (g === 'insecure' || g === 'unavailable') return;
    this.now.set(Date.now());
    this.resumedAt.set(Date.now());
    this.status.set('running');
    void this.keepAwake();
    this.saveDraft();
  }

  pause(): void {
    if (this.status() !== 'running') return;
    this.now.set(Date.now());
    this.bankedMs.set(this.elapsedMs());
    this.status.set('paused');
    this.builder.breakTrack();
    this.letSleep();
    this.saveDraft();
  }

  /** Saves the run and returns its id. If saving fails the run stays here, paused. */
  async finish(): Promise<string> {
    this.pause();
    const points = [...this.builder.points];
    const durationMs = this.bankedMs();
    const run: Run = {
      id: this.id,
      startedAt: this.startedAt,
      durationMs,
      distanceM: this.builder.distanceM,
      splits: computeSplits(points, durationMs),
      bestKmMs: bestKilometreMs(points),
      hasGap: points.some((p) => p.gap),
    };
    await this.store.finish(run, points);
    this.reset();
    void this.sync.sync();
    return run.id;
  }

  async discard(): Promise<void> {
    this.pause();
    await this.store.clearDraft();
    this.reset();
    void this.sync.forget(this.id);
  }

  private reset(): void {
    this.status.set('idle');
    this.recovered.set(false);
    this.builder = new TrackBuilder();
    this.points.set([]);
    this.bankedMs.set(0);
    this.gpsOff();
  }

  private async recover(): Promise<void> {
    try {
      const draft = await this.store.loadDraft();
      if (!draft || this.status() !== 'idle') return;
      this.id = draft.id;
      this.startedAt = draft.startedAt;
      this.bankedMs.set(draft.activeMs);
      this.builder = new TrackBuilder(draft.points);
      this.points.set([...draft.points]);
      this.status.set('paused');
      this.recovered.set(true);
    } catch {
      // Storage is unavailable; RunStore.state already reports it.
    }
  }

  private onFix(p: GeolocationPosition): void {
    const now = Date.now();
    this.now.set(now);
    this.lastFixAt.set(now);
    const { latitude: lat, longitude: lng, accuracy, speed } = p.coords;
    this.position.set({ lat, lng, accuracy });

    if (this.status() !== 'running') {
      this.rawGps.set(accuracy <= 40 ? 'good' : 'weak');
      return;
    }
    // After a silence the device can deliver older fixes at once: use their own
    // time, unless the device clock for GPS is clearly off.
    const ts = p.timestamp > this.startedAt - 60_000 && p.timestamp <= now ? p.timestamp : now;
    if (ts < this.resumedAt()) return;
    const outcome = this.builder.add(
      { lat, lng, accuracy, speed },
      this.bankedMs() + ts - this.resumedAt(),
    );
    this.rawGps.set(outcome === 'weak' ? 'weak' : 'good');
    if (outcome === 'added') this.points.set([...this.builder.points]);
  }

  private onError(e: GeolocationPositionError): void {
    if (e.code === e.PERMISSION_DENIED) {
      this.stopWatch();
      this.rawGps.set('denied');
      if (this.status() === 'running') {
        if (this.builder.points.length) this.pause();
        else void this.discard().finally(() => this.rawGps.set('denied'));
      }
    } else {
      // Temporary (tunnel, indoors): the watch keeps trying.
      this.rawGps.set('searching');
    }
  }

  private tick(): void {
    this.now.set(Date.now());
    if (this.status() !== 'running') return;
    if (Date.now() - this.lastDraftAt >= DRAFT_EVERY_MS) this.saveDraft();
    if (Date.now() - this.lastSentAt >= SEND_EVERY_MS) {
      this.lastSentAt = Date.now();
      this.sync.sendLive({
        id: this.id,
        startedAt: this.startedAt,
        points: this.builder.points,
      });
    }
  }

  private saveDraft(): void {
    if (this.status() === 'idle') return;
    this.lastDraftAt = Date.now();
    const running = this.status() === 'running';
    this.store
      .saveDraft({
        id: this.id,
        startedAt: this.startedAt,
        activeMs: this.bankedMs() + (running ? Date.now() - this.resumedAt() : 0),
        points: this.builder.points,
      })
      .then(
        () => this.draftFailed.set(false),
        () => this.draftFailed.set(true),
      );
  }

  private async keepAwake(): Promise<void> {
    if (this.wakeLock || !('wakeLock' in navigator)) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (this.status() !== 'running') return void lock.release();
      this.wakeLock = lock;
      this.screenAwake.set(true);
      lock.addEventListener('release', () => {
        if (this.wakeLock !== lock) return;
        this.wakeLock = null;
        this.screenAwake.set(false);
      });
    } catch {
      this.screenAwake.set(false);
    }
  }

  private letSleep(): void {
    const lock = this.wakeLock;
    this.wakeLock = null;
    this.screenAwake.set(false);
    void lock?.release();
  }

  private stopWatch(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  private gpsOff(): void {
    this.stopWatch();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.rawGps.set('off');
    this.position.set(null);
  }
}
