import type {
  AppState,
  BootstrapData,
  ExercisePreviousData,
  RecordDayData,
} from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';

export type WorkingSnapshot = {
  data: AppState;
  revision: number;
};

export type DayContext = {
  revision: number;
  previous: Map<string, ExercisePreviousData>;
  lastUsed: Record<string, string>;
};

export function bootstrapToWorkingSnapshot(
  bootstrap: BootstrapData | undefined,
): WorkingSnapshot | undefined {
  if (!bootstrap) {
    return undefined;
  }

  return {
    revision: bootstrap.revision,
    data: {
      ...emptyState(),
      exercises: bootstrap.exercises,
      workout_templates: bootstrap.workout_templates,
      template_exercises: bootstrap.template_exercises,
      settings: bootstrap.settings,
    },
  };
}

export function extractBootstrap(snapshot: WorkingSnapshot): BootstrapData {
  return {
    revision: snapshot.revision,
    exercises: snapshot.data.exercises,
    workout_templates: snapshot.data.workout_templates,
    template_exercises: snapshot.data.template_exercises,
    settings: snapshot.data.settings,
  };
}

export function extractRecordDaySlice(
  snapshot: WorkingSnapshot,
  date: string,
  context: DayContext,
): RecordDayData {
  const workout =
    snapshot.data.workouts.find((row) => row.local_date === date) ?? null;
  const links = workout
    ? snapshot.data.workout_exercises.filter(
        (link) => link.session_id === workout.id,
      )
    : [];
  const linkIds = new Set(links.map((link) => link.id));
  const sets = snapshot.data.sets.filter((set) =>
    linkIds.has(set.workout_exercise_id),
  );

  return {
    revision: snapshot.revision,
    date,
    workout,
    workout_exercises: links,
    sets,
    previous: [...context.previous.values()],
    lastUsed: context.lastUsed,
  };
}

/** 対象日のスライスをAppStateへ反映し、必要に応じてLRU上限外の日付を追い出す。 */
export function mergeDaySlice(
  current: AppState,
  date: string,
  day: Pick<RecordDayData, 'workout' | 'workout_exercises' | 'sets'>,
  keepDates?: ReadonlySet<string>,
): AppState {
  const removedSessionIds = new Set(
    current.workouts
      .filter(
        (row) =>
          row.local_date === date ||
          (keepDates !== undefined && !keepDates.has(row.local_date)),
      )
      .map((row) => row.id),
  );

  if (day.workout) {
    removedSessionIds.add(day.workout.id);
  }

  const removedLinkIds = new Set(
    current.workout_exercises
      .filter((link) => removedSessionIds.has(link.session_id))
      .map((link) => link.id),
  );

  for (const link of day.workout_exercises) {
    removedLinkIds.add(link.id);
  }

  const removedSetIds = new Set(day.sets.map((set) => set.id));

  if (
    removedSessionIds.size === 0 &&
    removedLinkIds.size === 0 &&
    removedSetIds.size === 0 &&
    !day.workout &&
    day.workout_exercises.length === 0 &&
    day.sets.length === 0
  ) {
    return current;
  }

  return {
    ...current,
    workouts: [
      ...current.workouts.filter((row) => !removedSessionIds.has(row.id)),
      ...(day.workout ? [day.workout] : []),
    ],
    workout_exercises: [
      ...current.workout_exercises.filter(
        (link) =>
          !removedSessionIds.has(link.session_id) &&
          !removedLinkIds.has(link.id),
      ),
      ...day.workout_exercises,
    ],
    sets: [
      ...current.sets.filter(
        (set) =>
          !removedLinkIds.has(set.workout_exercise_id) &&
          !removedSetIds.has(set.id),
      ),
      ...day.sets,
    ],
  };
}

/** 競合照会や下書き再開で取得したスコープ最新値を現在のスナップショットへ合成する。 */
export function mergeServerScope(
  base: AppState,
  scopeDates: readonly string[],
  serverSlice: AppState,
): AppState {
  const targetDates = new Set(scopeDates);
  const serverWorkoutIds = new Set(serverSlice.workouts.map((row) => row.id));
  const dropWorkoutIds = new Set(
    base.workouts
      .filter(
        (row) =>
          targetDates.has(row.local_date) || serverWorkoutIds.has(row.id),
      )
      .map((row) => row.id),
  );
  const serverLinkIds = new Set(
    serverSlice.workout_exercises.map((row) => row.id),
  );
  const dropLinkIds = new Set(
    base.workout_exercises
      .filter(
        (row) =>
          dropWorkoutIds.has(row.session_id) || serverLinkIds.has(row.id),
      )
      .map((row) => row.id),
  );
  const serverSetIds = new Set(serverSlice.sets.map((row) => row.id));
  const serverExerciseIds = new Set(serverSlice.exercises.map((row) => row.id));
  const serverTemplateIds = new Set(
    serverSlice.workout_templates.map((row) => row.id),
  );
  const serverTemplateExerciseIds = new Set(
    serverSlice.template_exercises.map((row) => row.id),
  );

  return {
    exercises: [
      ...base.exercises.filter((row) => !serverExerciseIds.has(row.id)),
      ...serverSlice.exercises,
    ],
    workouts: [
      ...base.workouts.filter((row) => !dropWorkoutIds.has(row.id)),
      ...serverSlice.workouts,
    ],
    workout_exercises: [
      ...base.workout_exercises.filter((row) => !dropLinkIds.has(row.id)),
      ...serverSlice.workout_exercises,
    ],
    sets: [
      ...base.sets.filter(
        (row) =>
          !dropLinkIds.has(row.workout_exercise_id) &&
          !serverSetIds.has(row.id),
      ),
      ...serverSlice.sets,
    ],
    workout_templates: [
      ...base.workout_templates.filter((row) => !serverTemplateIds.has(row.id)),
      ...serverSlice.workout_templates,
    ],
    template_exercises: [
      ...base.template_exercises.filter(
        (row) => !serverTemplateExerciseIds.has(row.id),
      ),
      ...serverSlice.template_exercises,
    ],
    settings: {
      ...base.settings,
      ...serverSlice.settings,
    },
  };
}

/** 2つのスナップショットで対象日の記録参照が同一かを判定する。 */
export function hasSameDaySlice(a: AppState, b: AppState, date: string) {
  const workoutA = a.workouts.find((row) => row.local_date === date);
  const workoutB = b.workouts.find((row) => row.local_date === date);

  if (workoutA !== workoutB) {
    return false;
  }

  if (!workoutA) {
    return true;
  }

  const linksA = a.workout_exercises.filter(
    (link) => link.session_id === workoutA.id,
  );
  const linksB = b.workout_exercises.filter(
    (link) => link.session_id === workoutA.id,
  );

  if (
    linksA.length !== linksB.length ||
    linksA.some((link, index) => link !== linksB[index])
  ) {
    return false;
  }

  const linkIds = new Set(linksA.map((link) => link.id));
  const setsA = a.sets.filter((set) => linkIds.has(set.workout_exercise_id));
  const setsB = b.sets.filter((set) => linkIds.has(set.workout_exercise_id));

  return (
    setsA.length === setsB.length &&
    setsA.every((set, index) => set === setsB[index])
  );
}

/** 最新ベースに対して対象日の未入力プレビュー行だけを載せ替える。 */
export function overlayDaySlice(
  latest: AppState,
  previewData: AppState,
  date: string,
): AppState {
  const previewWorkout =
    previewData.workouts.find((row) => row.local_date === date) ?? null;
  const previewLinks = previewWorkout
    ? previewData.workout_exercises.filter(
        (link) => link.session_id === previewWorkout.id,
      )
    : [];
  const previewLinkIds = new Set(previewLinks.map((link) => link.id));
  const previewSets = previewData.sets.filter((set) =>
    previewLinkIds.has(set.workout_exercise_id),
  );

  return mergeDaySlice(latest, date, {
    workout: previewWorkout,
    workout_exercises: previewLinks,
    sets: previewSets,
  });
}

/** 指定した日付集合に属するワークアウト・種目リンク・セットだけを保持する。 */
export function retainDaySlices(
  state: AppState,
  keepDates: ReadonlySet<string>,
): AppState {
  if (keepDates.size === 0) {
    return emptyState();
  }

  const workouts = state.workouts.filter((row) =>
    keepDates.has(row.local_date),
  );
  const sessionIds = new Set(workouts.map((row) => row.id));
  const workoutExercises = state.workout_exercises.filter((link) =>
    sessionIds.has(link.session_id),
  );
  const linkIds = new Set(workoutExercises.map((link) => link.id));
  const sets = state.sets.filter((set) => linkIds.has(set.workout_exercise_id));

  return {
    ...emptyState(),
    workouts,
    workout_exercises: workoutExercises,
    sets,
  };
}

/** キャッシュ済みマスターと当日スライスから初期スナップショットを構築する。 */
export function hydrateInitialSnapshot(
  bootstrap: BootstrapData | undefined,
  today: string,
  cachedToday: RecordDayData | undefined,
) {
  const saved = bootstrapToWorkingSnapshot(bootstrap);

  if (!saved || !cachedToday) {
    return {
      saved,
      loadedDays: new Map<string, number>(),
      dayContexts: new Map<string, DayContext>(),
    };
  }

  return {
    saved: {
      revision: saved.revision,
      data: mergeDaySlice(saved.data, today, cachedToday),
    },
    loadedDays: new Map<string, number>([[today, cachedToday.revision]]),
    dayContexts: new Map<string, DayContext>([
      [
        today,
        {
          revision: cachedToday.revision,
          previous: new Map(
            cachedToday.previous.map((item) => [item.exercise_id, item]),
          ),
          lastUsed: cachedToday.lastUsed,
        },
      ],
    ]),
  };
}
