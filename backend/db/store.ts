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
import type { ValidatedAppState } from '../domain/collections/ValidatedAppState.js';
import type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  BackendStore,
  HistoryQueryOptions,
} from '../domain/repositories.js';
import type { DateRange } from '../domain/values/DateRange.js';
import type { LocalDate } from '../domain/values/LocalDate.js';
import type { Revision } from '../domain/values/Revision.js';
import type { YearMonth } from '../domain/values/YearMonth.js';
import {
  readAnalyticsOverviewSource,
  readAnalyticsSummary,
  readExerciseAnalyticsSource,
} from './analyticsQueries.js';
import {
  readFullBackupState,
  readPeriodSlice,
  replaceFullBackupState,
} from './backupStore.js';
import { readHistoryPage } from './historyQueries.js';
import { CURRENT_SCHEMA_VERSION, initializeDatabase } from './migrations.js';
import { applyMutationBatch, inspectMutationScope } from './patchMutation.js';
import {
  deletePushTimer,
  deletePushTimers,
  listPushTimers,
  readMetaValue,
  upsertMetaValue,
  upsertPushTimer,
} from './pushTimers.js';
import {
  createResourceRow,
  deleteResourceById,
  readResourceById,
  readResourceCollection,
  updateResourceRow,
} from './resourceStore.js';
import { RevisionLedger } from './RevisionLedger.js';
import * as schema from './schema.js';
import { SetTableGateway } from './SetTableGateway.js';
import type { OrmDatabase } from './sqliteBatches.js';
import {
  readBootstrap,
  readExercisesPreviousContext,
  readHomeOverview,
  readRecordDay,
  readWorkoutCalendar,
} from './viewQueries.js';

export type {
  AnalyticsOverviewQueryOptions,
  AnalyticsQueryOptions,
  HistoryQueryOptions,
};

/**
 * SQLite（唯一の正本）への全読み書きを担うリポジトリ実装。
 * コンストラクタで PRAGMA 設定・DDL 初期化・`link_metrics` 整合チェックまで完了させる。
 */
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
    return new RevisionLedger(this.orm).read();
  }

  bootstrap() {
    return readBootstrap(this.orm);
  }

  homeOverview(today: LocalDate, month: YearMonth) {
    return readHomeOverview(this.orm, today, month);
  }

  recordDay(date: LocalDate) {
    return readRecordDay(this.orm, date);
  }

  exerciseContext(date: LocalDate, exerciseId: string) {
    return (
      readExercisesPreviousContext(this.orm, date, [exerciseId])[0] ?? null
    );
  }

  workoutCalendar(month: YearMonth) {
    return readWorkoutCalendar(this.orm, month);
  }

  historyPage(options: HistoryQueryOptions) {
    return readHistoryPage(this.orm, options);
  }

  analyticsSummary(options: AnalyticsQueryOptions) {
    return readAnalyticsSummary(this.orm, options);
  }

  analyticsOverviewSource(options: AnalyticsOverviewQueryOptions) {
    return readAnalyticsOverviewSource(this.orm, options);
  }

  exerciseAnalyticsSource(exerciseId: string) {
    return readExerciseAnalyticsSource(this.orm, exerciseId);
  }

  periodSlice(range: DateRange) {
    return readPeriodSlice(this.orm, range);
  }

  inspectScope(scope: MutationInspectPayload) {
    return inspectMutationScope(this.orm, scope);
  }

  applyMutations(batch: MutationPayload, conflictMessage: string) {
    return applyMutationBatch(this.orm, batch, conflictMessage);
  }

  readCollection<K extends RecordCollection>(key: K): AppState[K] {
    return readResourceCollection(this.orm, key);
  }

  readById<K extends RecordCollection>(key: K, id: string) {
    return readResourceById(this.orm, key, id);
  }

  readSetsByLink(workoutExerciseId: string) {
    return new SetTableGateway(this.orm).findByLinkIds([workoutExerciseId]);
  }

  createResource<K extends RecordCollection>(
    key: K,
    item: AppState[K][number],
    messages: { duplicateId: string; conflict: string },
  ) {
    return createResourceRow(this.orm, key, item, messages);
  }

  updateResource<K extends RecordCollection>(
    key: K,
    id: string,
    buildNext: (current: AppState[K][number]) => AppState[K][number],
    messages: { notFound: string; conflict: string },
  ) {
    return updateResourceRow(this.orm, key, id, buildNext, messages);
  }

  deleteResource(key: RecordCollection, id: string) {
    return deleteResourceById(this.orm, key, id);
  }

  readBackupState() {
    return readFullBackupState(this.orm);
  }

  replaceBackupState(
    state: ValidatedAppState,
    expectedRevision: Revision,
    conflictMessage?: string,
  ) {
    return replaceFullBackupState(
      this.orm,
      state,
      expectedRevision,
      conflictMessage,
    );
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
