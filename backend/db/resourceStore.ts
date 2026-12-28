import { eq, inArray } from 'drizzle-orm';
import type {
  AppState,
  RecordCollection,
  SetData,
} from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import { notFoundError, validationError } from '../errors.js';
import { fromStoredSet } from './codecs.js';
import { deleteLinkMetrics, syncLinkMetrics } from './linkMetrics.js';
import { applyPatchInTransaction } from './patchMutation.js';
import {
  cardioSets,
  exercises,
  strengthSets,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
} from './schema.js';
import { RevisionLedger } from './RevisionLedger.js';
import {
  queryInSqliteChunks,
  type DbExecutor,
  type OrmDatabase,
} from './sqliteBatches.js';

function singletonState<K extends RecordCollection>(
  key: K,
  item: AppState[K][number],
): AppState {
  return {
    ...emptyState(),
    [key]: [item],
  };
}

export function readResourceCollection<K extends RecordCollection>(
  db: DbExecutor,
  key: K,
): AppState[K] {
  const readers: { [C in RecordCollection]: () => AppState[C] } = {
    exercises: () => db.select().from(exercises).all(),
    workouts: () => db.select().from(workoutSessions).all(),
    workout_exercises: () => db.select().from(workoutExercises).all(),
    workout_templates: () => db.select().from(workoutTemplates).all(),
    template_exercises: () => db.select().from(templateExercises).all(),
    sets: () => [
      ...db.select().from(strengthSets).all().map(fromStoredSet),
      ...db.select().from(cardioSets).all().map(fromStoredSet),
    ],
  };

  return readers[key]();
}

export function readResourceById<K extends RecordCollection>(
  db: DbExecutor,
  key: K,
  id: string,
): AppState[K][number] | undefined {
  const readers: {
    [C in RecordCollection]: () => AppState[C][number] | undefined;
  } = {
    exercises: () =>
      db.select().from(exercises).where(eq(exercises.id, id)).get(),
    workouts: () =>
      db.select().from(workoutSessions).where(eq(workoutSessions.id, id)).get(),
    workout_exercises: () =>
      db
        .select()
        .from(workoutExercises)
        .where(eq(workoutExercises.id, id))
        .get(),
    workout_templates: () =>
      db
        .select()
        .from(workoutTemplates)
        .where(eq(workoutTemplates.id, id))
        .get(),
    template_exercises: () =>
      db
        .select()
        .from(templateExercises)
        .where(eq(templateExercises.id, id))
        .get(),
    sets: () => {
      const strength = db
        .select()
        .from(strengthSets)
        .where(eq(strengthSets.id, id))
        .get();

      if (strength) {
        return fromStoredSet(strength);
      }

      const cardio = db
        .select()
        .from(cardioSets)
        .where(eq(cardioSets.id, id))
        .get();

      return cardio ? fromStoredSet(cardio) : undefined;
    },
  };

  return readers[key]();
}

/** 単一トランザクション内でID重複検査・整合性検証・保存・再読込を完結させる。 */
export function createResourceRow<K extends RecordCollection>(
  orm: OrmDatabase,
  key: K,
  item: AppState[K][number],
  messages: { duplicateId: string; conflict: string },
): AppState[K][number] {
  return orm.transaction(
    (tx) => {
      if (readResourceById(tx, key, item.id)) {
        throw validationError(messages.duplicateId);
      }

      applyPatchInTransaction(
        orm,
        tx,
        {
          before: emptyState(),
          after: singletonState(key, item),
        },
        messages.conflict,
      );

      return readResourceById(tx, key, item.id) ?? item;
    },
    { behavior: 'immediate' },
  );
}

/** 単一トランザクション内で存在確認・更新・整合性検証・再読込を完結させる。 */
export function updateResourceRow<K extends RecordCollection>(
  orm: OrmDatabase,
  key: K,
  id: string,
  buildNext: (current: AppState[K][number]) => AppState[K][number],
  messages: { notFound: string; conflict: string },
): AppState[K][number] {
  return orm.transaction(
    (tx) => {
      const current = readResourceById(tx, key, id);

      if (!current) {
        throw notFoundError(messages.notFound);
      }

      const next = buildNext(current);

      applyPatchInTransaction(
        orm,
        tx,
        {
          before: singletonState(key, current),
          after: singletonState(key, next),
        },
        messages.conflict,
      );

      return readResourceById(tx, key, id) ?? next;
    },
    { behavior: 'immediate' },
  );
}

/** 過去履歴を保護するため種目は物理削除せずアーカイブし、親レコード削除時は子のみ連鎖削除する。 */
export function deleteResourceById(
  orm: OrmDatabase,
  key: RecordCollection,
  id: string,
) {
  return orm.transaction(
    (tx) => {
      const current = readResourceById(tx, key, id);

      if (!current) {
        throw notFoundError('記録がありません');
      }

      if (key === 'exercises') {
        tx.update(exercises)
          .set({ is_archived: true, updated_at: new Date().toISOString() })
          .where(eq(exercises.id, id))
          .run();
      } else if (key === 'workouts') {
        const links = tx
          .select({ id: workoutExercises.id })
          .from(workoutExercises)
          .where(eq(workoutExercises.session_id, id))
          .all();
        const linkIds = links.map((row) => row.id);

        queryInSqliteChunks(linkIds, (ids) => {
          tx.delete(strengthSets)
            .where(inArray(strengthSets.workout_exercise_id, ids))
            .run();
          tx.delete(cardioSets)
            .where(inArray(cardioSets.workout_exercise_id, ids))
            .run();

          return [];
        });
        deleteLinkMetrics(tx, linkIds);
        tx.delete(workoutExercises)
          .where(eq(workoutExercises.session_id, id))
          .run();
        tx.delete(workoutSessions).where(eq(workoutSessions.id, id)).run();
      } else if (key === 'workout_exercises') {
        tx.delete(strengthSets)
          .where(eq(strengthSets.workout_exercise_id, id))
          .run();
        tx.delete(cardioSets)
          .where(eq(cardioSets.workout_exercise_id, id))
          .run();
        deleteLinkMetrics(tx, [id]);
        tx.delete(workoutExercises).where(eq(workoutExercises.id, id)).run();
      } else if (key === 'workout_templates') {
        tx.delete(templateExercises)
          .where(eq(templateExercises.template_id, id))
          .run();
        tx.delete(workoutTemplates).where(eq(workoutTemplates.id, id)).run();
      } else if (key === 'template_exercises') {
        tx.delete(templateExercises).where(eq(templateExercises.id, id)).run();
      } else {
        tx.delete(strengthSets).where(eq(strengthSets.id, id)).run();
        tx.delete(cardioSets).where(eq(cardioSets.id, id)).run();
        syncLinkMetrics(orm.$client, [
          (current as SetData).workout_exercise_id,
        ]);
      }

      new RevisionLedger(tx).advance();

      return { ok: true };
    },
    { behavior: 'immediate' },
  );
}
