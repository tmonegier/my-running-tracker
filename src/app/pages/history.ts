import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  formatDate,
  formatDay,
  formatDuration,
  formatKm,
  formatPace,
  formatTime,
  paceOf,
} from '../core/format';
import { Run } from '../core/models';
import { RunStore } from '../core/run-store';

@Component({
  selector: 'app-history',
  imports: [RouterLink],
  template: `
    <div class="page">
      <h1>History</h1>
      @if (store.state() === 'error') {
        <p class="notice" role="alert">Saved runs could not be opened in this browser.</p>
      } @else if (store.state() === 'ready' && !store.runs().length) {
        <div class="card empty">
          <p>No runs yet. Your finished runs will be listed here.</p>
          <a class="button primary" routerLink="/">Record a run</a>
        </div>
      }
      @for (m of months(); track m.title) {
        <section>
          <header>
            <h2>{{ m.title }}</h2>
            <span class="muted">{{ km(m.distanceM, 1) }} km</span>
          </header>
          <ul>
            @for (r of m.runs; track r.id) {
              <li>
                <a [routerLink]="['/history', r.id]">
                  <span class="dist">{{ km(r.distanceM) }} <small>km</small></span>
                  <span class="info"
                    >{{ day(r.startedAt) }}<br /><span class="muted"
                      >{{ hour(r.startedAt) }}, {{ time(r.durationMs) }}</span
                    ></span
                  >
                  <span class="pace">{{ pace(r) }}<small> /km</small></span>
                </a>
              </li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  styles: `
    header {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding-bottom: 6px;
      border-bottom: 1px solid var(--axis);
    }
    li a {
      display: grid;
      grid-template-columns: 96px 1fr auto;
      gap: 12px;
      align-items: center;
      padding: 12px 0;
      text-decoration: none;
      border-bottom: 1px solid var(--line);
      line-height: 1.35;
    }
    .dist {
      font: 600 30px/1 var(--display);
    }
    .pace {
      font: 600 22px/1 var(--display);
    }
    small {
      font:
        400 14px Barlow,
        sans-serif;
      color: var(--muted);
    }
    .empty {
      display: grid;
      gap: 12px;
      justify-items: start;
    }
  `,
})
export class HistoryPage {
  protected readonly store = inject(RunStore);
  protected readonly km = formatKm;
  protected readonly time = formatDuration;
  protected readonly day = formatDay;
  protected readonly hour = formatTime;
  protected readonly pace = (r: Run) => formatPace(paceOf(r.distanceM, r.durationMs));

  protected readonly months = computed(() => {
    const groups = new Map<string, { title: string; distanceM: number; runs: Run[] }>();
    for (const r of this.store.runs()) {
      const title = formatDate(r.startedAt, { month: 'long', year: 'numeric' });
      const g = groups.get(title) ?? { title, distanceM: 0, runs: [] };
      g.runs.push(r);
      g.distanceM += r.distanceM;
      groups.set(title, g);
    }
    return [...groups.values()];
  });
}
