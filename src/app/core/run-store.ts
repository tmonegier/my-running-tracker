import { Injectable, computed, signal } from '@angular/core';
import { Draft, Run, TrackPoint } from './models';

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
}
