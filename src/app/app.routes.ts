import { Routes } from '@angular/router';
import { welcomeGuard } from './core/auth';

export const routes: Routes = [
  {
    path: 'sign-in',
    title: 'Sign in',
    loadComponent: () => import('./pages/sign-in').then((m) => m.SignInPage),
  },
  {
    path: '',
    title: 'Run',
    canActivate: [welcomeGuard],
    loadComponent: () => import('./pages/record').then((m) => m.RecordPage),
  },
  {
    path: 'history',
    title: 'History',
    canActivate: [welcomeGuard],
    loadComponent: () => import('./pages/history').then((m) => m.HistoryPage),
  },
  {
    path: 'history/:id',
    title: 'Run details',
    loadComponent: () => import('./pages/run-detail').then((m) => m.RunDetailPage),
  },
  {
    path: 'progress',
    title: 'Progress',
    canActivate: [welcomeGuard],
    loadComponent: () => import('./pages/progress').then((m) => m.ProgressPage),
  },
  { path: '**', redirectTo: '' },
];
