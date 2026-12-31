import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { TestBed } from '@angular/core/testing';
import { Run, TrackPoint } from './models';
import { RunStore } from './run-store';
import { RunSync } from './run-sync';

const point = (i: number): TrackPoint => ({ lat: 48, lng: 2, t: i * 1000, d: i * 3 });
const points = (n: number) => Array.from({ length: n }, (_, i) => point(i));
const run = (id: string): Run => ({
  id,
  startedAt: 1_800_000_000_000,
  durationMs: 9000,
  distanceM: 1027,
  splits: [{ distanceM: 1000, durationMs: 8765.4 }],
  bestKmMs: 8765.4,
  hasGap: false,
});

/** Behaves like my-running-tracker-api. */
class FakeServer {
  runs = new Map<string, any>();
  requests: string[] = [];
  down = false;

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (this.down) throw new TypeError('Failed to fetch');
    const { pathname, searchParams } = new URL(url, 'http://x');
    this.requests.push(`${init.method} ${pathname.replace('/api/runs', '')}`);
    const reply = (status: number, body?: unknown) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status });
    if ((init.headers as Record<string, string>)['Authorization'] !== 'Bearer good')
      return reply(401);
    if (pathname === '/api/key') return reply(204);
    const [, id, action] = pathname.replace('/api/runs', '').split('/');
    const body = init.body ? JSON.parse(init.body as string) : null;
    const summary = ({ points, ...r }: any) => ({ ...r, pointCount: points.length });

    if (!id && init.method === 'GET')
      return reply(200, { total: this.runs.size, runs: [...this.runs.values()].map(summary) });
    if (!id) {
      const known = this.runs.get(body.id);
      if (!known) this.runs.set(body.id, { ...body, status: 'ONGOING', points: [] });
      return reply(known ? 200 : 201, summary(this.runs.get(body.id)));
    }
    const r = this.runs.get(id);
    if (!r) return reply(404);
    if (init.method === 'DELETE') {
      this.runs.delete(id);
      return reply(204);
    }
    if (action === 'points' && init.method === 'GET') {
      const from = Number(searchParams.get('fromSeq'));
      return reply(200, { points: r.points.slice(from, from + 2) });
    }
    if (action === 'points') {
      if (r.status === 'FINISHED' || body.fromSeq > r.points.length) return reply(409);
      r.points.splice(body.fromSeq, body.points.length, ...body.points);
    } else if (action === 'finish') {
      if (body.pointCount > r.points.length) return reply(409);
      const { pointCount, ...rest } = body;
      if (!Number.isInteger(rest.bestKmMs)) return reply(400);
      Object.assign(r, rest, { status: 'FINISHED', points: r.points.slice(0, pointCount) });
    }
    return reply(200, summary(r));
  };
}

describe('RunSync', () => {
  let server: FakeServer;

  const open = async () => {
    TestBed.resetTestingModule();
    const store = TestBed.inject(RunStore);
    const sync = TestBed.inject(RunSync);
    await store.ready;
    return { store, sync };
  };
  const newDevice = () => {
    globalThis.indexedDB = new IDBFactory();
    localStorage.clear();
    return open();
  };

  beforeEach(() => {
    server = new FakeServer();
    vi.stubGlobal('fetch', server.fetch);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('contacts nobody without a key, and forgets a refused one', async () => {
    const { store, sync } = await newDevice();
    await store.finish(run('a'), points(3));
    await sync.sync();
    expect(server.requests).toEqual([]);
    await sync.connect('bad');
    expect(sync.state()).toBe('refused');
    expect(sync.connected()).toBe(false);
    expect(server.requests).toEqual(['GET /api/key']);
  });

  it('does not keep a key that could not be checked', async () => {
    const { sync } = await newDevice();
    server.down = true;
    await sync.connect('good');
    expect(sync.state()).toBe('offline');
    expect(sync.connected()).toBe(false);
    server.down = false;
    await sync.connect('good');
    expect(sync.state()).toBe('done');
  });

  it('sends the runs recorded before connecting, and gives them to a new device', async () => {
    let { store, sync } = await newDevice();
    await store.finish(run('a'), points(5));
    await sync.connect(' good ');
    expect(sync.state()).toBe('done');
    expect(sync.waiting()).toBe(0);
    expect(server.runs.get('a').status).toBe('FINISHED');

    ({ store, sync } = await newDevice());
    await sync.connect('good');
    expect(store.runs()).toEqual([
      { ...run('a'), splits: [{ distanceM: 1000, durationMs: 8765 }], bestKmMs: 8765 },
    ]);
    expect(await store.track('a')).toEqual(points(5));
  });

  it('sends only new points during a run, then finishes it', async () => {
    const { store, sync } = await newDevice();
    await sync.connect('good');
    const live = (n: number) => {
      sync.sendLive({ id: 'a', startedAt: run('a').startedAt, points: points(n) });
      return vi.waitFor(() => expect(server.runs.get('a')?.points.length).toBe(n));
    };
    await live(2);
    await live(4);
    server.requests = [];
    await store.finish(run('a'), points(5));
    await sync.sync();
    expect(server.requests.slice(0, 2)).toEqual(['POST /a/points', 'POST /a/finish']);
    expect(server.runs.get('a').points).toEqual(points(5));
  });

  it('replaces points that this device lost in a crash', async () => {
    let { store, sync } = await newDevice();
    await sync.connect('good');
    sync.sendLive({ id: 'a', startedAt: 1, points: [...points(3), point(50), point(51)] });
    await vi.waitFor(() => expect(server.runs.get('a')?.points.length).toBe(5));
    ({ store, sync } = await open());
    await store.finish(run('a'), points(4));
    await sync.sync();
    expect(server.runs.get('a').points).toEqual(points(4));
  });

  it('catches up after being offline, deletions included', async () => {
    let { store, sync } = await newDevice();
    await store.finish(run('a'), points(3));
    await sync.connect('good');

    server.down = true;
    await store.remove('a');
    await sync.forget('a');
    await store.finish(run('b'), points(3));
    await sync.sync();
    expect(sync.state()).toBe('offline');
    expect(sync.waiting()).toBe(1);

    server.down = false;
    ({ store, sync } = await open());
    await sync.sync();
    expect([...server.runs.keys()]).toEqual(['b']);
    expect(store.runs().map((r) => r.id)).toEqual(['b']);
  });

  it('sends a deleted run again once it is restored from a backup', async () => {
    const { store, sync } = await newDevice();
    await store.finish(run('a'), points(3));
    await sync.connect('good');
    const copy = await store.exportJson();
    await store.remove('a');
    await sync.forget('a');
    expect(server.runs.size).toBe(0);
    await store.importJson(copy);
    await sync.sync();
    expect(server.runs.get('a').status).toBe('FINISHED');
  });
});
