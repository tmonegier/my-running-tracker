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
import { RouteMap } from '../shared/route-map';

@Component({
  selector: 'app-run-detail',
  imports: [RouterLink, RouteMap],
  template: `
    <div class="page">
      <a routerLink="/history" class="back">Back to history</a>
      @if (run(); as r) {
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
            GPS stopped for part of this run. The dotted parts are straight lines, so the real
            distance is probably a little longer.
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
          <section class="card">
            <h2>Kilometre by kilometre</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Km</th>
                  <th scope="col"><span class="sr">Relative speed</span></th>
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
            <p class="muted">A longer bar is a faster kilometre.</p>
          </section>
        }
        <div class="delete">
          @if (confirm()) {
            <p>Delete this run? It cannot be recovered.</p>
            <button type="button" (click)="confirm.set(false)">Keep it</button>
            <button type="button" class="primary" (click)="remove()">Delete run</button>
          } @else {
            <button type="button" (click)="confirm.set(true)">Delete this run</button>
          }
          @if (failed()) {
            <p role="alert">The run could not be deleted. Try again.</p>
          }
        </div>
      } @else if (store.state() !== 'loading') {
        <h1>Run not found</h1>
        <p>It may have been deleted, or recorded on another device.</p>
      }
    </div>
  `,
  styles: `
    .back {
      justify-self: start;
      padding: 8px 0;
    }
    app-route-map {
      height: 300px;
    }
    .cell {
      width: 60%;
      padding: 0 12px;
    }
    .cell i {
      display: block;
      height: 12px;
      border-radius: 0 4px 4px 0;
      background: var(--accent);
    }
    .card p {
      font-size: 14px;
      margin-top: 8px;
    }
    .sr {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
    }
    .delete {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
    .delete p {
      flex-basis: 100%;
      font-weight: 600;
    }
  `,
})
export class RunDetailPage {
  /** From the URL. */
  readonly id = input.required<string>();
  protected readonly store = inject(RunStore);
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
      await this.store.remove(this.id());
      await this.router.navigate(['/history']);
    } catch {
      this.failed.set(true);
    }
  }
}
