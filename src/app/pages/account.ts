import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Auth } from '../core/auth';
import { RunSync } from '../core/run-sync';
import { Tracker } from '../core/tracker';

@Component({
  selector: 'app-account',
  imports: [RouterLink],
  template: `
    <div class="page">
      <h1>Account</h1>
      @if (auth.user(); as user) {
        <dl class="card">
          <div>
            <dt>Email</dt>
            <dd>{{ user.email }}</dd>
          </div>
          <div>
            <dt>Your runs</dt>
            <dd role="status">{{ syncText() }}</dd>
          </div>
        </dl>
        @if (sync.state() === 'offline' || sync.state() === 'failed') {
          <button type="button" (click)="sync.sync()">Sync now</button>
        }
        @if (failed()) {
          <p class="notice" role="alert">
            You are still logged in, because the server cannot be reached. Try again later.
          </p>
        }
        @if (tracker.status() !== 'idle') {
          <p class="muted">Finish your run before you log out.</p>
        }
        <button
          type="button"
          [disabled]="leaving() || tracker.status() !== 'idle'"
          (click)="logOut()"
        >
          Log out
        </button>
      } @else {
        <p class="muted">Your session has ended. Sign in again to save your runs online.</p>
        <a class="button" routerLink="/sign-in">Sign in</a>
      }
    </div>
  `,
  styles: `
    dl {
      display: grid;
      gap: 16px;
    }
    dt {
      font-size: 14px;
      color: var(--muted);
    }
    dd {
      overflow-wrap: anywhere;
    }
  `,
})
export class AccountPage {
  protected readonly auth = inject(Auth);
  protected readonly sync = inject(RunSync);
  /** Logging out waits until the run in progress is finished. */
  protected readonly tracker = inject(Tracker);
  private readonly router = inject(Router);

  protected readonly leaving = signal(false);
  protected readonly failed = signal(false);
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
        return waiting.trim() || 'Saved online';
    }
  });

  /** The runs stay on this device. */
  protected async logOut(): Promise<void> {
    this.leaving.set(true);
    this.failed.set(false);
    try {
      await this.auth.signOut();
      await this.router.navigateByUrl('/sign-in');
    } catch {
      this.failed.set(true);
    } finally {
      this.leaving.set(false);
    }
  }
}
