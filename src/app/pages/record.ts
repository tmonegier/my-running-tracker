import { Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { accuracyColor, formatDuration, formatKm, formatPace, paceOf } from '../core/format';
import { RunStore } from '../core/run-store';
import { Tracker } from '../core/tracker';
import { RouteMap } from '../shared/route-map';

const HOLD_MS = 1000;

@Component({
  selector: 'app-record',
  imports: [RouteMap],
  template: `
    <section class="record">
      <h1 class="sr">Record a run</h1>
      <app-route-map
        [points]="tracker.points()"
        [position]="tracker.position()"
        [follow]="true"
        label="Map of your current position and route"
      />

      <p class="gps" role="status" [class.warn]="!gpsColor()">
        <i aria-hidden="true" [style.background]="gpsColor()"></i>{{ gps().text }}
      </p>

      @if (tracker.recovered()) {
        <p class="notice">
          This run was interrupted when the app closed. Resume it, or finish to save what was
          recorded.
        </p>
      }
      @if (store.state() === 'error' || tracker.draftFailed()) {
        <p class="notice" role="alert">
          This browser is not letting the app store data, so a run may not be saved. Private
          browsing or full storage can cause this.
        </p>
      }
      @if (error()) {
        <p class="notice" role="alert">{{ error() }}</p>
      }

      @if (tracker.status() !== 'idle') {
        <div class="hero">
          <span>{{ km(tracker.distanceM()) }}</span> km
        </div>
        <dl class="stats">
          <div>
            <dt>Time</dt>
            <dd>{{ time(tracker.elapsedMs()) }}</dd>
          </div>
          <div>
            <dt>Current pace</dt>
            <dd>{{ pace(tracker.pace()) }} <small>/km</small></dd>
          </div>
          <div>
            <dt>Average pace</dt>
            <dd>{{ pace(average()) }} <small>/km</small></dd>
          </div>
        </dl>
      }

      <div class="actions">
        @switch (tracker.status()) {
          @case ('idle') {
            @if (tracker.gps() === 'off' || tracker.gps() === 'denied') {
              <button type="button" class="big" (click)="tracker.locate()">Locate me</button>
            }
            <button type="button" class="big primary" (click)="start()">Start run</button>
          }
          @case ('running') {
            <button type="button" class="big" (click)="locked.set(true)">Lock screen</button>
            <button type="button" class="big primary" (click)="tracker.pause()">Pause</button>
          }
          @case ('paused') {
            @if (confirmDiscard()) {
              <p class="ask">Delete this run? It cannot be recovered.</p>
              <button type="button" class="big" (click)="confirmDiscard.set(false)">Keep it</button>
              <button type="button" class="big primary" (click)="discard()">Delete run</button>
            } @else {
              <button type="button" class="big" [disabled]="busy()" (click)="finish()">
                Finish and save
              </button>
              <button
                type="button"
                class="big primary"
                [disabled]="busy()"
                (click)="tracker.resume()"
              >
                Resume
              </button>
              <button
                type="button"
                class="plain"
                [disabled]="busy()"
                (click)="confirmDiscard.set(true)"
              >
                Discard this run
              </button>
            }
          }
        }
      </div>
      @if (tracker.status() === 'running') {
        <p class="muted hint">
          {{
            tracker.screenAwake()
              ? 'The screen stays on, because GPS stops when it turns off. Use Lock screen before putting the phone in a pocket.'
              : 'This phone may turn its screen off, which stops GPS. Set a longer screen timeout before you run.'
          }}
        </p>
      }
    </section>

    @if (locked()) {
      <div class="lock" role="dialog" aria-modal="true" aria-label="Screen locked">
        <div class="hero">
          <span>{{ km(tracker.distanceM()) }}</span> km
        </div>
        <p>{{ time(tracker.elapsedMs()) }}</p>
        <p>{{ pace(average()) }} /km</p>
        <button
          type="button"
          class="big"
          [class.holding]="holding()"
          (pointerdown)="hold()"
          (pointerup)="letGo()"
          (pointerleave)="letGo()"
          (pointercancel)="letGo()"
          (keydown.enter)="unlock()"
          (contextmenu)="$event.preventDefault()"
        >
          Hold to unlock
        </button>
      </div>
    }
  `,
  styles: `
    /* Fills the space above the menu exactly, whatever the menu's height. */
    :host {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .record {
      max-width: 560px;
      margin: 0 auto;
      padding: 12px 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
      flex: 1;
      width: 100%;
    }
    .sr {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
    }
    app-route-map {
      flex: 1;
      min-height: 110px;
    }
    .gps {
      font-size: 15px;
      display: flex;
      gap: 8px;
      align-items: baseline;
    }
    .gps i {
      flex: none;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: var(--good);
    }
    .gps.warn i {
      background: none;
      border: 2px solid var(--bad);
    }
    .hero {
      font: 600 28px/1 var(--display);
    }
    .hero span {
      font-size: 92px;
      line-height: 0.85;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
    .actions .big {
      flex: 1 1 140px;
    }
    .actions .plain {
      flex-basis: 100%;
      border: 0;
      color: var(--muted);
    }
    .ask {
      flex-basis: 100%;
      font-weight: 600;
    }
    .hint {
      font-size: 15px;
    }
    .lock {
      position: fixed;
      inset: 0;
      z-index: 2000;
      background: #000;
      color: #cfcac4;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 16px;
      font: 600 34px/1.1 var(--display);
    }
    .lock button {
      margin-top: 48px;
      color: #cfcac4;
      border-color: #6d6761;
      width: 240px;
      background: linear-gradient(#5a2a1f, #5a2a1f) no-repeat left / 0 100%;
    }
    .lock button.holding {
      background-size: 100% 100%;
      transition: background-size 1s linear;
    }
  `,
})
export class RecordPage {
  protected readonly tracker = inject(Tracker);
  protected readonly store = inject(RunStore);
  private readonly router = inject(Router);

  protected readonly km = formatKm;
  protected readonly time = formatDuration;
  protected readonly pace = formatPace;

  protected readonly average = computed(() =>
    paceOf(this.tracker.distanceM(), this.tracker.elapsedMs()),
  );
  protected readonly confirmDiscard = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly locked = signal(false);
  protected readonly holding = signal(false);
  private holdTimer?: ReturnType<typeof setTimeout>;

  /** Null while there is no current position: the point is then an empty ring. */
  protected readonly gpsColor = computed(() => {
    const p = this.tracker.position();
    const live = this.tracker.gps() === 'good' || this.tracker.gps() === 'weak';
    return p && live ? accuracyColor(p.accuracy) : null;
  });

  protected readonly gps = computed(() => {
    const m = Math.round(this.tracker.position()?.accuracy ?? 0);
    switch (this.tracker.gps()) {
      case 'good':
        return { text: `GPS ready, accurate to ${m} m` };
      case 'weak':
        return { text: `GPS signal is weak (${m} m). Move into the open.` };
      case 'searching':
        return { text: 'Searching for GPS…' };
      case 'denied':
        return {
          text: 'Location is blocked. Allow it for this site in your browser settings, then tap Locate me.',
        };
      case 'unavailable':
        return {
          text: 'This device has no location service, so runs cannot be recorded.',
        };
      case 'insecure':
        return {
          text: 'Location only works over HTTPS. Open the app from its https:// address.',
        };
      case 'off':
        return {
          text:
            this.tracker.status() === 'idle'
              ? 'GPS is off. Tap Locate me to check your position first.'
              : 'GPS is off while the run is paused.',
        };
    }
  });

  constructor() {
    void this.tracker.locateIfAllowed();
    // Location blocked in mid-run pauses it: the controls must be reachable.
    effect(() => {
      if (this.tracker.status() !== 'running') this.locked.set(false);
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.holdTimer);
      this.tracker.release();
    });
  }

  protected async start(): Promise<void> {
    this.error.set('');
    // An interrupted run must never be overwritten by a new one.
    await this.tracker.ready;
    this.tracker.start();
  }

  protected async finish(): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      const id = await this.tracker.finish();
      await this.router.navigate(['/history', id]);
    } catch {
      this.error.set(
        'The run could not be saved. It is still here: free some storage and try again.',
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async discard(): Promise<void> {
    try {
      await this.tracker.discard();
      this.confirmDiscard.set(false);
    } catch {
      this.error.set('The run could not be deleted. Try again.');
    }
  }

  protected hold(): void {
    this.holding.set(true);
    this.holdTimer = setTimeout(() => this.unlock(), HOLD_MS);
  }

  protected letGo(): void {
    this.holding.set(false);
    clearTimeout(this.holdTimer);
  }

  protected unlock(): void {
    this.letGo();
    this.locked.set(false);
  }
}
