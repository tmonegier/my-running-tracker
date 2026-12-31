import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  formatDay,
  formatDuration,
  formatKm,
  formatPace,
  formatSpeed,
  formatTime,
  paceOf,
} from '../core/format';
import { RunStore } from '../core/run-store';
import { RunSync } from '../core/run-sync';
import { RouteMap } from '../shared/route-map';

@Component({
  selector: 'app-run-detail',
  imports: [RouterLink, RouteMap],
  template: `
    <div class="page">
      <div class="top">
        <a routerLink="/history">Back to history</a>
        @if (run() && !confirm()) {
          <button type="button" aria-label="Delete this run" (click)="confirm.set(true)">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.3 11v5M13.7 11v5" />
            </svg>
          </button>
        }
      </div>
      @if (run(); as r) {
        @if (confirm()) {
          <div class="confirm" role="alert">
            <p>
              {{
                failed()
                  ? 'The run could not be deleted. Try again.'
                  : 'Delete this run? It cannot be recovered.'
              }}
            </p>
            <button type="button" (click)="confirm.set(false); failed.set(false)">Keep it</button>
            <button type="button" class="primary" (click)="remove()">Delete run</button>
          </div>
        }
        <div>
          <h1>{{ day(r.startedAt) }}</h1>
          <p class="muted">Started at {{ hour(r.startedAt) }}</p>
        </div>
        @if (track.error()) {
          <p class="notice" role="alert">The route of this run could not be opened.</p>
        } @else if (track.hasValue() && track.value().length) {
          <app-route-map [points]="track.value()" />
        } @else if (track.hasValue()) {
          <p class="notice">No GPS position was recorded during this run.</p>
        }
        @if (r.hasGap) {
          <p class="notice">
            GPS stopped for a while. The dotted parts are straight lines, so you probably ran a
            little more.
          </p>
        }
        <dl class="stats">
          <div>
            <dt>Distance</dt>
            <dd>{{ km(r.distanceM) }} <small>km</small></dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{{ time(r.durationMs) }}</dd>
          </div>
          <div>
            <dt>Average pace</dt>
            <dd>{{ pace(average()) }} <small>/km</small></dd>
          </div>
          <div>
            <dt>Speed</dt>
            <dd>{{ speed(average()) }} <small>km/h</small></dd>
          </div>
          @if (r.bestKmMs !== null) {
            <div>
              <dt>Fastest km</dt>
              <dd>{{ time(r.bestKmMs) }}</dd>
            </div>
          }
        </dl>
        @if (splits().length) {
          <section
            class="card"
            [style.--rows]="splits().length"
            tabindex="0"
            aria-label="Kilometre by kilometre"
          >
            <table>
              <thead>
                <tr>
                  <th scope="col">Km</th>
                  <th scope="col">Longer is faster</th>
                  <th scope="col">Pace</th>
                </tr>
              </thead>
              <tbody>
                @for (s of splits(); track $index) {
                  <tr>
                    <td>{{ s.label }}</td>
                    <td class="cell"><i [style.width.%]="s.width"></i></td>
                    <td>{{ pace(s.pace) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
      } @else if (store.state() !== 'loading') {
        <h1>Run not found</h1>
        <p>It may have been deleted, or recorded on another device.</p>
      }
    </div>
  `,
  styles: `
    /* The page fits the screen: the map and the kilometre list share the space
       that the rest leaves, and a long list scrolls inside its card. */
    :host,
    .page {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .page {
      width: 100%;
      gap: 12px;
      padding-block: 8px 12px;
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      min-height: 44px;
    }
    .top a {
      padding: 10px 0;
    }
    .top button {
      border: 0;
      min-height: 44px;
      width: 48px;
      padding: 0;
      margin-right: -12px;
    }
    .top svg {
      width: 24px;
      height: 24px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
    .confirm {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 12px;
    }
    .confirm p {
      flex-basis: 100%;
      font-weight: 600;
    }
    .confirm button {
      flex: 1;
    }
    .notice {
      font-size: 14px;
      padding: 8px 12px;
    }
    app-route-map {
      flex: 1.2 1 0;
      min-height: 120px;
    }
    .stats {
      gap: 8px 12px;
    }
    .card {
      --full: calc(var(--rows) * 36px + 50px);
      flex: 1 1 0;
      min-height: min(var(--full), 122px);
      max-height: var(--full);
      padding: 0 16px 8px;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    tr {
      height: 36px;
    }
    th,
    td {
      padding: 0;
    }
    th {
      position: sticky;
      top: 0;
      background: var(--surface);
      height: 40px;
    }
    .cell,
    th:nth-child(2) {
      width: 60%;
      padding: 0 12px;
      text-align: left;
    }
    .cell i {
      display: block;
      height: 12px;
      border-radius: 0 4px 4px 0;
      background: var(--accent);
    }
  `,
})
export class RunDetailPage {
  /** From the URL. */
  readonly id = input.required<string>();
  protected readonly store = inject(RunStore);
  private readonly sync = inject(RunSync);
  private readonly router = inject(Router);

  protected readonly run = computed(() => this.store.runs().find((r) => r.id === this.id()));
  protected readonly track = resource({
    params: () => this.id(),
    loader: ({ params }) => this.store.track(params),
  });
  protected readonly average = computed(() => {
    const r = this.run();
    return r ? paceOf(r.distanceM, r.durationMs) : null;
  });
  protected readonly splits = computed(() => {
    const list = (this.run()?.splits ?? []).map((s, i) => ({
      label: s.distanceM === 1000 ? `${i + 1}` : `last ${Math.round(s.distanceM)} m`,
      pace: paceOf(s.distanceM, s.durationMs),
    }));
    const fastest = Math.min(...list.flatMap((s) => (s.pace ? [s.pace] : [])));
    return list.map((s) => ({ ...s, width: s.pace ? (fastest / s.pace) * 100 : 0 }));
  });
  protected readonly confirm = signal(false);
  protected readonly failed = signal(false);

  protected readonly km = formatKm;
  protected readonly time = formatDuration;
  protected readonly pace = formatPace;
  protected readonly speed = formatSpeed;
  protected readonly day = formatDay;
  protected readonly hour = formatTime;

  protected async remove(): Promise<void> {
    try {
      const id = this.id();
      await this.store.remove(id);
      void this.sync.forget(id);
      await this.router.navigate(['/history']);
    } catch {
      this.failed.set(true);
    }
  }
}
