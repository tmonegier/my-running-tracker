import { Injectable, computed, inject, signal } from '@angular/core';
import { Draft, Run, TrackPoint } from './models';
import { ApiError, BATCH, RunApi } from './run-api';
import { RunStore } from './run-store';

const KEY = 'api-key';
const SENT = 'runs-sent';
const DELETED = 'runs-deleted';

/**
 * Keeps a copy of the runs on the server. The phone stays the reference: runs are saved
 * there first, so recording never depends on the network, and are sent when possible.
 */
@Injectable({ providedIn: 'root' })
export class RunSync {
  private readonly store = inject(RunStore);

  private readonly key = signal(read(KEY) ?? '');
  /** Runs the server has in full. */
  private readonly sent = signal(readIds(SENT));
  /** Runs deleted here that the server may still have. */
  private deleted = readIds(DELETED);

  readonly connected = computed(() => this.key() !== '');
  readonly state = signal<'idle' | 'checking' | 'busy' | 'done' | 'offline' | 'refused' | 'failed'>(
    'idle',
  );
  readonly waiting = computed(() => this.store.runs().filter((r) => !this.sent().has(r.id)).length);

  /** One operation at a time, so that a run is never sent and deleted at once. */
  private queue: Promise<unknown> = Promise.resolve();
  /** How many points of the run in progress the server has. Unknown after a restart. */
  private live: { id: string; count: number } | null = null;
  private livePending = false;

  constructor() {
    window.addEventListener('online', () => void this.sync());
    void this.sync();
  }

  /** Asks the server to check the key, and keeps it only if it is right. */
  async connect(key: string): Promise<void> {
    key = key.trim();
    // Other characters cannot be sent in a header, so they cannot be part of the key.
    if (!/^[\x21-\x7e]+$/.test(key)) return this.state.set('refused');
    this.state.set('checking');
    try {
      await new RunApi(key).checkKey();
    } catch (e) {
      return this.fail(e);
    }
    this.setKey(key);
    await this.sync();
  }

  /** Runs stay both on this device and on the server. */
  disconnect(): void {
    this.setKey('');
    this.state.set('idle');
  }

  /** Sends what the server lacks, then fetches what this device lacks. */
  sync(): Promise<void> {
    return this.enqueue(async (api) => {
      await this.store.ready;
      if (this.store.state() !== 'ready') return;
      this.state.set('busy');
      let failed = false;
      const attempt = async (work: () => Promise<void>) => {
        try {
          await work();
        } catch (e) {
          // A problem with one run must not hold back the others.
          if (!(e instanceof ApiError) || e.status === 401 || e.status >= 500) throw e;
          failed = true;
        }
      };

      const here = new Set(this.store.runs().map((r) => r.id));
      // A deleted run that is here again was restored from a backup.
      this.setDeleted([...this.deleted].filter((id) => !here.has(id)));
      for (const id of [...this.deleted]) {
        await attempt(async () => {
          await api.remove(id);
          this.setDeleted([...this.deleted].filter((d) => d !== id));
        });
      }
      for (const run of this.store.runs()) {
        if (this.sent().has(run.id)) continue;
        await attempt(async () => {
          await this.upload(api, run, await this.store.track(run.id));
          this.markSent(run.id);
        });
      }
      for (const remote of await api.list()) {
        const known = this.store.runs().some((r) => r.id === remote.id);
        if (remote.status !== 'FINISHED' || known || this.deleted.has(remote.id)) continue;
        await attempt(async () => {
          const { run, points } = await api.download(remote.id);
          // Deleted here while it was downloading.
          if (this.deleted.has(run.id)) return;
          await this.store.add(run, points);
          this.markSent(run.id);
        });
      }
      this.state.set(failed ? 'failed' : 'done');
    });
  }

  /** Sends the new points of the run in progress. Failures are made up for by the next call. */
  sendLive(draft: Pick<Draft, 'id' | 'startedAt' | 'points'>): void {
    if (this.livePending) return;
    this.livePending = true;
    const points = [...draft.points];
    void this.enqueue(async (api) => {
      await this.sendPoints(api, draft.id, draft.startedAt, points);
      if (this.state() === 'offline') this.state.set('done');
    }).finally(() => (this.livePending = false));
  }

  /** Call once a run is deleted here. */
  forget(id: string): Promise<void> {
    this.setDeleted([...this.deleted, id]);
    this.setSent([...this.sent()].filter((s) => s !== id));
    return this.sync();
  }

  private async upload(api: RunApi, run: Run, points: TrackPoint[]): Promise<void> {
    if (await this.sendPoints(api, run.id, run.startedAt, points)) {
      await api.finish(run, points.length);
    }
    this.live = null;
  }

  /** Returns false if the server already has the finished run. */
  private async sendPoints(
    api: RunApi,
    id: string,
    startedAt: number,
    points: TrackPoint[],
  ): Promise<boolean> {
    if (this.live?.id !== id) {
      this.live = null;
      if ((await api.create(id, startedAt)).status === 'FINISHED') return false;
      // From the start: after a crash, the server can have points that this device lost.
      this.live = { id, count: 0 };
    }
    const live = this.live;
    try {
      while (live.count < points.length) {
        const batch = points.slice(live.count, live.count + BATCH);
        await api.addPoints(id, live.count, batch);
        live.count += batch.length;
      }
    } catch (e) {
      // The server does not have what we think it has: start over next time.
      if (e instanceof ApiError) this.live = null;
      throw e;
    }
    return true;
  }

  private enqueue(work: (api: RunApi) => Promise<void>): Promise<void> {
    const next = this.queue.then(async () => {
      const key = this.key();
      if (!key) return;
      try {
        await work(new RunApi(key));
      } catch (e) {
        // The key was changed meanwhile, so this failure says nothing about the new one.
        if (this.key() !== key) return;
        this.fail(e);
        if (this.state() === 'refused') this.setKey('');
      }
    });
    this.queue = next;
    return next;
  }

  private fail(e: unknown): void {
    if (!(e instanceof ApiError)) this.state.set('offline');
    else this.state.set(e.status === 401 ? 'refused' : 'failed');
  }

  private setKey(key: string): void {
    this.key.set(key);
    write(KEY, key);
  }

  private markSent(id: string): void {
    this.setSent([...this.sent(), id]);
  }

  private setSent(ids: string[]): void {
    this.sent.set(new Set(ids));
    write(SENT, JSON.stringify([...this.sent()]));
  }

  private setDeleted(ids: string[]): void {
    this.deleted = new Set(ids);
    write(DELETED, JSON.stringify([...this.deleted]));
  }
}

// Losing these is harmless, because sending a run twice changes nothing. So a browser
// that blocks storage only costs repeated work.
function read(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function readIds(name: string): Set<string> {
  try {
    return new Set<string>(JSON.parse(read(name) ?? '[]'));
  } catch {
    return new Set();
  }
}

function write(name: string, value: string): void {
  try {
    localStorage.setItem(name, value);
  } catch {
    // Kept in memory until the app closes.
  }
}
