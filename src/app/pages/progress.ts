import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  formatDay,
  formatDuration,
  formatKm,
  formatPace,
  formatSpeed,
  paceOf,
} from '../core/format';
import { RunStore } from '../core/run-store';
import { Range, progress, records } from '../core/stats';
import { Chart, ChartPoint } from '../shared/chart';

const RANGES: { id: Range; label: string }[] = [
  { id: '4w', label: '4 weeks' },
  { id: '12w', label: '12 weeks' },
  { id: '12m', label: '12 months' },
];

@Component({
  selector: 'app-progress',
  imports: [RouterLink, Chart],
  template: `
    <div class="page">
      <h1>Progress</h1>
      @if (store.state() === 'error') {
        <p class="notice" role="alert">Saved runs could not be opened in this browser.</p>
      } @else if (store.state() === 'ready' && !store.runs().length) {
        <div class="card empty">
          <p>Your distance and pace over time will appear here after your first run.</p>
          <a class="button primary" routerLink="/">Record a run</a>
        </div>
      } @else if (store.runs().length) {
        <div class="filters">
          <div class="segmented" role="group" aria-label="Period">
            @for (r of ranges; track r.id) {
              <button
                type="button"
                [attr.aria-pressed]="range() === r.id"
                (click)="range.set(r.id)"
              >
                {{ r.label }}
              </button>
            }
          </div>
          <div class="segmented" role="group" aria-label="Unit">
            <button
              type="button"
              [attr.aria-pressed]="unit() === 'pace'"
              (click)="unit.set('pace')"
            >
              min/km
            </button>
            <button
              type="button"
              [attr.aria-pressed]="unit() === 'speed'"
              (click)="unit.set('speed')"
            >
              km/h
            </button>
          </div>
        </div>

        <dl class="stats">
          <div>
            <dt>Distance</dt>
            <dd>{{ km(data().current.distanceM, 1) }} <small>km</small></dd>
            @if (distanceDelta(); as d) {
              <dd class="delta" [class.up]="d.good">{{ d.text }}</dd>
            }
          </div>
          <div>
            <dt>{{ unit() === 'pace' ? 'Average pace' : 'Average speed' }}</dt>
            <dd>
              {{ rate(data().current.pace) }} <small>{{ rateUnit() }}</small>
            </dd>
            @if (paceDelta(); as d) {
              <dd class="delta" [class.up]="d.good">{{ d.text }}</dd>
            }
          </div>
          <div>
            <dt>Runs</dt>
            <dd>{{ data().current.runs }}</dd>
          </div>
        </dl>
        <p class="muted compare">
          {{
            data().previous.runs
              ? 'Changes are against the ' + rangeLabel() + ' before.'
              : 'There are no runs in the ' + rangeLabel() + ' before to compare with.'
          }}
        </p>

        <section class="card">
          <h2>Kilometres per {{ range() === '12m' ? 'month' : 'week' }}</h2>
          <app-chart [data]="distance()" name="Kilometres run" valueName="Distance" />
        </section>

        <section class="card">
          <h2>
            {{ unit() === 'pace' ? 'Average pace' : 'Average speed' }} per
            {{ range() === '12m' ? 'month' : 'week' }}
          </h2>
          <p class="muted">
            {{
              unit() === 'pace'
                ? 'Minutes per km. Higher on the chart is faster.'
                : 'Kilometres per hour.'
            }}
          </p>
          @if (data().current.pace !== null) {
            <app-chart
              kind="line"
              [data]="rates()"
              [inverted]="unit() === 'pace'"
              [steps]="unit() === 'pace' ? paceSteps : undefined"
              [tickFormat]="tick()"
              [name]="unit() === 'pace' ? 'Average pace' : 'Average speed'"
              [valueName]="unit() === 'pace' ? 'Pace' : 'Speed'"
            />
          } @else {
            <p>No runs in this period.</p>
          }
        </section>

        <section class="card">
          <h2>Personal bests</h2>
          <ul>
            @for (b of bests(); track b.name) {
              <li>
                <a [routerLink]="['/history', b.id]">
                  <span
                    >{{ b.name }}<br /><span class="muted">{{ b.date }}</span></span
                  ><strong>{{ b.value }}</strong>
                </a>
              </li>
            }
          </ul>
        </section>
      }
    </div>
  `,
  styles: `
    .filters {
      display: grid;
      gap: 10px;
    }
    .delta {
      font:
        400 14px/1.3 Barlow,
        sans-serif;
      color: var(--bad);
      padding-top: 4px;
    }
    .delta.up {
      color: var(--good);
    }
    .compare {
      font-size: 14px;
      margin-top: -10px;
    }
    .card h2 {
      margin-bottom: 4px;
    }
    app-chart {
      display: block;
      margin-top: 14px;
    }
    .empty {
      display: grid;
      gap: 12px;
      justify-items: start;
    }
    li a {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      padding: 10px 0;
      text-decoration: none;
      border-bottom: 1px solid var(--line);
      line-height: 1.35;
    }
    li:last-child a {
      border: 0;
    }
    strong {
      font: 600 24px/1 var(--display);
      white-space: nowrap;
    }
  `,
})
export class ProgressPage {
  protected readonly store = inject(RunStore);
  protected readonly ranges = RANGES;
  protected readonly range = signal<Range>('12w');
  protected readonly unit = signal<'pace' | 'speed'>('pace');
  protected readonly paceSteps = [5, 10, 15, 30, 60, 120, 300];
  protected readonly km = formatKm;

  protected readonly rangeLabel = computed(() => RANGES.find((r) => r.id === this.range())!.label);
  protected readonly rateUnit = computed(() => (this.unit() === 'pace' ? '/km' : 'km/h'));
  protected readonly data = computed(() => progress(this.store.runs(), this.range(), Date.now()));

  protected readonly distance = computed(() =>
    this.data().buckets.map((b): ChartPoint => ({
      label: b.label,
      title: b.title,
      value: b.distanceM / 1000,
      text: `${formatKm(b.distanceM, 1)} km`,
    })),
  );

  protected readonly rates = computed(() =>
    this.data().buckets.map((b): ChartPoint => ({
      label: b.label,
      title: b.title,
      value: b.pace === null ? null : this.unit() === 'pace' ? b.pace : 3600 / b.pace,
      text: b.pace === null ? 'no runs' : `${this.rate(b.pace)} ${this.rateUnit()}`,
    })),
  );

  protected readonly tick = computed(() =>
    this.unit() === 'pace' ? (v: number) => formatPace(v) : (v: number) => String(+v.toFixed(1)),
  );

  protected readonly distanceDelta = computed(() => {
    const { current, previous } = this.data();
    if (!previous.distanceM) return null;
    const pct = Math.round((current.distanceM / previous.distanceM - 1) * 100);
    return {
      good: pct >= 0,
      text: pct === 0 ? 'same as before' : `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'}`,
    };
  });

  protected readonly paceDelta = computed(() => {
    const { current, previous } = this.data();
    if (current.pace === null || previous.pace === null) return null;
    const diff =
      this.unit() === 'pace'
        ? previous.pace - current.pace
        : 3600 / current.pace - 3600 / previous.pace;
    const text =
      this.unit() === 'pace' ? formatPace(Math.abs(diff)) : `${Math.abs(diff).toFixed(1)} km/h`;
    if (text === '0:00' || text === '0.0 km/h') return { good: true, text: 'same as before' };
    return { good: diff > 0, text: `${text} ${diff > 0 ? 'faster' : 'slower'}` };
  });

  protected readonly bests = computed(() => {
    const r = records(this.store.runs());
    return [
      r.longest && {
        name: 'Longest run',
        run: r.longest,
        value: `${formatKm(r.longest.distanceM)} km`,
      },
      r.fastestKm && {
        name: 'Fastest kilometre',
        run: r.fastestKm,
        value: formatDuration(r.fastestKm.bestKmMs!),
      },
      r.fastestRun && {
        name: 'Fastest run over 1 km',
        run: r.fastestRun,
        value: `${this.rate(paceOf(r.fastestRun.distanceM, r.fastestRun.durationMs))} ${this.rateUnit()}`,
      },
    ].flatMap((b) =>
      b ? [{ name: b.name, value: b.value, id: b.run.id, date: formatDay(b.run.startedAt) }] : [],
    );
  });

  protected rate(pace: number | null): string {
    return this.unit() === 'pace' ? formatPace(pace) : formatSpeed(pace);
  }
}
