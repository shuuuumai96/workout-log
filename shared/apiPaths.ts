import { EXPORT_FILES, type ExportKind } from './exportFiles.js';

const API_PREFIX = '/api/v1';

export const API_PATHS = {
  health: 'health',
  openapi: 'openapi.json',
  bootstrap: 'bootstrap',
  home: 'home',
  recordDay: 'record-day',
  exerciseContext: 'exercise-context',
  workoutCalendar: 'workouts-calendar',
  history: 'history',
  analyticsSummary: 'analytics/summary',
  analyticsOverview: 'analytics/overview',
  analyticsExerciseDetail: 'analytics/exercise-detail',
  mutations: 'mutations',
  mutationsInspect: 'mutations/inspect',
  pushVapidPublicKey: 'push/vapid-public-key',
  pushTimer: 'push/timer',
  pushTimerCancel: 'push/timer/cancel',
  importBackup: 'import/backup',
} as const;

export const apiPath = (path: string) => `${API_PREFIX}/${path}`;

export const exportPath = (kind: ExportKind) =>
  `export/${EXPORT_FILES[kind].path}`;
