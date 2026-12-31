import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot, UrlTree } from '@angular/router';
import { signedInGuard } from './auth';
import { Tracker } from './tracker';

describe('signedInGuard', () => {
  const visit = (status: string) => {
    TestBed.resetTestingModule();
    const tracker = { ready: Promise.resolve(), status: () => status };
    TestBed.configureTestingModule({ providers: [{ provide: Tracker, useValue: tracker }] });
    return TestBed.runInInjectionContext(() =>
      signedInGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
  };

  beforeEach(() => localStorage.clear());

  it('asks for an account', async () => {
    expect(((await visit('idle')) as UrlTree).toString()).toBe('/sign-in');
  });

  it('lets a signed-in user in, also without a network', async () => {
    localStorage.setItem('auth-user', '{"id":"me","email":"me@example.com"}');
    expect(await visit('idle')).toBe(true);
  });

  it('never keeps the user from a run in progress', async () => {
    expect(await visit('running')).toBe(true);
    expect(await visit('paused')).toBe(true);
  });
});
