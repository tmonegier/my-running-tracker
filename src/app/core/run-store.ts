import { Injectable, computed, signal } from '@angular/core';
import { Draft, Run, TrackPoint } from './models';

interface Backup {
  app: 'running-tracker';
  version: 1;
  runs: (Run & { points: TrackPoint[] })[];
}

const DB_NAME = 'running-tracker';

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

/** Runs are kept in IndexedDB, on this device. RunSync copies them to the server. */
@Injectable({ providedIn: 'root' })
export class RunStore {
  private readonly all = signal<Run[]>([]);
  /** Newest first. */
  readonly runs = computed(() => [...this.all()].sort((a, b) => b.startedAt - a.startedAt));
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');

  private db?: Promise<IDBDatabase>;
  readonly ready = this.load();

  private open(): Promise<IDBDatabase> {
    return (this.db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('runs', { keyPath: 'id' });
        req.result.createObjectStore('tracks');
        req.result.createObjectStore('draft');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  }

  private async load(): Promise<void> {
    try {
      const db = await this.open();
      this.all.set(await result(db.transaction('runs').objectStore('runs').getAll()));
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  async track(id: string): Promise<TrackPoint[]> {
    const db = await this.open();
    return (await result(db.transaction('tracks').objectStore('tracks').get(id))) ?? [];
  }

  /** Saves the finished run and clears the draft in one step: never one without the other. */
  async finish(run: Run, points: TrackPoint[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['runs', 'tracks', 'draft'], 'readwrite');
    tx.objectStore('runs').put(run);
    tx.objectStore('tracks').put(points, run.id);
    tx.objectStore('draft').clear();
    await done(tx);
    this.all.update((l) => [...l.filter((r) => r.id !== run.id), run]);
    // Asks the browser not to clear the data when storage runs low.
    navigator.storage?.persist?.().catch(() => undefined);
  }

  /** Adds a run that comes from the server. */
  async add(run: Run, points: TrackPoint[]): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['runs', 'tracks'], 'readwrite');
    tx.objectStore('runs').put(run);
    tx.objectStore('tracks').put(points, run.id);
    await done(tx);
    this.all.update((l) => [...l.filter((r) => r.id !== run.id), run]);
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(['runs', 'tracks'], 'readwrite');
    tx.objectStore('runs').delete(id);
    tx.objectStore('tracks').delete(id);
    await done(tx);
    this.all.update((l) => l.filter((r) => r.id !== id));
  }

  async saveDraft(draft: Draft): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('draft', 'readwrite');
    tx.objectStore('draft').put(draft, 'current');
    await done(tx);
  }

  async loadDraft(): Promise<Draft | undefined> {
    const db = await this.open();
    return result(db.transaction('draft').objectStore('draft').get('current'));
  }

  async clearDraft(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction('draft', 'readwrite');
    tx.objectStore('draft').clear();
    await done(tx);
  }

  async exportJson(): Promise<string> {
    const runs = await Promise.all(
      this.runs().map(async (r) => ({ ...r, points: await this.track(r.id) })),
    );
    return JSON.stringify({ app: 'running-tracker', version: 1, runs } satisfies Backup);
  }

  /** Adds the runs of a backup. A run already here is replaced, never duplicated. */
  async importJson(text: string): Promise<number> {
    const runs = parseBackup(text);
    const db = await this.open();
    const tx = db.transaction(['runs', 'tracks'], 'readwrite');
    for (const { points, ...run } of runs) {
      tx.objectStore('runs').put(run);
      tx.objectStore('tracks').put(points, run.id);
    }
    await done(tx);
    const ids = new Set(runs.map((r) => r.id));
    this.all.update((l) => [
      ...l.filter((r) => !ids.has(r.id)),
      ...runs.map(({ points, ...r }) => r),
    ]);
    return ids.size;
  }
}

export function parseBackup(text: string): Backup['runs'] {
  const num = (v: unknown): v is number => typeof v === 'number' && isFinite(v) && v >= 0;
  const coord = (v: unknown, max: number) => typeof v === 'number' && Math.abs(v) <= max;
  let data: Backup;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not a backup from this app.');
  }
  if (data?.app !== 'running-tracker' || data.version !== 1 || !Array.isArray(data.runs)) {
    throw new Error('This file is not a backup from this app.');
  }
  const valid = data.runs.every(
    (r) =>
      r &&
      typeof r.id === 'string' &&
      r.id !== '' &&
      num(r.startedAt) &&
      num(r.durationMs) &&
      num(r.distanceM) &&
      (r.bestKmMs === null || num(r.bestKmMs)) &&
      Array.isArray(r.splits) &&
      r.splits.every((s) => s && num(s.distanceM) && num(s.durationMs)) &&
      Array.isArray(r.points) &&
      r.points.every((p) => p && coord(p.lat, 90) && coord(p.lng, 180) && num(p.t) && num(p.d)),
  );
  if (!valid) throw new Error('This backup is damaged, so nothing was imported.');
  return data.runs;
}
