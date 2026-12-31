import { Injectable, inject, signal } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { read, write } from './storage';

export interface User {
  id: string;
  email: string;
}

/** The session has ended, so the user has to sign in again. */
export class SignedOutError extends Error {}

/** Neon Auth refused. The message can be shown to the user. */
export class AuthError extends Error {}

/** Neon Auth, served under the same site so that the browser keeps its session cookie. */
const URL = '/neondb/auth';
const TIMEOUT_MS = 30_000;
/** Tokens for the API are valid for 15 minutes. */
const TOKEN_MS = 10 * 60_000;

const USER = 'auth-user';
const WELCOMED = 'auth-welcomed';

/**
 * Who is signed in. The session itself is a cookie that scripts cannot read. The user is
 * remembered here as well, so that the app opens without a network.
 */
@Injectable({ providedIn: 'root' })
export class Auth {
  readonly user = signal(readUser());
  /** The session ended by itself. */
  readonly expired = signal(false);
  /** False until the user has signed in, or chosen not to. */
  private welcomed = read(WELCOMED) !== null;

  private token: { value: string; until: number } | null = null;

  get needsWelcome(): boolean {
    return !this.user() && !this.welcomed;
  }

  signIn(email: string, password: string): Promise<void> {
    return this.enter('/sign-in/email', { email, password });
  }

  signUp(email: string, password: string): Promise<void> {
    // Neon Auth wants a name, which this app does not use.
    return this.enter('/sign-up/email', { email, password, name: email.split('@')[0] });
  }

  /** Fails when offline: the session would otherwise stay open. */
  async signOut(): Promise<void> {
    const response = await call('POST', '/sign-out', {});
    // 4xx: the session has already ended.
    if (response.status >= 500) throw new Error(`Neon Auth answered ${response.status}`);
    this.setUser(null);
    this.expired.set(false);
    this.setWelcomed(false);
  }

  continueWithoutAccount(): void {
    this.setWelcomed(true);
  }

  /** A token for the API. Fails with SignedOutError if the session of this user has ended. */
  async apiToken(userId: string): Promise<string> {
    if (this.user()?.id !== userId) throw new SignedOutError();
    if (this.token && this.token.until > Date.now()) return this.token.value;
    const response = await call('GET', '/get-session');
    if (!response.ok) throw new Error(`Neon Auth answered ${response.status}`);
    const session: { user: User } | null = await response.json();
    // Signed out or changed while this was on its way.
    if (this.user()?.id !== userId) throw new SignedOutError();
    if (session?.user.id !== userId) {
      this.setUser(null);
      this.expired.set(true);
      throw new SignedOutError();
    }
    const value = response.headers.get('set-auth-jwt');
    if (!value) throw new Error('Neon Auth gave no token');
    this.token = { value, until: Date.now() + TOKEN_MS };
    return value;
  }

  /** Call when the API refuses the token, so that the next request gets a new one. */
  dropToken(): void {
    this.token = null;
  }

  private async enter(path: string, body: object): Promise<void> {
    let response: Response;
    try {
      response = await call('POST', path, body);
    } catch {
      throw new AuthError('The server cannot be reached. Check your connection and try again.');
    }
    const answer = await response.json().catch(() => null);
    if (!response.ok) throw new AuthError(messageFor(response.status, answer?.code));
    const { id, email } = answer.user;
    this.setUser({ id, email });
    this.expired.set(false);
    this.setWelcomed(true);
  }

  private setUser(user: User | null): void {
    this.token = null;
    this.user.set(user);
    write(USER, user && JSON.stringify(user));
  }

  private setWelcomed(welcomed: boolean): void {
    this.welcomed = welcomed;
    write(WELCOMED, welcomed ? 'yes' : null);
  }
}

/** Shows the sign-in screen the first time. Later it never stands between the user and a run. */
export const welcomeGuard: CanActivateFn = () =>
  inject(Auth).needsWelcome ? inject(Router).parseUrl('/sign-in') : true;

function call(method: string, path: string, body?: object): Promise<Response> {
  return fetch(URL + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

function messageFor(status: number, code: unknown): string {
  if (typeof code === 'string') {
    if (code === 'INVALID_EMAIL_OR_PASSWORD') return 'Wrong email or password.';
    if (code.startsWith('USER_ALREADY_EXISTS'))
      return 'There is already an account with this email. Sign in instead.';
    if (code === 'INVALID_EMAIL' || code === 'VALIDATION_ERROR')
      return 'This email address is not valid.';
    if (code === 'PASSWORD_TOO_SHORT') return 'This password is too short.';
    if (code === 'PASSWORD_TOO_LONG') return 'This password is too long.';
  }
  if (status === 429) return 'Too many attempts. Wait a minute and try again.';
  return `The server had a problem (${status}). Try again later.`;
}

function readUser(): User | null {
  try {
    return JSON.parse(read(USER) ?? 'null');
  } catch {
    return null;
  }
}
