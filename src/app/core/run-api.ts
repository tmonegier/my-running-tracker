import { Run, Split, TrackPoint } from './models';

/** The server answered, but not with a success. */
export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`The server answered ${status}`);
  }
}

/** What the server keeps about a run. Its times are ISO dates and whole milliseconds. */
export interface RemoteRun extends Omit<Run, 'startedAt' | 'splits'> {
  startedAt: string;
  status: 'ONGOING' | 'FINISHED';
  pointCount: number;
}

const RUNS = '/api/runs';
const TIMEOUT_MS = 30_000;
const PAGE = 200;
/** The most points the server takes or gives in one request. */
export const BATCH = 5000;

/** Calls my-running-tracker-api, which is served under /api of the same site. */
export class RunApi {
  /** @param token gives the token of the signed-in user, for each request, or a new one */
  constructor(private readonly token: (renew: boolean) => Promise<string>) {}

  /**
   * Creates the run, or returns the existing one if the server already has it. Fails with
   * status 403 if it belongs to another account.
   */
  create(id: string, startedAt: number): Promise<RemoteRun> {
    return this.call('POST', RUNS, { id, startedAt: new Date(startedAt).toISOString() });
  }

  addPoints(id: string, fromSeq: number, points: readonly TrackPoint[]): Promise<RemoteRun> {
    return this.call('POST', `${RUNS}/${id}/points`, {
      fromSeq,
      points: points.map((p) => ({ ...p, t: Math.round(p.t) })),
    });
  }

  finish(run: Run, pointCount: number): Promise<void> {
    return this.call('POST', `${RUNS}/${run.id}/finish`, {
      pointCount,
      durationMs: Math.round(run.durationMs),
      distanceM: run.distanceM,
      bestKmMs: run.bestKmMs === null ? null : Math.round(run.bestKmMs),
      hasGap: run.hasGap,
      splits: run.splits.map((s) => ({ ...s, durationMs: Math.round(s.durationMs) })),
    });
  }

  async list(): Promise<RemoteRun[]> {
    const all: RemoteRun[] = [];
    for (;;) {
      const page = await this.call<{ total: number; runs: RemoteRun[] }>(
        'GET',
        `${RUNS}?limit=${PAGE}&offset=${all.length}`,
      );
      all.push(...page.runs);
      if (!page.runs.length || all.length >= page.total) return all;
    }
  }

  async download(id: string): Promise<{ run: Run; points: TrackPoint[] }> {
    const r = await this.call<RemoteRun & { splits: Split[] }>('GET', `${RUNS}/${id}`);
    const points: TrackPoint[] = [];
    while (points.length < r.pointCount) {
      const page = await this.call<{ points: TrackPoint[] }>(
        'GET',
        `${RUNS}/${id}/points?fromSeq=${points.length}&limit=${BATCH}`,
      );
      if (!page.points.length) break;
      points.push(...page.points);
    }
    return {
      run: {
        id: r.id,
        startedAt: Date.parse(r.startedAt),
        durationMs: r.durationMs,
        distanceM: r.distanceM,
        splits: r.splits,
        bestKmMs: r.bestKmMs,
        hasGap: r.hasGap,
      },
      points,
    };
  }

  /** A run that is already gone counts as deleted. */
  async remove(id: string): Promise<void> {
    try {
      await this.call('DELETE', `${RUNS}/${id}`);
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
  }

  private async call<T>(method: string, path: string, body?: unknown, renew = false): Promise<T> {
    const response = await fetch(path, {
      method,
      headers: {
        Authorization: `Bearer ${await this.token(renew)}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // The token ran out early, for example because the clock of the phone was changed.
    if (response.status === 401 && !renew) return this.call(method, path, body, true);
    if (!response.ok) throw new ApiError(response.status);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
}
