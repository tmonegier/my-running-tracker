import { Routes } from '@angular/router';
import { signedInGuard } from './core/auth';

export const routes: Routes = [
  {
    path: 'sign-in',
    title: 'Sign in',
    loadComponent: () => import('./pages/sign-in').then((m) => m.SignInPage),
  },
  {
    path: '',
    title: 'Run',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/record').then((m) => m.RecordPage),
  },
  {
    path: 'history',
    title: 'History',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/history').then((m) => m.HistoryPage),
  },
  {
    path: 'history/:id',
    title: 'Run details',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/run-detail').then((m) => m.RunDetailPage),
  },
  {
    path: 'progress',
    title: 'Progress',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/progress').then((m) => m.ProgressPage),
  },
  {
    path: 'account',
    title: 'Account',
    canActivate: [signedInGuard],
    loadComponent: () => import('./pages/account').then((m) => m.AccountPage),
  },
  { path: '**', redirectTo: '' },
];
