import { Component, computed, input, signal } from '@angular/core';

export interface ChartPoint {
  /** Axis label. */
  label: string;
  /** Tooltip and table label. */
  title: string;
  value: number | null;
  /** The value in words, with its unit. */
  text: string;
}

const W = 340;
const H = 200;
const M = { top: 22, right: 10, bottom: 26, left: 38 };

/** Round axis values covering min to max. `steps` lists allowed steps; otherwise 1, 2, 5 × 10ⁿ. */
export function niceTicks(min: number, max: number, steps?: number[]): number[] {
  const rough = (max - min) / 4 || 1;
  const p = 10 ** Math.floor(Math.log10(rough));
  const step =
    steps?.find((s) => s >= rough) ??
    (steps
      ? steps[steps.length - 1] * Math.ceil(rough / steps[steps.length - 1])
      : [1, 2, 5, 10].find((m) => m * p >= rough * 0.999)! * p);
  const ticks: number[] = [];
  const last = Math.ceil(max / step - 1e-9);
  for (let i = Math.floor(min / step + 1e-9); i <= last; i++) ticks.push(+(i * step).toFixed(6));
  if (ticks.length === 1) ticks.push(ticks[0] + step);
  return ticks;
}

@Component({
  selector: 'app-chart',
  template: `
    <div class="plot">
      <svg
        [attr.viewBox]="viewBox"
        tabindex="0"
        role="img"
        [attr.aria-label]="summary()"
        (pointermove)="point($event)"
        (pointerdown)="point($event)"
        (pointerleave)="active.set(null)"
        (blur)="active.set(null)"
        (keydown)="key($event)"
      >
        @for (t of ticks(); track t.y) {
          <line
            class="grid"
            [class.base]="t.base"
            [attr.x1]="left"
            [attr.x2]="right"
            [attr.y1]="t.y"
            [attr.y2]="t.y"
          />
          <text class="tick" [attr.x]="left - 8" [attr.y]="t.y + 5" text-anchor="end">
            {{ t.text }}
          </text>
        }
        @for (m of marks(); track $index) {
          @if (m.showLabel) {
            <text class="tick" [attr.x]="m.x" [attr.y]="bottom + 20" text-anchor="middle">
              {{ m.label }}
            </text>
          }
          @if (kind() === 'bar' && m.bar) {
            <path
              class="bar"
              [class.dim]="active() !== null && active() !== $index"
              [attr.d]="m.bar"
            />
          }
        }
        @if (kind() === 'line') {
          @if (activeMark(); as a) {
            <line
              class="cross"
              [attr.x1]="a.x"
              [attr.x2]="a.x"
              [attr.y1]="top"
              [attr.y2]="bottom"
            />
          }
          <path class="line" [attr.d]="linePath()" />
          @for (m of marks(); track $index) {
            @if (m.y !== null) {
              <circle
                class="dot"
                [attr.cx]="m.x"
                [attr.cy]="m.y"
                [attr.r]="active() === $index ? 7 : 5"
              />
            }
          }
        }
        @if (active() === null && lastMark(); as m) {
          <text class="value" [attr.x]="m.x" [attr.y]="m.y! - 11" text-anchor="middle">
            {{ m.short }}
          </text>
        }
      </svg>
      @if (activeMark(); as a) {
        <div class="tip" [style.left.%]="a.tip">
          <strong>{{ a.text }}</strong> {{ a.title }}
        </div>
      }
    </div>
    <details>
      <summary>Show as table</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Period</th>
            <th scope="col">{{ valueName() }}</th>
          </tr>
        </thead>
        <tbody>
          @for (p of data(); track $index) {
            <tr>
              <td>{{ p.title }}</td>
              <td>{{ p.text }}</td>
            </tr>
          }
        </tbody>
      </table>
    </details>
  `,
  styles: `
    .plot {
      position: relative;
    }
    svg {
      display: block;
      width: 100%;
      height: auto;
      touch-action: pan-y;
      border-radius: 6px;
    }
    .grid {
      stroke: var(--line);
    }
    .base,
    .cross {
      stroke: var(--axis);
    }
    text {
      font-size: 13px;
      fill: var(--muted);
    }
    .value {
      fill: var(--ink);
      font-weight: 600;
      font-size: 14px;
    }
    .bar {
      fill: var(--accent);
    }
    .dim {
      opacity: 0.45;
    }
    .line {
      fill: none;
      stroke: var(--accent);
      stroke-width: 2.5;
      stroke-linejoin: round;
      stroke-linecap: round;
    }
    .dot {
      fill: var(--accent);
      stroke: var(--surface);
      stroke-width: 2;
    }
    .tip {
      position: absolute;
      top: -6px;
      transform: translateX(-50%);
      pointer-events: none;
      white-space: nowrap;
      background: var(--ink);
      color: var(--page);
      padding: 5px 10px;
      border-radius: 6px;
      font-size: 14px;
    }
    details {
      margin-top: 8px;
    }
    summary {
      cursor: pointer;
      color: var(--muted);
      font-size: 15px;
      padding: 8px 0;
    }
  `,
})
export class Chart {
  readonly data = input.required<ChartPoint[]>();
  readonly kind = input<'bar' | 'line'>('bar');
  /** Puts small values at the top: for pace, where less is faster. */
  readonly inverted = input(false);
  readonly name = input.required<string>();
  readonly valueName = input.required<string>();
  readonly steps = input<number[]>();
  readonly tickFormat = input<(v: number) => string>((v) => String(v));

  protected readonly active = signal<number | null>(null);
  protected readonly viewBox = `0 0 ${W} ${H}`;
  protected readonly left = M.left;
  protected readonly right = W - M.right;
  protected readonly top = M.top;
  protected readonly bottom = H - M.bottom;

  private readonly scale = computed(() => {
    const v = this.data().flatMap((p) => (p.value === null ? [] : [p.value]));
    const bar = this.kind() === 'bar';
    const min = bar || !v.length ? 0 : Math.min(...v);
    const max = v.length ? Math.max(...v) : 1;
    const pad = bar ? 0 : Math.max((max - min) * 0.1, max * 0.01);
    const values = niceTicks(Math.max(0, min - pad), max + pad || 1, this.steps());
    const lo = values[0];
    const hi = values[values.length - 1];
    const y = (n: number) => {
      const f = (n - lo) / (hi - lo);
      return this.inverted()
        ? M.top + f * (this.bottom - M.top)
        : this.bottom - f * (this.bottom - M.top);
    };
    return { values, y };
  });

  protected readonly ticks = computed(() => {
    const { values, y } = this.scale();
    return values.map((v) => ({ y: y(v), text: this.tickFormat()(v), base: y(v) === this.bottom }));
  });

  protected readonly marks = computed(() => {
    const { y } = this.scale();
    const data = this.data();
    const band = (this.right - this.left) / data.length;
    const w = Math.min(24, band * 0.7);
    const every = Math.ceil(data.length / 6);
    return data.map((p, i) => {
      const x = this.left + band * (i + 0.5);
      const top = p.value === null ? null : y(p.value);
      const h = top === null ? 0 : this.bottom - top;
      const r = Math.min(4, h);
      return {
        ...p,
        // Without its unit, the label is narrow enough not to cover the next bar.
        short: p.text.split(' ')[0],
        x,
        y: top,
        // Counted from the end, so that the current period always has its label.
        showLabel: (data.length - 1 - i) % every === 0,
        tip: Math.min(78, Math.max(24, (x / W) * 100)),
        bar:
          h > 0
            ? `M${x - w / 2} ${this.bottom}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`
            : null,
      };
    });
  });

  protected readonly linePath = computed(() =>
    this.marks()
      .filter((m) => m.y !== null)
      .map((m, i) => `${i ? 'L' : 'M'}${m.x} ${m.y}`)
      .join(''),
  );

  protected readonly activeMark = computed(() => {
    const i = this.active();
    return i === null ? null : (this.marks()[i] ?? null);
  });

  protected readonly lastMark = computed(
    () =>
      this.marks()
        .filter((m) => m.value)
        .at(-1) ?? null,
  );

  protected readonly summary = computed(
    () =>
      `${this.name()}. ${this.data()
        .map((p) => `${p.title}: ${p.text}`)
        .join('; ')}`,
  );

  protected point(e: PointerEvent): void {
    const box = (e.currentTarget as SVGElement).getBoundingClientRect();
    const x = ((e.clientX - box.left) / box.width) * W;
    const n = this.data().length;
    const i = Math.floor(((x - this.left) / (this.right - this.left)) * n);
    this.active.set(Math.min(n - 1, Math.max(0, i)));
  }

  protected key(e: KeyboardEvent): void {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (e.key === 'Escape') this.active.set(null);
    if (!step) return;
    e.preventDefault();
    const n = this.data().length;
    const from = this.active() ?? (step > 0 ? -1 : n);
    this.active.set(Math.min(n - 1, Math.max(0, from + step)));
  }
}
