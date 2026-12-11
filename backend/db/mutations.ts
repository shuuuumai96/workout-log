import type { Database } from 'bun:sqlite';
import { eq, getTableColumns, inArray, lt, sql } from 'drizzle-orm';
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import {
  TRACKING_TYPES,
  type TrackingType,
} from '../../shared/exerciseRules.js';
import {
  applyJournalChanges,
  sameRecord,
  type JournalPatch,
} from '../../shared/journalChanges.js';
import { isSetRecorded } from '../../shared/recordContent.js';
import { groupBy } from '../../shared/recordIndex.js';
import type {
  AppState,
  ExerciseRecord,
  MutationInspectPayload,
  MutationPayload,
  RecordCollection,
  SetData,
} from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import { normalizePatch } from '../../shared/storagePrecision.js';
import { conflictError, DomainError, notFoundError } from '../errors.js';
import {
  hasUniqueDates,
  isValidLocalDate,
  validateRecordIds,
  validateSetExercise,
  validateState,
} from '../domain/validateState.js';
import { fromStoredSet, toStoredSet } from './codecs.js';
import {
  deleteLinkMetrics,
  syncLinkMetrics,
  syncSessionDatesInMetrics,
} from './linkMetrics.js';
import { rebuildLinkMetrics } from './migrations.js';
import {
  chunked,
  inspectMutationScope,
  readRevision,
  readSetsByIds,
  readStoredSetsByLinkIds,
  type DbExecutor,
} from './queries.js';
import * as schema from './schema.js';
import {
  appliedMutations,
  cardioSets,
  exercises,
  meta,
  settings,
  strengthSets,
  templateExercises,
  workoutExercises,
  workoutSessions,
  workoutTemplates,
} from './schema.js';

export type OrmDatabase = BunSQLiteDatabase<typeof schema>;

const APPLIED_MUTATION_RETENTION_MS = 7 * 24 * 3600 * 1000;
const STALE_REVISION_MESSAGE =
  '別の端末で更新されています。入力を退避して再読込してください。';

function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

function collectPatchScope({
  before,
  after,
}: JournalPatch): MutationInspectPayload {
  return {
    exercises: uniqueStrings(
      [...before.exercises, ...after.exercises].map((row) => row.id),
    ),
    workouts: uniqueStrings(
      [...before.workouts, ...after.workouts].map((row) => row.id),
    ),
    workout_exercises: uniqueStrings(
      [...before.workout_exercises, ...after.workout_exercises].map(
        (row) => row.id,
      ),
    ),
    sets: uniqueStrings([...before.sets, ...after.sets].map((row) => row.id)),
    workout_templates: uniqueStrings(
      [...before.workout_templates, ...after.workout_templates].map(
        (row) => row.id,
      ),
    ),
    template_exercises: uniqueStrings(
      [...before.template_exercises, ...after.template_exercises].map(
        (row) => row.id,
      ),
    ),
    settings: uniqueStrings([
      ...Object.keys(before.settings),
      ...Object.keys(after.settings),
    ]),
    dates: uniqueStrings(
      [...before.workouts, ...after.workouts].map((row) => row.local_date),
    ),
  };
}

function bumpRevision(tx: DbExecutor, expected?: number): number {
  const current = readRevision(tx);

  if (expected !== undefined && expected !== current) {
    throw conflictError(STALE_REVISION_MESSAGE);
  }

  const next = current + 1;

  tx.insert(meta)
    .values({ key: 'revision', value: String(next) })
    .onConflictDoUpdate({
      target: meta.key,
      set: { value: String(next) },
    })
    .run();

  return next;
}

function readTouchedRows(
  tx: DbExecutor,
  scope: MutationInspectPayload,
): {
  state: AppState;
  strengthIds: Set<string>;
  cardioIds: Set<string>;
} {
  const storedSets = readSetsByIds(tx, scope.sets);

  return {
    state: {
      exercises: chunked(scope.exercises, (ids) =>
        tx.select().from(exercises).where(inArray(exercises.id, ids)).all(),
      ),
      workouts: chunked(scope.workouts, (ids) =>
        tx
          .select()
          .from(workoutSessions)
          .where(inArray(workoutSessions.id, ids))
          .all(),
      ),
      workout_exercises: chunked(scope.workout_exercises, (ids) =>
        tx
          .select()
          .from(workoutExercises)
          .where(inArray(workoutExercises.id, ids))
          .all(),
      ),
      sets: storedSets.all,
      workout_templates: chunked(scope.workout_templates, (ids) =>
        tx
          .select()
          .from(workoutTemplates)
          .where(inArray(workoutTemplates.id, ids))
          .all(),
      ),
      template_exercises: chunked(scope.template_exercises, (ids) =>
        tx
          .select()
          .from(templateExercises)
          .where(inArray(templateExercises.id, ids))
          .all(),
      ),
      settings: Object.fromEntries(
        chunked(scope.settings, (keys) =>
          tx.select().from(settings).where(inArray(settings.key, keys)).all(),
        ).map(({ key, value }) => [key, value]),
      ),
    },
    strengthIds: new Set(storedSets.strength.map((row) => row.id)),
    cardioIds: new Set(storedSets.cardio.map((row) => row.id)),
  };
}

function requireExistingIds(
  existingInDb: Set<string>,
  presentInAfter: Set<string>,
  deletedIds: Set<string>,
  requiredIds: Iterable<string>,
  errorMessage: string,
) {
  for (const id of requiredIds) {
    const alive =
      presentInAfter.has(id) || (existingInDb.has(id) && !deletedIds.has(id));

    if (!alive) {
      throw new DomainError(errorMessage);
    }
  }
}

function upsertSetRows(
  tx: DbExecutor,
  kind: TrackingType,
  rows: readonly SetData[],
) {
  if (rows.length === 0) {
    return;
  }

  const table = kind === 'strength' ? strengthSets : cardioSets;

  chunked(rows, (batch) => {
    tx.insert(table)
      .values(batch.map(toStoredSet))
      .onConflictDoUpdate({
        target: table.id,
        set: {
          workout_exercise_id: sql`excluded.workout_exercise_id`,
          set_index: sql`excluded.set_index`,
          weight_g: sql`excluded.weight_g`,
          reps: sql`excluded.reps`,
          assistance_g: sql`excluded.assistance_g`,
          rir: sql`excluded.rir`,
          set_type: sql`excluded.set_type`,
          is_completed: sql`excluded.is_completed`,
          duration_seconds: sql`excluded.duration_seconds`,
          distance_m: sql`excluded.distance_m`,
          incline_value: sql`excluded.incline_value`,
          incline_unit: sql`excluded.incline_unit`,
          notes: sql`excluded.notes`,
          created_at: sql`excluded.created_at`,
          updated_at: sql`excluded.updated_at`,
        },
      })
      .run();

    return [];
  });
}

/**
 * 変更対象レコードのみを主キーで照合・検証・更新するO(変更行数)トランザクション。
 * mutation_idにより通信断後の再送を冪等に処理し、競合時は対象スコープの最新値を同梱する。
 */
export function applyMutationBatch(
  db: Database,
  orm: OrmDatabase,
  input: MutationPayload,
  conflictMessage: string,
): number {
  const patch = normalizePatch({ before: input.before, after: input.after });

  validateRecordIds(patch.before);
  validateRecordIds(patch.after);

  return orm.transaction(
    (tx) => {
      tx.run(sql`PRAGMA defer_foreign_keys = ON`);

      const existingMutation = tx
        .select({ revision: appliedMutations.revision })
        .from(appliedMutations)
        .where(eq(appliedMutations.id, input.mutation_id))
        .get();

      if (existingMutation) {
        return existingMutation.revision;
      }

      const scope = collectPatchScope(patch);
      const {
        state: beforeSlice,
        strengthIds,
        cardioIds,
      } = readTouchedRows(tx, scope);

      const nextSlice: AppState = {
        exercises: [...beforeSlice.exercises],
        workouts: [...beforeSlice.workouts],
        workout_exercises: [...beforeSlice.workout_exercises],
        sets: [...beforeSlice.sets],
        workout_templates: [...beforeSlice.workout_templates],
        template_exercises: [...beforeSlice.template_exercises],
        settings: { ...beforeSlice.settings },
      };

      const applied =
        applyJournalChanges(nextSlice, patch) && hasUniqueDates(nextSlice);

      if (!applied) {
        throw conflictError(conflictMessage, inspectMutationScope(tx, scope));
      }

      if (
        !nextSlice.workouts.every((row) => isValidLocalDate(row.local_date))
      ) {
        throw new DomainError('日付が不正です');
      }

      const touchedWorkoutIds = new Set(scope.workouts);
      const nextDates = nextSlice.workouts.map((row) => row.local_date);
      const dateCollisions = chunked(nextDates, (dates) =>
        tx
          .select({ id: workoutSessions.id })
          .from(workoutSessions)
          .where(inArray(workoutSessions.local_date, dates))
          .all(),
      );

      if (dateCollisions.some((row) => !touchedWorkoutIds.has(row.id))) {
        throw conflictError(conflictMessage, inspectMutationScope(tx, scope));
      }

      const nextExerciseIds = new Set(nextSlice.exercises.map((r) => r.id));
      const nextWorkoutIds = new Set(nextSlice.workouts.map((r) => r.id));
      const nextLinkIds = new Set(nextSlice.workout_exercises.map((r) => r.id));
      const nextTemplateIds = new Set(
        nextSlice.workout_templates.map((r) => r.id),
      );
      const nextTemplateExIds = new Set(
        nextSlice.template_exercises.map((r) => r.id),
      );

      const deletedExerciseIds = new Set(
        beforeSlice.exercises
          .filter((r) => !nextExerciseIds.has(r.id))
          .map((r) => r.id),
      );
      const deletedWorkoutIds = new Set(
        beforeSlice.workouts
          .filter((r) => !nextWorkoutIds.has(r.id))
          .map((r) => r.id),
      );
      const deletedLinkIds = new Set(
        beforeSlice.workout_exercises
          .filter((r) => !nextLinkIds.has(r.id))
          .map((r) => r.id),
      );
      const deletedTemplateIds = new Set(
        beforeSlice.workout_templates
          .filter((r) => !nextTemplateIds.has(r.id))
          .map((r) => r.id),
      );
      const deletedTemplateExIds = new Set(
        beforeSlice.template_exercises
          .filter((r) => !nextTemplateExIds.has(r.id))
          .map((r) => r.id),
      );

      // 種目の器具・記録種別変更時は、その種目に属する既存セットのみを取得して完了状態とテーブルを再計算する
      const oldExercisesById = new Map(
        beforeSlice.exercises.map((row) => [row.id, row]),
      );
      const traitChangedExerciseIds = nextSlice.exercises
        .filter((nextEx) => {
          const prevEx = oldExercisesById.get(nextEx.id);

          return (
            prevEx !== undefined &&
            (prevEx.equipment !== nextEx.equipment ||
              prevEx.tracking_type !== nextEx.tracking_type ||
              prevEx.uses_assistance !== nextEx.uses_assistance)
          );
        })
        .map((row) => row.id);

      const extraSetsMap = new Map<string, SetData>();
      const traitAffectedLinkIds: string[] = [];

      if (traitChangedExerciseIds.length > 0) {
        const affectedLinks = chunked(traitChangedExerciseIds, (ids) =>
          tx
            .select()
            .from(workoutExercises)
            .where(inArray(workoutExercises.exercise_id, ids))
            .all(),
        ).filter((link) => !deletedLinkIds.has(link.id));

        const affectedLinkIds = affectedLinks.map((link) => link.id);

        traitAffectedLinkIds.push(...affectedLinkIds);
        const affectedSets = readStoredSetsByLinkIds(tx, affectedLinkIds);

        affectedSets.strength.forEach((row) => strengthIds.add(row.id));
        affectedSets.cardio.forEach((row) => cardioIds.add(row.id));

        const nextExById = new Map(
          nextSlice.exercises.map((row) => [row.id, row]),
        );
        const exByLinkId = new Map(
          affectedLinks.map((link) => [
            link.id,
            nextExById.get(link.exercise_id)!,
          ]),
        );
        const explicitSetIds = new Set(nextSlice.sets.map((s) => s.id));
        const scopedSetIds = new Set(scope.sets);

        for (const set of affectedSets.all) {
          if (explicitSetIds.has(set.id) || scopedSetIds.has(set.id)) {
            continue;
          }

          const ex = exByLinkId.get(set.workout_exercise_id);

          if (ex) {
            extraSetsMap.set(set.id, {
              ...set,
              is_completed: isSetRecorded(set, ex),
            });
          }
        }
      }

      const allFinalSets = [...nextSlice.sets, ...extraSetsMap.values()];

      const requiredSessionIds = uniqueStrings(
        nextSlice.workout_exercises.map((r) => r.session_id),
      );
      const requiredTemplateIds = uniqueStrings(
        nextSlice.template_exercises.map((r) => r.template_id),
      );
      const requiredLinkIds = uniqueStrings(
        allFinalSets.map((r) => r.workout_exercise_id),
      );

      const dbSessions = new Set(
        chunked(requiredSessionIds, (ids) =>
          tx
            .select({ id: workoutSessions.id })
            .from(workoutSessions)
            .where(inArray(workoutSessions.id, ids))
            .all(),
        ).map((r) => r.id),
      );
      const dbTemplates = new Set(
        chunked(requiredTemplateIds, (ids) =>
          tx
            .select({ id: workoutTemplates.id })
            .from(workoutTemplates)
            .where(inArray(workoutTemplates.id, ids))
            .all(),
        ).map((r) => r.id),
      );

      const dbLinks = chunked(requiredLinkIds, (ids) =>
        tx
          .select()
          .from(workoutExercises)
          .where(inArray(workoutExercises.id, ids))
          .all(),
      );
      const mergedLinks = new Map<
        string,
        AppState['workout_exercises'][number]
      >();

      for (const link of dbLinks) {
        if (!deletedLinkIds.has(link.id)) {
          mergedLinks.set(link.id, link);
        }
      }

      for (const link of nextSlice.workout_exercises) {
        mergedLinks.set(link.id, link);
      }

      const requiredExerciseIds = uniqueStrings([
        ...nextSlice.workout_exercises.map((r) => r.exercise_id),
        ...nextSlice.template_exercises.map((r) => r.exercise_id),
        ...[...mergedLinks.values()].map((r) => r.exercise_id),
      ]);
      const dbExerciseRows = chunked(requiredExerciseIds, (ids) =>
        tx.select().from(exercises).where(inArray(exercises.id, ids)).all(),
      );
      const mergedExercises = new Map<string, ExerciseRecord>();

      for (const ex of dbExerciseRows) {
        if (!deletedExerciseIds.has(ex.id)) {
          mergedExercises.set(ex.id, ex);
        }
      }

      for (const ex of nextSlice.exercises) {
        mergedExercises.set(ex.id, ex);
      }

      const existingExerciseIds = new Set(dbExerciseRows.map((r) => r.id));

      requireExistingIds(
        dbSessions,
        nextWorkoutIds,
        deletedWorkoutIds,
        requiredSessionIds,
        '種目またはセッションの参照が不正です',
      );
      requireExistingIds(
        existingExerciseIds,
        nextExerciseIds,
        deletedExerciseIds,
        nextSlice.workout_exercises.map((r) => r.exercise_id),
        '種目またはセッションの参照が不正です',
      );
      requireExistingIds(
        dbTemplates,
        nextTemplateIds,
        deletedTemplateIds,
        requiredTemplateIds,
        'テンプレートの参照が不正です',
      );
      requireExistingIds(
        existingExerciseIds,
        nextExerciseIds,
        deletedExerciseIds,
        nextSlice.template_exercises.map((r) => r.exercise_id),
        'テンプレートの参照が不正です',
      );

      const setsByTracking = groupBy(allFinalSets, (set) => {
        const link = mergedLinks.get(set.workout_exercise_id);
        const exercise = link && mergedExercises.get(link.exercise_id);

        validateSetExercise(set, exercise);

        return exercise.tracking_type;
      });

      const nextStrength = setsByTracking.get('strength') ?? [];
      const nextCardio = setsByTracking.get('cardio') ?? [];
      const nextStrengthIdSet = new Set(nextStrength.map((s) => s.id));
      const nextCardioIdSet = new Set(nextCardio.map((s) => s.id));

      const removeFromStrength = [...strengthIds].filter(
        (id) => !nextStrengthIdSet.has(id),
      );
      const removeFromCardio = [...cardioIds].filter(
        (id) => !nextCardioIdSet.has(id),
      );

      // 外部キー制約違反を避けるため子テーブルから順に削除する
      chunked(removeFromStrength, (ids) => {
        tx.delete(strengthSets).where(inArray(strengthSets.id, ids)).run();

        return [];
      });
      chunked(removeFromCardio, (ids) => {
        tx.delete(cardioSets).where(inArray(cardioSets.id, ids)).run();

        return [];
      });
      chunked([...deletedLinkIds], (ids) => {
        tx.delete(workoutExercises)
          .where(inArray(workoutExercises.id, ids))
          .run();

        return [];
      });
      chunked([...deletedTemplateExIds], (ids) => {
        tx.delete(templateExercises)
          .where(inArray(templateExercises.id, ids))
          .run();

        return [];
      });
      chunked([...deletedWorkoutIds], (ids) => {
        tx.delete(workoutSessions)
          .where(inArray(workoutSessions.id, ids))
          .run();

        return [];
      });
      chunked([...deletedTemplateIds], (ids) => {
        tx.delete(workoutTemplates)
          .where(inArray(workoutTemplates.id, ids))
          .run();

        return [];
      });
      chunked([...deletedExerciseIds], (ids) => {
        tx.delete(exercises).where(inArray(exercises.id, ids)).run();

        return [];
      });

      // 日付入れ替え時の一意制約衝突を避けるため、変更された既存セッションを一旦消してから再挿入する
      const oldWorkoutsById = new Map(
        beforeSlice.workouts.map((row) => [row.id, row]),
      );
      const changedWorkouts = nextSlice.workouts.filter(
        (row) => !sameRecord(oldWorkoutsById.get(row.id), row),
      );
      const existingChangedWorkoutIds = changedWorkouts
        .filter((row) => oldWorkoutsById.has(row.id))
        .map((row) => row.id);

      chunked(existingChangedWorkoutIds, (ids) => {
        tx.delete(workoutSessions)
          .where(inArray(workoutSessions.id, ids))
          .run();

        return [];
      });

      // 外部キー制約を満たすため親テーブルから順にUpsertする
      for (const row of nextSlice.exercises) {
        if (!sameRecord(oldExercisesById.get(row.id), row)) {
          tx.insert(exercises)
            .values(row)
            .onConflictDoUpdate({ target: exercises.id, set: row })
            .run();
        }
      }

      for (const row of changedWorkouts) {
        tx.insert(workoutSessions)
          .values(row)
          .onConflictDoUpdate({ target: workoutSessions.id, set: row })
          .run();
      }

      const oldLinksById = new Map(
        beforeSlice.workout_exercises.map((row) => [row.id, row]),
      );

      for (const row of nextSlice.workout_exercises) {
        if (!sameRecord(oldLinksById.get(row.id), row)) {
          tx.insert(workoutExercises)
            .values(row)
            .onConflictDoUpdate({ target: workoutExercises.id, set: row })
            .run();
        }
      }

      const oldTemplatesById = new Map(
        beforeSlice.workout_templates.map((row) => [row.id, row]),
      );

      for (const row of nextSlice.workout_templates) {
        if (!sameRecord(oldTemplatesById.get(row.id), row)) {
          tx.insert(workoutTemplates)
            .values(row)
            .onConflictDoUpdate({ target: workoutTemplates.id, set: row })
            .run();
        }
      }

      const oldTemplateExById = new Map(
        beforeSlice.template_exercises.map((row) => [row.id, row]),
      );

      for (const row of nextSlice.template_exercises) {
        if (!sameRecord(oldTemplateExById.get(row.id), row)) {
          tx.insert(templateExercises)
            .values(row)
            .onConflictDoUpdate({ target: templateExercises.id, set: row })
            .run();
        }
      }

      const oldSetsById = new Map(beforeSlice.sets.map((row) => [row.id, row]));

      upsertSetRows(
        tx,
        'strength',
        nextStrength.filter(
          (row) =>
            !strengthIds.has(row.id) ||
            !sameRecord(oldSetsById.get(row.id), row),
        ),
      );
      upsertSetRows(
        tx,
        'cardio',
        nextCardio.filter(
          (row) =>
            !cardioIds.has(row.id) || !sameRecord(oldSetsById.get(row.id), row),
        ),
      );

      for (const key of Object.keys(beforeSlice.settings)) {
        if (!Object.hasOwn(nextSlice.settings, key)) {
          tx.delete(settings).where(eq(settings.key, key)).run();
        }
      }

      for (const [key, value] of Object.entries(nextSlice.settings)) {
        if (
          !Object.hasOwn(beforeSlice.settings, key) ||
          beforeSlice.settings[key] !== value
        ) {
          tx.insert(settings)
            .values({ key, value })
            .onConflictDoUpdate({ target: settings.key, set: { value } })
            .run();
        }
      }

      deleteLinkMetrics(tx, [...deletedLinkIds]);
      syncSessionDatesInMetrics(tx, changedWorkouts);
      const dirtyLinkIds = new Set<string>(traitAffectedLinkIds);

      for (const link of nextSlice.workout_exercises) {
        dirtyLinkIds.add(link.id);
      }

      for (const set of allFinalSets) {
        if (!deletedLinkIds.has(set.workout_exercise_id)) {
          dirtyLinkIds.add(set.workout_exercise_id);
        }
      }

      for (const set of beforeSlice.sets) {
        if (!deletedLinkIds.has(set.workout_exercise_id)) {
          dirtyLinkIds.add(set.workout_exercise_id);
        }
      }

      syncLinkMetrics(db, dirtyLinkIds);

      const nextRevision = bumpRevision(tx);
      const nowMs = Date.now();

      tx.insert(appliedMutations)
        .values({
          id: input.mutation_id,
          revision: nextRevision,
          applied_at_ms: nowMs,
        })
        .run();
      tx.delete(appliedMutations)
        .where(
          lt(
            appliedMutations.applied_at_ms,
            nowMs - APPLIED_MUTATION_RETENTION_MS,
          ),
        )
        .run();

      return nextRevision;
    },
    { behavior: 'immediate' },
  );
}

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
  db: Database,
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

      rebuildLinkMetrics(db);

      return revision;
    },
    { behavior: 'immediate' },
  );

  // 大量置換後にSQLiteクエリプランナの統計情報を更新する
  db.run('ANALYZE');

  return nextRevision;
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

/** 過去履歴を保護するため種目は物理削除せずアーカイブし、親レコード削除時は子のみ連鎖削除する。 */
export function deleteResourceById(
  db: Database,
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

        chunked(linkIds, (ids) => {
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
        syncLinkMetrics(db, [(current as SetData).workout_exercise_id]);
      }

      bumpRevision(tx);

      return { ok: true };
    },
    { behavior: 'immediate' },
  );
}
