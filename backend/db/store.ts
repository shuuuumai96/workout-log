import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  AppState,
  MutationInspectPayload,
  MutationPayload,
  RecordCollection,
} from '../../shared/schemas.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  BackendStore,
  HistoryQueryOptions,
} from '../domain/repositories.js';
import { CURRENT_SCHEMA_VERSION, initializeDatabase } from './migrations.js';
import {
  deletePushTimer,
  deletePushTimers,
  listPushTimers,
  readMetaValue,
  upsertMetaValue,
  upsertPushTimer,
} from './pushTimers.js';
import {
  applyMutationBatch,
  deleteResourceById,
  readFullBackupState,
  readResourceById,
  readResourceCollection,
  replaceFullBackupState,
  type OrmDatabase,
} from './mutations.js';
import {
  inspectMutationScope,
  readAnalyticsExerciseDetail,
  readAnalyticsOverview,
  readAnalyticsSummary,
  readBootstrap,
  readExercisesPreviousContext,
  readHistoryPage,
  readHomeOverview,
  readPeriodSlice,
  readRecordDay,
  readRevision,
  readSetsByLinkIds,
  readWorkoutCalendar,
} from './queries.js';
import * as schema from './schema.js';

export type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  HistoryQueryOptions,
};

export class Store implements BackendStore {
  readonly schemaVersion = CURRENT_SCHEMA_VERSION;

  readonly db: Database;

  readonly orm: OrmDatabase;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true });
    }

    this.db = new Database(path);
    initializeDatabase(this.db);
    this.orm = drizzle({ client: this.db, schema });
  }

  revision() {
    return readRevision(this.orm);
  }

  bootstrap() {
    return readBootstrap(this.orm);
  }

  homeOverview(today: string, month: string) {
    return readHomeOverview(this.orm, today, month);
  }

  recordDay(date: string) {
    return readRecordDay(this.orm, this.db, date);
  }

  exerciseContext(date: string, exerciseId: string) {
    return (
      readExercisesPreviousContext(this.orm, date, [exerciseId])[0] ?? {
        exercise_id: exerciseId,
        previousDate: null,
        links: [],
        sets: [],
        previousMaximum: null,
      }
    );
  }

  workoutCalendar(month: string) {
    return readWorkoutCalendar(this.orm, month);
  }

  historyPage(options: HistoryQueryOptions) {
    return readHistoryPage(this.orm, this.db, options);
  }

  analyticsSummary(options: AnalyticsQueryOptions) {
    return readAnalyticsSummary(this.orm, options);
  }

  analyticsOverview(options: AnalyticsOverviewQueryOptions) {
    return readAnalyticsOverview(this.orm, options);
  }

  analyticsExerciseDetail(exerciseId: string) {
    return readAnalyticsExerciseDetail(this.orm, exerciseId);
  }

  periodSlice(start?: string, end?: string) {
    return readPeriodSlice(this.orm, start, end);
  }

  inspectScope(scope: MutationInspectPayload) {
    return inspectMutationScope(this.orm, scope);
  }

  applyMutations(batch: MutationPayload, conflictMessage: string) {
    return applyMutationBatch(this.db, this.orm, batch, conflictMessage);
  }

  readCollection<K extends RecordCollection>(key: K): AppState[K] {
    return readResourceCollection(this.orm, key);
  }

  readById<K extends RecordCollection>(key: K, id: string) {
    return readResourceById(this.orm, key, id);
  }

  readSetsByLink(workoutExerciseId: string) {
    return readSetsByLinkIds(this.orm, [workoutExerciseId]);
  }

  deleteResource(key: RecordCollection, id: string) {
    return deleteResourceById(this.db, this.orm, key, id);
  }

  readBackupState() {
    return readFullBackupState(this.orm);
  }

  replaceBackupState(state: AppState, expectedRevision: number) {
    return replaceFullBackupState(this.db, this.orm, state, expectedRevision);
  }

  readMeta(key: string) {
    return readMetaValue(this.orm, key);
  }

  upsertMeta(key: string, value: string) {
    upsertMetaValue(this.orm, key, value);
  }

  listPushTimers() {
    return listPushTimers(this.orm);
  }

  upsertPushTimer(endpoint: string, fireAtMs: number) {
    upsertPushTimer(this.orm, endpoint, fireAtMs);
  }

  deletePushTimer(endpoint: string) {
    deletePushTimer(this.orm, endpoint);
  }

  deletePushTimers(endpoints: string[]) {
    deletePushTimers(this.orm, endpoints);
  }

  close() {
    this.db.close(true);
  }
}
