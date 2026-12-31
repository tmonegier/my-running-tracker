import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { TestBed } from '@angular/core/testing';
import { Auth } from './auth';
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

/** Behaves like my-running-tracker-api and Neon Auth. A token is the id of the user and its end. */
class FakeServer {
  runs = new Map<string, any>();
  requests: string[] = [];
  down = false;
  /** The user whose session cookie the browser has. */
  session: string | null = null;
  tokens = 0;
  refused = 0;

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    if (this.down) throw new TypeError('Failed to fetch');
    const { pathname, searchParams } = new URL(url, 'http://x');
    const reply = (status: number, body?: unknown, headers = {}) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
    if (pathname.startsWith('/neondb/auth')) {
      if (pathname.endsWith('/sign-in/email')) this.session = JSON.parse(init.body as string).email;
      if (pathname.endsWith('/sign-out')) this.session = null;
      const user = { id: this.session, email: this.session };
      if (!this.session) return new Response('null');
      if (pathname.endsWith('/get-session')) this.tokens++;
      const token = `${this.session} ${Date.now() + 15 * 60_000}`;
      return reply(200, { user }, { 'set-auth-jwt': token });
    }
    const [, user, end] = (init.headers as Record<string, string>)['Authorization'].split(' ');
    if (Number(end) < Date.now()) {
      this.refused++;
      return reply(401);
    }
    this.requests.push(`${init.method} ${pathname.replace('/api/runs', '')}`);
    const mine = [...this.runs.values()].filter((r) => r.user === user);
    const [, id, action] = pathname.replace('/api/runs', '').split('/');
    const body = init.body ? JSON.parse(init.body as string) : null;
    const summary = ({ points, user, ...r }: any) => ({ ...r, pointCount: points.length });

    if (!id && init.method === 'GET')
      return reply(200, { total: mine.length, runs: mine.map(summary) });
    if (!id) {
      const known = this.runs.get(body.id);
      if (!known) this.runs.set(body.id, { ...body, user, status: 'ONGOING', points: [] });
      // Saved before accounts existed.
      else known.user ??= user;
      if (known && known.user !== user) return reply(403);
      return reply(known ? 200 : 201, summary(this.runs.get(body.id)));
    }
    const r = this.runs.get(id);
    if (!r || r.user !== user) return reply(404);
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
    const auth = TestBed.inject(Auth);
    const signIn = async (user = 'me') => {
      await auth.signIn(user, 'password');
      await sync.sync();
    };
    await store.ready;
    return { store, sync, auth, signIn };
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

  it('contacts nobody without an account', async () => {
    const { store, sync } = await newDevice();
    await store.finish(run('a'), points(3));
    await sync.sync();
    expect(server.requests).toEqual([]);
    expect(sync.waiting()).toBe(1);
  });

  it('asks to sign in again once the session has ended', async () => {
    let { store, sync, auth, signIn } = await newDevice();
    await signIn();
    server.session = null;
    ({ store, sync, auth, signIn } = await open());
    expect(auth.user()).not.toBeNull();
    await store.finish(run('a'), points(3));
    await sync.sync();
    expect(auth.user()).toBeNull();
    expect(auth.expired()).toBe(true);
    await signIn();
    expect(sync.state()).toBe('done');
    expect(server.runs.get('a').user).toBe('me');
  });

  it('stays signed in without a network', async () => {
    let { sync, auth, signIn } = await newDevice();
    await signIn();
    server.down = true;
    ({ sync, auth } = await open());
    await sync.sync();
    expect(sync.state()).toBe('offline');
    expect(auth.user()?.id).toBe('me');
  });

  it('sends everything again to the first account, for runs saved before accounts existed', async () => {
    await newDevice();
    server.runs.set('a', { id: 'a', status: 'FINISHED', points: points(3) });
    localStorage.setItem('runs-sent', '["a"]');
    const { store: again, sync: later, signIn: enter } = await open();
    await again.finish(run('a'), points(3));
    await enter();
    expect(server.runs.get('a').user).toBe('me');
    expect(later.waiting()).toBe(0);
  });

  it('leaves the runs of another account alone', async () => {
    const { store, sync, auth, signIn } = await newDevice();
    await store.finish(run('a'), points(3));
    await signIn('me');
    await auth.signOut();
    expect(auth.user()).toBeNull();
    await signIn('you');
    expect(sync.state()).toBe('done');
    expect(sync.waiting()).toBe(0);
    expect(server.runs.get('a').user).toBe('me');
  });

  it('sends the runs recorded before signing in, and gives them to a new device', async () => {
    let { store, sync, signIn } = await newDevice();
    await store.finish(run('a'), points(5));
    await signIn();
    expect(sync.state()).toBe('done');
    expect(sync.waiting()).toBe(0);
    expect(server.runs.get('a').status).toBe('FINISHED');

    ({ store, sync, signIn } = await newDevice());
    await signIn();
    expect(store.runs()).toEqual([
      { ...run('a'), splits: [{ distanceM: 1000, durationMs: 8765 }], bestKmMs: 8765 },
    ]);
    expect(await store.track('a')).toEqual(points(5));
  });

  it('sends only new points during a run, then finishes it', async () => {
    const { store, sync, signIn } = await newDevice();
    await signIn();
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

  describe('on a long run', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    const send = async (sync: RunSync, minute: number) => {
      sync.sendLive({ id: 'a', startedAt: 1_800_000_000_000, points: points(minute) });
      await vi.waitFor(() => expect(server.runs.get('a')?.points.length).toBe(minute), {
        interval: 1,
      });
    };

    it('renews the token before it runs out', async () => {
      const { auth, sync, signIn } = await newDevice();
      await signIn();
      for (let minute = 1; minute <= 300; minute++) {
        vi.setSystemTime(Date.now() + 60_000);
        await send(sync, minute);
      }
      expect(server.tokens).toBeGreaterThan(20);
      expect(server.refused).toBe(0);
      expect(auth.user()).not.toBeNull();
    });

    it('gets a new token at once when the server refuses it', async () => {
      const { auth, sync, signIn } = await newDevice();
      await signIn();
      await send(sync, 1);
      // The clock of the phone was ahead when it got the token, so it keeps it for too long.
      (auth as any).token.until += 3_600_000;
      vi.setSystemTime(Date.now() + 20 * 60_000);
      await send(sync, 2);
      expect(server.refused).toBe(1);
      expect(auth.user()).not.toBeNull();
    });
  });

  it('replaces points that this device lost in a crash', async () => {
    let { store, sync, signIn } = await newDevice();
    await signIn();
    sync.sendLive({ id: 'a', startedAt: 1, points: [...points(3), point(50), point(51)] });
    await vi.waitFor(() => expect(server.runs.get('a')?.points.length).toBe(5));
    ({ store, sync } = await open());
    await store.finish(run('a'), points(4));
    await sync.sync();
    expect(server.runs.get('a').points).toEqual(points(4));
  });

  it('catches up after being offline, deletions included', async () => {
    let { store, sync, signIn } = await newDevice();
    await store.finish(run('a'), points(3));
    await signIn();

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
});
