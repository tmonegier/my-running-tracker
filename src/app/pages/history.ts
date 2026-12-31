import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Auth } from '../core/auth';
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
import { RunSync } from '../core/run-sync';
import { Tracker } from '../core/tracker';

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

      <section class="backup">
        <h2>Account</h2>
        @if (auth.user(); as user) {
          <p>Signed in as {{ user.email }}</p>
          <p class="muted" role="status">{{ syncText() }}</p>
          <div>
            <button type="button" [disabled]="sync.state() === 'busy'" (click)="sync.sync()">
              Sync now
            </button>
            <button
              type="button"
              [disabled]="leaving() || tracker.status() !== 'idle'"
              (click)="signOut()"
            >
              Sign out
            </button>
          </div>
          @if (signOutFailed()) {
            <p class="notice" role="alert">
              You are still signed in, because the server cannot be reached. Try again later.
            </p>
          }
        } @else {
          <p class="muted">Your session has ended. Sign in again to save your runs online.</p>
          <a class="button" routerLink="/sign-in">Sign in</a>
        }
      </section>

      <section class="backup">
        <h2>Backup</h2>
        <p class="muted">
          Clearing the browser's data deletes the runs on this device. You can save them all to a
          file.
        </p>
        <div>
          <button type="button" [disabled]="!store.runs().length" (click)="save()">
            Save a copy
          </button>
          <button type="button" (click)="file.click()">Restore a copy</button>
          <input
            #file
            type="file"
            accept=".json,application/json"
            hidden
            (change)="restore(file)"
          />
        </div>
        <p role="status">{{ message() }}</p>
      </section>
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
    .empty,
    .backup {
      display: grid;
      gap: 12px;
      justify-items: start;
    }
    .backup {
      margin-top: 12px;
    }
    .backup div {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
    }
  `,
})
export class HistoryPage {
  protected readonly store = inject(RunStore);
  protected readonly sync = inject(RunSync);
  protected readonly auth = inject(Auth);
  /** Signing out waits until the run in progress is finished. */
  protected readonly tracker = inject(Tracker);
  private readonly router = inject(Router);
  protected readonly leaving = signal(false);
  protected readonly signOutFailed = signal(false);
  protected readonly message = signal('');
  protected readonly syncText = computed(() => {
    const n = this.sync.waiting();
    const waiting = n ? ` ${n} ${n === 1 ? 'run is' : 'runs are'} not sent yet.` : '';
    switch (this.sync.state()) {
      case 'busy':
        return 'Syncing…';
      case 'offline':
        return `The server cannot be reached.${waiting} The app will try again.`;
      case 'failed':
        return `The server had a problem.${waiting} Try again later.`;
      default:
        return waiting.trim() || 'Your runs are saved online.';
    }
  });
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

  /** The runs stay on this device. */
  protected async signOut(): Promise<void> {
    this.leaving.set(true);
    this.signOutFailed.set(false);
    try {
      await this.auth.signOut();
      await this.router.navigateByUrl('/sign-in');
    } catch {
      this.signOutFailed.set(true);
    } finally {
      this.leaving.set(false);
    }
  }

  protected async save(): Promise<void> {
    try {
      const url = URL.createObjectURL(
        new Blob([await this.store.exportJson()], { type: 'application/json' }),
      );
      const a = document.createElement('a');
      a.href = url;
      const now = new Date();
      a.download = `runs-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      this.message.set('Copy saved to your downloads.');
    } catch {
      this.message.set('The copy could not be made. Try again.');
    }
  }

  protected async restore(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const n = await this.store.importJson(await file.text());
      this.message.set(`${n} ${n === 1 ? 'run' : 'runs'} restored.`);
      void this.sync.sync();
    } catch (e) {
      this.message.set(e instanceof Error ? e.message : 'The copy could not be restored.');
    }
    input.value = '';
  }
}
