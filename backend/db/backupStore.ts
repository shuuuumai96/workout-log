import { getTableColumns, sql } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { TRACKING_TYPES } from '../../shared/exerciseRules.js';
import { groupBy } from '../../shared/recordIndex.js';
import type { AppState } from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import { normalizePatch } from '../../shared/storagePrecision.js';
import { validateState } from '../domain/validateState.js';
import { fromStoredSet, toStoredSet } from './codecs.js';
import { rebuildLinkMetrics } from './linkMetrics.js';
import {
  appliedMutations,
  cardioSets,
  exercises,
  settings,
  strengthSets,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
} from './schema.js';
import { bumpRevision, type DbExecutor, type OrmDatabase } from './shared.js';

/** バックアップ出力用にのみ全テーブルを読み出す。通常画面や更新処理からは使用しない。 */
export function readFullBackupState(db: DbExecutor): AppState {
  const strength = db.select().from(strengthSets).all().map(fromStoredSet);
  const cardio = db.select().from(cardioSets).all().map(fromStoredSet);

  return {
    exercises: db.select().from(exercises).all(),
    workouts: db.select().from(workoutSessions).all(),
    workout_exercises: db.select().from(workoutExercises).all(),
    sets: [...strength, ...cardio],
    workout_templates: db.select().from(workoutTemplates).all(),
    template_exercises: db.select().from(templateExercises).all(),
    settings: Object.fromEntries(
      db
        .select()
        .from(settings)
        .all()
        .map(({ key, value }) => [key, value]),
    ),
  };
}

function insertPrepared<T extends SQLiteTable>(
  tx: DbExecutor,
  table: T,
  rows: readonly T['$inferInsert'][],
) {
  if (rows.length === 0) {
    return;
  }

  const placeholders = Object.fromEntries(
    Object.keys(getTableColumns(table)).map((key) => [
      key,
      sql.placeholder(key),
    ]),
  ) as T['$inferInsert'];
  const stmt = tx.insert(table).values(placeholders).prepare();

  for (const row of rows) {
    stmt.run(row as Record<string, unknown>);
  }
}

export function replaceFullBackupState(
  orm: OrmDatabase,
  state: AppState,
  expectedRevision: number,
): number {
  const normalized = normalizePatch({
    before: emptyState(),
    after: state,
  }).after;

  validateState(normalized);

  const trackingByExId = new Map(
    normalized.exercises.map((row) => [row.id, row.tracking_type]),
  );
  const trackingByLinkId = new Map(
    normalized.workout_exercises.map((row) => [
      row.id,
      trackingByExId.get(row.exercise_id) ?? 'strength',
    ]),
  );
  const setsByKind = groupBy(
    normalized.sets,
    (set) => trackingByLinkId.get(set.workout_exercise_id) ?? 'strength',
  );

  const nextRevision = orm.transaction(
    (tx) => {
      tx.run(sql`PRAGMA defer_foreign_keys = ON`);
      const revision = bumpRevision(tx, expectedRevision);

      tx.delete(strengthSets).run();
      tx.delete(cardioSets).run();
      tx.delete(workoutExercises).run();
      tx.delete(templateExercises).run();
      tx.delete(workoutSessions).run();
      tx.delete(workoutTemplates).run();
      tx.delete(exercises).run();
      tx.delete(settings).run();
      tx.delete(appliedMutations).run();

      insertPrepared(tx, exercises, normalized.exercises);
      insertPrepared(tx, workoutSessions, normalized.workouts);
      insertPrepared(tx, workoutExercises, normalized.workout_exercises);

      for (const kind of TRACKING_TYPES) {
        const table = kind === 'strength' ? strengthSets : cardioSets;

        insertPrepared(
          tx,
          table,
          (setsByKind.get(kind) ?? []).map(toStoredSet),
        );
      }

      insertPrepared(tx, workoutTemplates, normalized.workout_templates);
      insertPrepared(tx, templateExercises, normalized.template_exercises);
      insertPrepared(
        tx,
        settings,
        Object.entries(normalized.settings).map(([key, value]) => ({
          key,
          value,
        })),
      );

      rebuildLinkMetrics(orm.$client);

      return revision;
    },
    { behavior: 'immediate' },
  );

  // 大量置換後にSQLiteクエリプランナの統計情報を更新する
  orm.$client.run('ANALYZE');

  return nextRevision;
}
