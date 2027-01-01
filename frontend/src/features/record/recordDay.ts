import {
  mergePersonalBestKinds,
  personalBestKinds,
  type PersonalBestBaseline,
  type PersonalBestKind,
} from '../../../../shared/personalBest';
import type {
  AppState,
  ExercisePreviousData,
  SetData,
} from '../../../../shared/schemas';
import { exerciseOccurrences } from '../../lib/exerciseOccurrences';

export type IndexedRecordEntry = {
  link: AppState['workout_exercises'][number];
  exercise: AppState['exercises'][number];
  occurrenceLabel: string | undefined;
  positions: number[];
  previousBaseline: PersonalBestBaseline | undefined;
  previousDate: string | undefined;
  previousSets: SetData[];
};

export type ScopedRecordDayIndex = {
  workout: AppState['workouts'][number] | undefined;
  workoutPosition: number;
  indexedEntries: IndexedRecordEntry[];
};

type CachedPreviousArtifacts = {
  baseline: PersonalBestBaseline;
  setsByOccurrence: Map<number, SetData[]>;
};

const previousArtifactsCache = new WeakMap<
  ExercisePreviousData,
  CachedPreviousArtifacts
>();

/**
 * 同一の `ExercisePreviousData` 参照から派生するベースラインと前回セット配列を再利用する。
 * `indexScopedRecordDay` が再実行されても変更のない種目の参照同一性を保ち、`recordDay` の
 * `RecordExercise` 再利用と `ExercisePanel` の `React.memo` を効かせ続ける。
 */
function resolvePreviousArtifacts(
  previous: ExercisePreviousData | undefined,
  occurrenceIndex: number,
): {
  previousBaseline: PersonalBestBaseline | undefined;
  previousSets: SetData[];
} {
  if (!previous) {
    return { previousBaseline: undefined, previousSets: EMPTY_PREVIOUS_SETS };
  }

  let cached = previousArtifactsCache.get(previous);

  if (!cached) {
    cached = {
      baseline: {
        previousMaximum: previous.previousMaximum,
        previousMaxEstimated1rm: previous.previousMaxEstimated1rm,
        previousMaxRepsByWeight: previous.previousMaxRepsByWeight,
      },
      setsByOccurrence: new Map(),
    };
    previousArtifactsCache.set(previous, cached);
  }

  let previousSets = cached.setsByOccurrence.get(occurrenceIndex);

  if (!previousSets) {
    const previousLinks = previous.links;
    const previousLink = previousLinks[occurrenceIndex] ?? previousLinks.at(-1);

    previousSets = previousLink
      ? previous.sets
          .filter((set) => set.workout_exercise_id === previousLink.id)
          .sort((a, b) => a.set_index - b.set_index)
      : EMPTY_PREVIOUS_SETS;
    cached.setsByOccurrence.set(occurrenceIndex, previousSets);
  }

  return { previousBaseline: cached.baseline, previousSets };
}

const EMPTY_PREVIOUS_SETS: SetData[] = [];

/** 指定日の記録スライスと前回実績マップから、表示・差分更新用の索引を組み立てる。 */
export function indexScopedRecordDay(
  data: AppState,
  date: string,
  previousByExercise?: ReadonlyMap<string, ExercisePreviousData>,
): ScopedRecordDayIndex {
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
    const { previousBaseline, previousSets } = resolvePreviousArtifacts(
      previous,
      occurrenceIndex,
    );
    const positions = positionsByLink.get(link.id)!;

    positions.sort((a, b) => data.sets[a].set_index - data.sets[b].set_index);

    return {
      link,
      exercise: exercises.get(link.exercise_id)!,
      occurrenceLabel: occurrences.get(link.id),
      positions,
      previousBaseline,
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
  { workout, workoutPosition, indexedEntries }: ScopedRecordDayIndex,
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
    ({ positions, previousBaseline, ...entry }) => {
      const reusable = previousByLink?.get(entry.link.id);

      if (
        reusable &&
        reusable.link === entry.link &&
        reusable.exercise === entry.exercise &&
        reusable.occurrenceLabel === entry.occurrenceLabel &&
        reusable.previousSets === entry.previousSets &&
        reusable.previousBaseline === previousBaseline &&
        sameSets(reusable.sets, positions, currentSets)
      ) {
        return reusable;
      }

      const sets: SetData[] = [];
      const bestKindsBySetId = new Map<string, PersonalBestKind[]>();
      let completeCount = 0;

      for (const position of positions) {
        const set = currentSets[position];

        if (!set) {
          continue;
        }

        sets.push(set);
        if (set.is_completed) {
          completeCount++;
          const kinds = personalBestKinds(
            set,
            entry.exercise,
            previousBaseline,
          );

          if (kinds.length > 0) {
            bestKindsBySetId.set(set.id, kinds);
          }
        }
      }

      const bestKinds = mergePersonalBestKinds(bestKindsBySetId.values());

      return {
        ...entry,
        previousBaseline,
        sets,
        completeCount,
        bestKindsBySetId,
        bestKinds,
      };
    },
  );

  return { workout: activeWorkout, entries };
}

export type RecordExercise = {
  link: AppState['workout_exercises'][number];
  exercise: AppState['exercises'][number];
  occurrenceLabel: string | undefined;
  previousBaseline: PersonalBestBaseline | undefined;
  previousDate: string | undefined;
  previousSets: SetData[];
  sets: SetData[];
  completeCount: number;
  bestKindsBySetId: Map<string, PersonalBestKind[]>;
  bestKinds: PersonalBestKind[];
};
