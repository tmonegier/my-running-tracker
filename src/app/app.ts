import { Component, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { map } from 'rxjs';
import { Auth } from './core/auth';
import { formatDuration, formatKm } from './core/format';
import { Tracker } from './core/tracker';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <main><router-outlet /></main>
    @if (!signingIn() || tracker.status() !== 'idle') {
      <nav aria-label="Main">
        <a
          routerLink="/"
          routerLinkActive="on"
          [routerLinkActiveOptions]="{ exact: true }"
          ariaCurrentWhenActive="page"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" />
            <circle cx="12" cy="12" r="3.5" class="dot" />
          </svg>
          @if (tracker.status() === 'idle') {
            Run
          } @else {
            {{ km(tracker.distanceM()) }} km, {{ time(tracker.elapsedMs()) }}
          }
        </a>
        <a routerLink="/history" routerLinkActive="on" ariaCurrentWhenActive="page">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h10" /></svg>
          History
        </a>
        <a routerLink="/progress" routerLinkActive="on" ariaCurrentWhenActive="page">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20v-6M12 20V9M19 20V4" /></svg>
          Progress
        </a>
        <a routerLink="/account" routerLinkActive="on" ariaCurrentWhenActive="page">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4.5 20c.8-4 3.7-6 7.5-6s6.7 2 7.5 6" />
          </svg>
          Account
        </a>
      </nav>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 100dvh;
    }
    /* In the installed app on Android, dvh came out one address bar (56px) too tall after a
       refresh, so the page scrolled. That app has no such bar, and svh never counts it. */
    @media (display-mode: standalone) {
      :host {
        min-height: 100svh;
      }
    }
    main {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    nav {
      position: sticky;
      bottom: 0;
      z-index: 1000;
      display: flex;
      justify-content: center;
      background: var(--surface);
      border-top: 1px solid var(--line);
      padding-bottom: env(safe-area-inset-bottom);
    }
    a {
      flex: 1 1 auto;
      min-width: 64px;
      max-width: 187px;
      padding: 8px 4px 10px;
      white-space: nowrap;
      display: grid;
      justify-items: center;
      gap: 2px;
      font-size: 14px;
      text-decoration: none;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    a.on {
      color: var(--accent);
      font-weight: 600;
    }
    a:focus-visible {
      outline-offset: -4px;
    }
    svg {
      width: 24px;
      height: 24px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2.2;
      stroke-linecap: round;
    }
    .dot {
      fill: currentColor;
      stroke: none;
    }
  `,
})
export class App {
  protected readonly tracker = inject(Tracker);
  private readonly router = inject(Router);
  private readonly auth = inject(Auth);
  /** The sign-in screen has the whole page, unless a run is in progress. */
  protected readonly signingIn = toSignal(
    this.router.events.pipe(map(() => this.router.url === '/sign-in')),
  );
  protected readonly km = formatKm;
  protected readonly time = formatDuration;

  constructor() {
    // The session can end while a screen is open. A run in progress can still be finished.
    effect(() => {
      if (this.auth.expired() && this.tracker.status() === 'idle') {
        void this.tracker.ready.then(() => {
          if (this.tracker.status() === 'idle') return this.router.navigateByUrl('/sign-in');
          return;
        });
      }
    });
  }
}
