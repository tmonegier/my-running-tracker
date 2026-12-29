import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    title: 'Run',
    loadComponent: () => import('./pages/record').then((m) => m.RecordPage),
  },
  {
    path: 'history',
    title: 'History',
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
    loadComponent: () => import('./pages/progress').then((m) => m.ProgressPage),
  },
  { path: '**', redirectTo: '' },
];
