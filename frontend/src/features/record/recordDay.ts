import { SET_TYPES } from '../../../../shared/setFields';
import { exerciseKind } from '../../../../shared/exerciseRules';
import { personalBest } from '../../../../shared/personalBest';
import type {
  AppState,
  ExercisePreviousData,
  SetData,
} from '../../../../shared/schemas';
import { exerciseOccurrences } from '../../lib/exerciseOccurrences';

export function indexRecordDay(data: AppState, date: string) {
  const workoutPosition = data.workouts.findIndex(
    (row) => row.local_date === date,
  );
  const workout =
    workoutPosition >= 0 ? data.workouts[workoutPosition] : undefined;
  const links = workout
    ? data.workout_exercises
        .filter((link) => link.session_id === workout.id)
        .sort((a, b) => a.order_index - b.order_index)
    : [];

  if (links.length === 0) {
    return { workout, workoutPosition, indexedEntries: [] };
  }

  const exercises = new Map(data.exercises.map((row) => [row.id, row]));
  const validLinks = links.filter((link) => exercises.has(link.exercise_id));

  if (validLinks.length === 0) {
    return { workout, workoutPosition, indexedEntries: [] };
  }

  const exerciseIds = new Set(validLinks.map((link) => link.exercise_id));
  const weightedIds = new Set(
    [...exerciseIds].filter(
      (id) => exerciseKind(exercises.get(id)!) === 'weighted',
    ),
  );
  const previousByExercise = new Map<
    string,
    { date: string; links: AppState['workout_exercises'] }
  >();
  const maximumByExercise = new Map<string, number>();
  const workoutDates = new Map(
    data.workouts.map((row) => [row.id, row.local_date]),
  );
  const pastExerciseByLink = new Map<string, string>();

  for (const link of data.workout_exercises) {
    const pastDate = workoutDates.get(link.session_id);

    if (!pastDate || pastDate >= date || !exerciseIds.has(link.exercise_id)) {
      continue;
    }

    const currentPrevious = previousByExercise.get(link.exercise_id);

    if (!currentPrevious || pastDate > currentPrevious.date) {
      previousByExercise.set(link.exercise_id, {
        date: pastDate,
        links: [link],
      });
    } else if (pastDate === currentPrevious.date) {
      currentPrevious.links.push(link);
    }

    if (weightedIds.has(link.exercise_id)) {
      pastExerciseByLink.set(link.id, link.exercise_id);
    }
  }

  for (const previous of previousByExercise.values()) {
    previous.links.sort((a, b) => a.order_index - b.order_index);
  }

  const positionsByLink = new Map<string, number[]>(
    validLinks.map((link) => [link.id, []]),
  );
  const previousSetsByLink = new Map<string, SetData[]>(
    [...previousByExercise.values()].flatMap(({ links: pastLinks }) =>
      pastLinks.map((pastLink) => [pastLink.id, []] as const),
    ),
  );

  for (let position = 0; position < data.sets.length; position++) {
    const set = data.sets[position];
    const linkId = set.workout_exercise_id;
    const positions = positionsByLink.get(linkId);

    if (positions) {
      positions.push(position);
      continue;
    }

    previousSetsByLink.get(linkId)?.push(set);
    const exerciseId = pastExerciseByLink.get(linkId);

    if (!exerciseId || !set.is_completed || set.set_type === SET_TYPES.WARMUP) {
      continue;
    }

    const weight = set.weight_kg ?? 0;

    maximumByExercise.set(
      exerciseId,
      Math.max(maximumByExercise.get(exerciseId) ?? weight, weight),
    );
  }

  for (const rows of previousSetsByLink.values()) {
    rows.sort((a, b) => a.set_index - b.set_index);
  }

  const occurrences = exerciseOccurrences(validLinks);
  const seenByExercise = new Map<string, number>();
  const indexedEntries = validLinks.map((link) => {
    const occurrenceIndex = seenByExercise.get(link.exercise_id) ?? 0;

    seenByExercise.set(link.exercise_id, occurrenceIndex + 1);
    const previous = previousByExercise.get(link.exercise_id);
    const previousLink =
      previous?.links[occurrenceIndex] ?? previous?.links.at(-1);
    const positions = positionsByLink.get(link.id)!;

    positions.sort((a, b) => data.sets[a].set_index - data.sets[b].set_index);

    return {
      link,
      exercise: exercises.get(link.exercise_id)!,
      occurrenceLabel: occurrences.get(link.id),
      positions,
      previousMaximum: maximumByExercise.get(link.exercise_id),
      previousDate: previous?.date,
      previousSets:
        (previousLink && previousSetsByLink.get(previousLink.id)) ?? [],
    };
  });

  return { workout, workoutPosition, indexedEntries };
}

export function indexScopedRecordDay(
  data: AppState,
  date: string,
  previousByExercise?: ReadonlyMap<string, ExercisePreviousData>,
): ReturnType<typeof indexRecordDay> {
  const workoutPosition = data.workouts.findIndex(
    (row) => row.local_date === date,
  );
  const workout =
    workoutPosition >= 0 ? data.workouts[workoutPosition] : undefined;
  const links = workout
    ? data.workout_exercises
        .filter((link) => link.session_id === workout.id)
        .sort((a, b) => a.order_index - b.order_index)
    : [];

  if (links.length === 0) {
    return { workout, workoutPosition, indexedEntries: [] };
  }

  const exercises = new Map(data.exercises.map((row) => [row.id, row]));
  const validLinks = links.filter((link) => exercises.has(link.exercise_id));

  if (validLinks.length === 0) {
    return { workout, workoutPosition, indexedEntries: [] };
  }

  const positionsByLink = new Map<string, number[]>(
    validLinks.map((link) => [link.id, []]),
  );

  for (let position = 0; position < data.sets.length; position++) {
    const positions = positionsByLink.get(
      data.sets[position].workout_exercise_id,
    );

    if (positions) {
      positions.push(position);
    }
  }

  const occurrences = exerciseOccurrences(validLinks);
  const seenByExercise = new Map<string, number>();
  const indexedEntries = validLinks.map((link) => {
    const occurrenceIndex = seenByExercise.get(link.exercise_id) ?? 0;

    seenByExercise.set(link.exercise_id, occurrenceIndex + 1);
    const previous = previousByExercise?.get(link.exercise_id);
    const previousLinks = previous?.links ?? [];
    const previousLink = previousLinks[occurrenceIndex] ?? previousLinks.at(-1);
    const previousSets = previousLink
      ? (previous?.sets ?? [])
          .filter((set) => set.workout_exercise_id === previousLink.id)
          .sort((a, b) => a.set_index - b.set_index)
      : [];
    const positions = positionsByLink.get(link.id)!;

    positions.sort((a, b) => data.sets[a].set_index - data.sets[b].set_index);

    return {
      link,
      exercise: exercises.get(link.exercise_id)!,
      occurrenceLabel: occurrences.get(link.id),
      positions,
      previousMaximum: previous?.previousMaximum ?? undefined,
      previousDate: previous?.previousDate ?? undefined,
      previousSets,
    };
  });

  return { workout, workoutPosition, indexedEntries };
}

function sameSets(
  previousSets: readonly SetData[],
  positions: readonly number[],
  currentSets: AppState['sets'],
) {
  if (previousSets.length !== positions.length) {
    return false;
  }

  for (let index = 0; index < positions.length; index++) {
    if (previousSets[index] !== currentSets[positions[index]]) {
      return false;
    }
  }

  return true;
}

/** 既存セットや当日メモの更新では配列位置を保ち、変更のない種目オブジェクトも再利用する。 */
export function recordDay(
  {
    workout,
    workoutPosition,
    indexedEntries,
  }: ReturnType<typeof indexRecordDay>,
  currentSets: AppState['sets'],
  currentWorkouts?: AppState['workouts'],
  previousEntries?: readonly RecordExercise[],
) {
  const activeWorkout =
    workoutPosition >= 0 && currentWorkouts
      ? currentWorkouts[workoutPosition]
      : workout;
  const previousByLink = previousEntries
    ? new Map(previousEntries.map((entry) => [entry.link.id, entry]))
    : undefined;
  const entries = indexedEntries.map(
    ({ positions, previousMaximum, ...entry }) => {
      const reusable = previousByLink?.get(entry.link.id);

      if (
        reusable &&
        reusable.link === entry.link &&
        reusable.exercise === entry.exercise &&
        reusable.occurrenceLabel === entry.occurrenceLabel &&
        reusable.previousSets === entry.previousSets &&
        sameSets(reusable.sets, positions, currentSets)
      ) {
        return reusable;
      }

      const sets: SetData[] = [];
      const bestSetIds = new Set<string>();
      let completeCount = 0;

      for (const position of positions) {
        const set = currentSets[position];

        if (!set) {
          continue;
        }

        sets.push(set);
        if (set.is_completed) {
          completeCount++;
          if (personalBest(set, previousMaximum)) {
            bestSetIds.add(set.id);
          }
        }
      }

      return { ...entry, sets, completeCount, bestSetIds };
    },
  );

  return { workout: activeWorkout, entries };
}

export type RecordExercise = {
  link: AppState['workout_exercises'][number];
  exercise: AppState['exercises'][number];
  occurrenceLabel: string | undefined;
  previousDate: string | undefined;
  previousSets: SetData[];
  sets: SetData[];
  completeCount: number;
  bestSetIds: Set<string>;
};
