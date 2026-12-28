import type { Database } from 'bun:sqlite';
import { eq, inArray, lt, sql } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { TrackingType } from '../../shared/exerciseRules.js';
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
  SetData,
} from '../../shared/schemas.js';
import { normalizePatch } from '../../shared/storagePrecision.js';
import {
  hasUniqueDates,
  isValidLocalDate,
  validateRecordIds,
  validateSetExercise,
} from '../domain/validateState.js';
import { conflictError, DomainError } from '../errors.js';
import { toStoredSet } from './codecs.js';
import {
  deleteLinkMetrics,
  syncLinkMetrics,
  syncSessionDatesInMetrics,
} from './linkMetrics.js';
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
import {
  bumpRevision,
  chunked,
  readRevision,
  readSetsByIds,
  readSetsByLinkIds,
  readStoredSetsByLinkIds,
  type DbExecutor,
  type OrmDatabase,
} from './shared.js';

const APPLIED_MUTATION_RETENTION_MS = 7 * 24 * 3600 * 1000;

type DeletedIdSets = {
  exercises: Set<string>;
  workouts: Set<string>;
  links: Set<string>;
  templates: Set<string>;
  templateExercises: Set<string>;
};

function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

function deletedIdsOf<T extends { id: string }>(
  before: readonly T[],
  nextIds: ReadonlySet<string>,
): Set<string> {
  return new Set(
    before.filter((row) => !nextIds.has(row.id)).map((row) => row.id),
  );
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

/** 種目の器具・記録種別変更時は、その種目に属する既存セットのみを取得して完了状態とテーブルを再計算する。 */
function collectTraitAffectedSets(
  tx: DbExecutor,
  beforeSlice: AppState,
  nextSlice: AppState,
  scope: MutationInspectPayload,
  deletedLinkIds: ReadonlySet<string>,
  strengthIds: Set<string>,
  cardioIds: Set<string>,
): { extraSets: SetData[]; traitAffectedLinkIds: string[] } {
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

  if (traitChangedExerciseIds.length === 0) {
    return { extraSets: [], traitAffectedLinkIds: [] };
  }

  const affectedLinks = chunked(traitChangedExerciseIds, (ids) =>
    tx
      .select()
      .from(workoutExercises)
      .where(inArray(workoutExercises.exercise_id, ids))
      .all(),
  ).filter((link) => !deletedLinkIds.has(link.id));

  const traitAffectedLinkIds = affectedLinks.map((link) => link.id);
  const affectedSets = readStoredSetsByLinkIds(tx, traitAffectedLinkIds);

  affectedSets.strength.forEach((row) => strengthIds.add(row.id));
  affectedSets.cardio.forEach((row) => cardioIds.add(row.id));

  const nextExById = new Map(nextSlice.exercises.map((row) => [row.id, row]));
  const exByLinkId = new Map(
    affectedLinks.map((link) => [link.id, nextExById.get(link.exercise_id)!]),
  );
  const explicitSetIds = new Set(nextSlice.sets.map((s) => s.id));
  const scopedSetIds = new Set(scope.sets);
  const extraSets: SetData[] = [];

  for (const set of affectedSets.all) {
    if (explicitSetIds.has(set.id) || scopedSetIds.has(set.id)) {
      continue;
    }

    const ex = exByLinkId.get(set.workout_exercise_id);

    if (ex) {
      extraSets.push({
        ...set,
        is_completed: isSetRecorded(set, ex),
      });
    }
  }

  return { extraSets, traitAffectedLinkIds };
}

function validateReferencesAndGroupSets(
  tx: DbExecutor,
  nextSlice: AppState,
  allFinalSets: readonly SetData[],
  deleted: DeletedIdSets,
) {
  const nextExerciseIds = new Set(nextSlice.exercises.map((r) => r.id));
  const nextWorkoutIds = new Set(nextSlice.workouts.map((r) => r.id));
  const nextTemplateIds = new Set(nextSlice.workout_templates.map((r) => r.id));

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
  const mergedLinks = new Map<string, AppState['workout_exercises'][number]>();

  for (const link of dbLinks) {
    if (!deleted.links.has(link.id)) {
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
    if (!deleted.exercises.has(ex.id)) {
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
    deleted.workouts,
    requiredSessionIds,
    '種目またはセッションの参照が不正です',
  );
  requireExistingIds(
    existingExerciseIds,
    nextExerciseIds,
    deleted.exercises,
    nextSlice.workout_exercises.map((r) => r.exercise_id),
    '種目またはセッションの参照が不正です',
  );
  requireExistingIds(
    dbTemplates,
    nextTemplateIds,
    deleted.templates,
    requiredTemplateIds,
    'テンプレートの参照が不正です',
  );
  requireExistingIds(
    existingExerciseIds,
    nextExerciseIds,
    deleted.exercises,
    nextSlice.template_exercises.map((r) => r.exercise_id),
    'テンプレートの参照が不正です',
  );

  const setsByTracking = groupBy(allFinalSets, (set) => {
    const link = mergedLinks.get(set.workout_exercise_id);
    const exercise = link && mergedExercises.get(link.exercise_id);

    validateSetExercise(set, exercise);

    return exercise.tracking_type;
  });

  return {
    nextStrength: setsByTracking.get('strength') ?? [],
    nextCardio: setsByTracking.get('cardio') ?? [],
  };
}

function deleteRowsByIds(
  tx: DbExecutor,
  table: SQLiteTable,
  idColumn: SQLiteColumn,
  ids: Iterable<string>,
) {
  chunked([...ids], (batch) => {
    tx.delete(table).where(inArray(idColumn, batch)).run();

    return [];
  });
}

function upsertChangedRows<T extends SQLiteTable>(
  tx: DbExecutor,
  table: T,
  idColumn: SQLiteColumn,
  beforeRows: readonly (T['$inferInsert'] & { id: string })[],
  nextRows: readonly (T['$inferInsert'] & { id: string })[],
) {
  const beforeById = new Map(beforeRows.map((row) => [row.id, row]));

  for (const row of nextRows) {
    if (!sameRecord(beforeById.get(row.id), row)) {
      tx.insert(table)
        .values(row)
        .onConflictDoUpdate({ target: idColumn, set: row })
        .run();
    }
  }
}

/** 競合発生時に、衝突した ID 群と対象日付の最新スナップショットだけをクライアントへ返す。 */
export function inspectMutationScope(
  db: DbExecutor,
  scope: MutationInspectPayload,
): { revision: number; current: AppState } {
  const workoutsById = chunked(scope.workouts, (ids) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.id, ids))
      .all(),
  );
  const workoutsByDate = chunked(scope.dates, (dates) =>
    db
      .select()
      .from(workoutSessions)
      .where(inArray(workoutSessions.local_date, dates))
      .all(),
  );
  const workouts = [
    ...new Map(
      [...workoutsById, ...workoutsByDate].map((row) => [row.id, row]),
    ).values(),
  ];

  const linksById = chunked(scope.workout_exercises, (ids) =>
    db
      .select()
      .from(workoutExercises)
      .where(inArray(workoutExercises.id, ids))
      .all(),
  );
  const linksBySession = chunked(
    workouts.map((row) => row.id),
    (ids) =>
      db
        .select()
        .from(workoutExercises)
        .where(inArray(workoutExercises.session_id, ids))
        .all(),
  );
  const links = [
    ...new Map(
      [...linksById, ...linksBySession].map((row) => [row.id, row]),
    ).values(),
  ];

  const setsById = readSetsByIds(db, scope.sets).all;
  const setsByLink = readSetsByLinkIds(
    db,
    links.map((row) => row.id),
  );
  const sets = [
    ...new Map(
      [...setsById, ...setsByLink].map((row) => [row.id, row]),
    ).values(),
  ];

  const neededExerciseIds = uniqueStrings([
    ...scope.exercises,
    ...links.map((row) => row.exercise_id),
  ]);
  const exerciseRows = chunked(neededExerciseIds, (ids) =>
    db.select().from(exercises).where(inArray(exercises.id, ids)).all(),
  );
  const templateRows = chunked(scope.workout_templates, (ids) =>
    db
      .select()
      .from(workoutTemplates)
      .where(inArray(workoutTemplates.id, ids))
      .all(),
  );
  const templateExerciseRows = chunked(scope.template_exercises, (ids) =>
    db
      .select()
      .from(templateExercises)
      .where(inArray(templateExercises.id, ids))
      .all(),
  );
  const settingRows = chunked(scope.settings, (keys) =>
    db.select().from(settings).where(inArray(settings.key, keys)).all(),
  );

  return {
    revision: readRevision(db),
    current: {
      exercises: exerciseRows,
      workouts,
      workout_exercises: links,
      sets,
      workout_templates: templateRows,
      template_exercises: templateExerciseRows,
      settings: Object.fromEntries(
        settingRows.map(({ key, value }) => [key, value]),
      ),
    },
  };
}

function writePatchChanges(
  tx: DbExecutor,
  beforeSlice: AppState,
  nextSlice: AppState,
  deleted: DeletedIdSets,
  nextStrength: readonly SetData[],
  nextCardio: readonly SetData[],
  strengthIds: ReadonlySet<string>,
  cardioIds: ReadonlySet<string>,
): AppState['workouts'] {
  const nextStrengthIdSet = new Set(nextStrength.map((s) => s.id));
  const nextCardioIdSet = new Set(nextCardio.map((s) => s.id));
  const removeFromStrength = [...strengthIds].filter(
    (id) => !nextStrengthIdSet.has(id),
  );
  const removeFromCardio = [...cardioIds].filter(
    (id) => !nextCardioIdSet.has(id),
  );

  // 外部キー制約違反を避けるため子テーブルから順に削除する
  deleteRowsByIds(tx, strengthSets, strengthSets.id, removeFromStrength);
  deleteRowsByIds(tx, cardioSets, cardioSets.id, removeFromCardio);
  deleteRowsByIds(tx, workoutExercises, workoutExercises.id, deleted.links);
  deleteRowsByIds(
    tx,
    templateExercises,
    templateExercises.id,
    deleted.templateExercises,
  );
  deleteRowsByIds(tx, workoutSessions, workoutSessions.id, deleted.workouts);
  deleteRowsByIds(tx, workoutTemplates, workoutTemplates.id, deleted.templates);
  deleteRowsByIds(tx, exercises, exercises.id, deleted.exercises);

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

  deleteRowsByIds(
    tx,
    workoutSessions,
    workoutSessions.id,
    existingChangedWorkoutIds,
  );

  // 外部キー制約を満たすため親テーブルから順にUpsertする
  upsertChangedRows(
    tx,
    exercises,
    exercises.id,
    beforeSlice.exercises,
    nextSlice.exercises,
  );

  for (const row of changedWorkouts) {
    tx.insert(workoutSessions)
      .values(row)
      .onConflictDoUpdate({ target: workoutSessions.id, set: row })
      .run();
  }

  upsertChangedRows(
    tx,
    workoutExercises,
    workoutExercises.id,
    beforeSlice.workout_exercises,
    nextSlice.workout_exercises,
  );
  upsertChangedRows(
    tx,
    workoutTemplates,
    workoutTemplates.id,
    beforeSlice.workout_templates,
    nextSlice.workout_templates,
  );
  upsertChangedRows(
    tx,
    templateExercises,
    templateExercises.id,
    beforeSlice.template_exercises,
    nextSlice.template_exercises,
  );

  const oldSetsById = new Map(beforeSlice.sets.map((row) => [row.id, row]));

  upsertSetRows(
    tx,
    'strength',
    nextStrength.filter(
      (row) =>
        !strengthIds.has(row.id) || !sameRecord(oldSetsById.get(row.id), row),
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

  return changedWorkouts;
}

function syncDirtyLinkMetrics(
  db: Database,
  tx: DbExecutor,
  beforeSlice: AppState,
  nextSlice: AppState,
  allFinalSets: readonly SetData[],
  deletedLinkIds: ReadonlySet<string>,
  changedWorkouts: AppState['workouts'],
  traitAffectedLinkIds: readonly string[],
) {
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
}

/**
 * 書込みトランザクション内で差分パッチを照合・検証・反映し、`link_metrics` と `revision` を更新する。
 * `applied_mutations` による冪等性管理を行わない個別 CRUD からも共通利用する。
 */
export function applyPatchInTransaction(
  orm: OrmDatabase,
  tx: DbExecutor,
  rawPatch: JournalPatch,
  conflictMessage: string,
): number {
  const patch = normalizePatch(rawPatch);

  validateRecordIds(patch.before);
  validateRecordIds(patch.after);

  // 同トランザクション内の日付入れ替えや親子同時更新で途中の順序制約エラーを避け、コミット時に検証する。
  tx.run(sql`PRAGMA defer_foreign_keys = ON`);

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

  if (!nextSlice.workouts.every((row) => isValidLocalDate(row.local_date))) {
    throw new DomainError('日付が不正です');
  }

  // パッチに含まれない既存セッションと移動先日付が衝突した場合、UNIQUE違反で500にせず409競合として返す。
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

  const deleted: DeletedIdSets = {
    exercises: deletedIdsOf(
      beforeSlice.exercises,
      new Set(nextSlice.exercises.map((r) => r.id)),
    ),
    workouts: deletedIdsOf(
      beforeSlice.workouts,
      new Set(nextSlice.workouts.map((r) => r.id)),
    ),
    links: deletedIdsOf(
      beforeSlice.workout_exercises,
      new Set(nextSlice.workout_exercises.map((r) => r.id)),
    ),
    templates: deletedIdsOf(
      beforeSlice.workout_templates,
      new Set(nextSlice.workout_templates.map((r) => r.id)),
    ),
    templateExercises: deletedIdsOf(
      beforeSlice.template_exercises,
      new Set(nextSlice.template_exercises.map((r) => r.id)),
    ),
  };

  const { extraSets, traitAffectedLinkIds } = collectTraitAffectedSets(
    tx,
    beforeSlice,
    nextSlice,
    scope,
    deleted.links,
    strengthIds,
    cardioIds,
  );
  const allFinalSets = [...nextSlice.sets, ...extraSets];

  const { nextStrength, nextCardio } = validateReferencesAndGroupSets(
    tx,
    nextSlice,
    allFinalSets,
    deleted,
  );

  const changedWorkouts = writePatchChanges(
    tx,
    beforeSlice,
    nextSlice,
    deleted,
    nextStrength,
    nextCardio,
    strengthIds,
    cardioIds,
  );

  syncDirtyLinkMetrics(
    orm.$client,
    tx,
    beforeSlice,
    nextSlice,
    allFinalSets,
    deleted.links,
    changedWorkouts,
    traitAffectedLinkIds,
  );

  return bumpRevision(tx);
}

/**
 * 変更対象レコードのみを主キーで照合・検証・更新するO(変更行数)トランザクション。
 * mutation_idにより通信断後の再送を冪等に処理し、競合時は対象スコープの最新値を同梱する。
 */
export function applyMutationBatch(
  orm: OrmDatabase,
  input: MutationPayload,
  conflictMessage: string,
): number {
  const patch = normalizePatch({ before: input.before, after: input.after });

  validateRecordIds(patch.before);
  validateRecordIds(patch.after);

  return orm.transaction(
    (tx) => {
      const existingMutation = tx
        .select({ revision: appliedMutations.revision })
        .from(appliedMutations)
        .where(eq(appliedMutations.id, input.mutation_id))
        .get();

      if (existingMutation) {
        return existingMutation.revision;
      }

      const nextRevision = applyPatchInTransaction(
        orm,
        tx,
        patch,
        conflictMessage,
      );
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
    // 読み取り後の書込みロック昇格による SQLITE_BUSY / デッドロックを防ぐため最初から書込みトランザクションにする。
    { behavior: 'immediate' },
  );
}
