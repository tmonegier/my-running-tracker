import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Auth, AuthError } from '../core/auth';
import { RunSync } from '../core/run-sync';

@Component({
  selector: 'app-sign-in',
  template: `
    <div class="page">
      <header>
        <img src="icon.svg" alt="" width="56" height="56" />
        <h1>{{ creating() ? 'Create your account' : 'Sign in' }}</h1>
        <p class="muted">Your runs are saved in your account, and follow you to a new phone.</p>
      </header>
      @if (auth.expired()) {
        <p class="notice" role="status">Your session has ended. Sign in again to continue.</p>
      }

      <div class="segmented">
        <button type="button" [attr.aria-pressed]="!creating()" (click)="show(false)">
          Sign in
        </button>
        <button type="button" [attr.aria-pressed]="creating()" (click)="show(true)">
          Create account
        </button>
      </div>

      <form (submit)="submit($event, email.value, password.value)">
        <label for="email">Email</label>
        <input
          #email
          id="email"
          type="email"
          name="email"
          autocomplete="username"
          autocapitalize="none"
          required
        />
        <label for="password">Password</label>
        <div class="password">
          <input
            #password
            id="password"
            name="password"
            [type]="visible() ? 'text' : 'password'"
            [autocomplete]="creating() ? 'new-password' : 'current-password'"
            [attr.minlength]="creating() ? 8 : null"
            [attr.aria-describedby]="creating() ? 'rule' : null"
            maxlength="128"
            autocapitalize="none"
            required
          />
          <button
            type="button"
            aria-label="Show password"
            [attr.aria-pressed]="visible()"
            (click)="visible.set(!visible())"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
              <circle cx="12" cy="12" r="3" />
              @if (visible()) {
                <path d="M4 20 20 4" />
              }
            </svg>
          </button>
        </div>
        @if (creating()) {
          <p id="rule" class="muted">At least 8 characters.</p>
        }
        @if (error()) {
          <p class="notice" role="alert">{{ error() }}</p>
        }
        <button type="submit" class="big primary" [disabled]="busy()">{{ action() }}</button>
      </form>
    </div>
  `,
  styles: `
    header {
      display: grid;
      gap: 8px;
      justify-items: start;
    }
    form {
      display: grid;
      gap: 8px;
    }
    label {
      font-weight: 600;
    }
    input {
      width: 100%;
      min-height: 48px;
      padding: 10px 14px;
      font: inherit;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--axis);
      border-radius: 10px;
    }
    label:not(:first-child),
    .big {
      margin-top: 8px;
    }
    .password {
      position: relative;
    }
    .password input {
      padding-right: 56px;
    }
    .password button {
      position: absolute;
      right: 0;
      width: 52px;
      padding: 0;
      border: 0;
      color: var(--muted);
    }
    svg {
      width: 24px;
      height: 24px;
      fill: none;
      stroke: currentColor;
      stroke-width: 2;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  `,
})
export class SignInPage {
  protected readonly auth = inject(Auth);
  private readonly sync = inject(RunSync);
  private readonly router = inject(Router);

  protected readonly creating = signal(false);
  protected readonly visible = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly action = computed(() => {
    if (this.creating()) return this.busy() ? 'Creating…' : 'Create account';
    return this.busy() ? 'Signing in…' : 'Sign in';
  });

  protected show(creating: boolean): void {
    this.creating.set(creating);
    this.error.set('');
  }

  protected async submit(event: Event, email: string, password: string): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await (this.creating()
        ? this.auth.signUp(email.trim(), password)
        : this.auth.signIn(email.trim(), password));
      void this.sync.sync();
      await this.router.navigateByUrl('/', { replaceUrl: true });
    } catch (e) {
      this.error.set(e instanceof AuthError ? e.message : 'Something went wrong. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
