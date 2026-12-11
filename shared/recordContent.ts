import type { AppState, SetData, ExerciseRecord } from './schemas.js';
import { missingSetInput } from './exerciseRules.js';
import { sameRecord } from './journalChanges.js';
import { SET_FIELD_KEYS } from './setFields.js';

/** 必須値を記録したセットは実施済み。閲覧・メモだけでは実施済みにしない。 */
export function isSetRecorded(set: SetData, exercise: ExerciseRecord) {
  return missingSetInput(set, exercise) === undefined;
}

export function markEditedSets(before: AppState, draft: AppState) {
  if (before.sets === draft.sets) {
    return;
  }

  const originals = new Map(before.sets.map((set) => [set.id, set]));
  const links = new Map(draft.workout_exercises.map((link) => [link.id, link]));
  const exercises = new Map(
    draft.exercises.map((exercise) => [exercise.id, exercise]),
  );

  for (const set of draft.sets) {
    const original = originals.get(set.id);

    if (sameRecord(original, set)) {
      continue;
    }

    const link = links.get(set.workout_exercise_id);
    const exercise = link && exercises.get(link.exercise_id);

    if (exercise) {
      set.is_completed = isSetRecorded(set, exercise);
    }
  }
}

const COMPLETION_TRAITS = [
  'tracking_type',
  'uses_assistance',
  'equipment',
] as const;

export function refreshExerciseCompletion(
  draft: AppState,
  exerciseIds: ReadonlySet<string>,
) {
  const exercises = new Map(
    draft.exercises
      .filter(({ id }) => exerciseIds.has(id))
      .map((exercise) => [exercise.id, exercise]),
  );
  const exerciseByLink = new Map(
    draft.workout_exercises.flatMap((link) => {
      const exercise = exercises.get(link.exercise_id);

      return exercise ? [[link.id, exercise] as const] : [];
    }),
  );

  for (const set of draft.sets) {
    const exercise = exerciseByLink.get(set.workout_exercise_id);

    if (exercise) {
      set.is_completed = isSetRecorded(set, exercise);
    }
  }
}

/** 器具や記録方式を変えた種目について、過去のセットも新しい条件で判定し直す。 */
export function markChangedExerciseSets(before: AppState, draft: AppState) {
  if (before.exercises === draft.exercises) {
    return;
  }

  const previous = new Map(
    before.exercises.map((exercise) => [exercise.id, exercise]),
  );
  const changed = draft.exercises.filter((exercise) => {
    const old = previous.get(exercise.id);

    return (
      old !== undefined &&
      COMPLETION_TRAITS.some((trait) => old[trait] !== exercise[trait])
    );
  });

  if (changed.length === 0) {
    return;
  }

  refreshExerciseCompletion(draft, new Set(changed.map(({ id }) => id)));
}

/** 未入力とゼロを区別する。セット番号や種別だけでは記録にしない。 */
export function hasSetInput(set: SetData) {
  return (
    set.is_completed ||
    Boolean(set.notes.trim()) ||
    SET_FIELD_KEYS.some((field) => set[field] !== null)
  );
}

export function withoutNewEmptyRecords(
  before: AppState,
  draft: AppState,
): AppState {
  const existingLinks = new Set(
    before.workout_exercises.map((link) => link.id),
  );
  const linksWithInput = new Set(
    draft.sets.filter(hasSetInput).map((set) => set.workout_exercise_id),
  );
  const emptyLinks = new Set(
    draft.workout_exercises
      .filter(
        (link) =>
          !existingLinks.has(link.id) &&
          !link.notes.trim() &&
          !linksWithInput.has(link.id),
      )
      .map((link) => link.id),
  );
  const links = emptyLinks.size
    ? draft.workout_exercises.filter((link) => !emptyLinks.has(link.id))
    : draft.workout_exercises;
  const keptWorkouts = new Set([
    ...before.workouts.map((workout) => workout.id),
    ...links.map((link) => link.session_id),
  ]);
  const keptExercises = new Set([
    ...before.exercises.map((exercise) => exercise.id),
    ...links.map((link) => link.exercise_id),
  ]);

  return {
    ...draft,
    workout_exercises: links,
    sets: emptyLinks.size
      ? draft.sets.filter((set) => !emptyLinks.has(set.workout_exercise_id))
      : draft.sets,
    workouts: draft.workouts.filter(
      (workout) => keptWorkouts.has(workout.id) || workout.notes.trim(),
    ),
    exercises: draft.exercises.filter((exercise) =>
      keptExercises.has(exercise.id),
    ),
  };
}
