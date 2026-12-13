import type {
  AnalyticsActiveExerciseData,
  AnalyticsDailyPointData,
  AnalyticsExerciseDetailData,
  AnalyticsExerciseHighlightData,
  AnalyticsExerciseSessionData,
  AnalyticsMuscleSummaryData,
  AnalyticsOverviewData,
  AnalyticsPerformedSetData,
  AppState,
  ExerciseRecord,
  SetData,
} from './schemas.js';
import {
  estimated1rm,
  GRAMS_PER_KG,
  kgToGrams,
  METERS_PER_KM,
  OPEN_DATE_END,
} from './domain.js';
import { SET_TYPES } from './setFields.js';
import { exerciseKind } from './exerciseRules.js';
import { hasSetInput } from './recordContent.js';
import { groupBy } from './recordIndex.js';

const ONE_RM_DIVISOR = 40;
const ONE_RM_SCALE = GRAMS_PER_KG * ONE_RM_DIVISOR;

const compareStrings = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

const toMeters = (km: number | null) =>
  km === null ? 0 : Math.round(km * METERS_PER_KM);

const repetitions = (set: SetData) => set.reps ?? 0;
const weight = (set: SetData) => set.weight_kg ?? 0;

const METRICS = {
  weighted: (set: SetData) => ({
    reps: repetitions(set),
    volume: weight(set) * repetitions(set),
    max_weight: weight(set),
    estimated_1rm: estimated1rm(weight(set), repetitions(set)),
  }),
  assisted: (set: SetData) => ({ reps: repetitions(set) }),
  bodyweight: (set: SetData) => ({ reps: repetitions(set) }),
  cardio: (set: SetData) => ({
    distance_km: set.distance_km ?? 0,
    duration_seconds: set.duration_seconds ?? 0,
  }),
} satisfies Record<
  ReturnType<typeof exerciseKind>,
  (set: SetData) => Partial<Totals>
>;

function emptyTotals() {
  return {
    volume: 0,
    max_weight: 0,
    estimated_1rm: 0,
    reps: 0,
    sets: 0,
    distance_km: 0,
    duration_seconds: 0,
  };
}

type Totals = ReturnType<typeof emptyTotals>;

function accumulate(total: Totals, metrics: Partial<Totals>) {
  return {
    volume: total.volume + (metrics.volume ?? 0),
    max_weight: Math.max(total.max_weight, metrics.max_weight ?? 0),
    estimated_1rm: Math.max(total.estimated_1rm, metrics.estimated_1rm ?? 0),
    reps: total.reps + (metrics.reps ?? 0),
    sets: total.sets + 1,
    distance_km: total.distance_km + (metrics.distance_km ?? 0),
    duration_seconds: total.duration_seconds + (metrics.duration_seconds ?? 0),
  };
}

const completed = (set: SetData) => set.is_completed;
const COMPLETION = new Map<string, (set: SetData) => boolean>([
  ['all', () => true],
  ['incomplete', (set) => !set.is_completed],
]);

const isCompletedWorkingSet = (set: SetData) =>
  set.is_completed && set.set_type !== SET_TYPES.WARMUP && hasSetInput(set);

function toPerformedSet(set: SetData): AnalyticsPerformedSetData {
  return {
    weight_kg: set.weight_kg,
    reps: set.reps,
    assistance_kg: set.assistance_kg,
    rir: set.rir,
    duration_seconds: set.duration_seconds,
    distance_km: set.distance_km,
    set_type: set.set_type,
  };
}

/**
 * 指定したローカル日付の範囲（両端を含む）で、セッションごとの指標を集計する。
 * 既定では入力のある実施済みセットを対象とし、ウォームアップを除く。
 * 自重・アシスト種目は回数に含め、有酸素運動は距離（km）と時間（秒）を別に合計する。
 */
export function analytics(
  state: AppState,
  exerciseId?: string,
  start = '',
  end = OPEN_DATE_END,
  options: { muscle?: string; completion?: string } = {},
) {
  const included = COMPLETION.get(options.completion ?? '') ?? completed;
  const exercises = new Map(
    state.exercises.map((exercise) => [exercise.id, exercise]),
  );
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (link) => link.session_id,
  );
  const setsByLink = groupBy(
    state.sets.filter(
      (set) =>
        set.set_type !== SET_TYPES.WARMUP && included(set) && hasSetInput(set),
    ),
    (set) => set.workout_exercise_id,
  );

  return state.workouts
    .filter(
      (workout) => workout.local_date >= start && workout.local_date <= end,
    )
    .sort((a, b) => a.local_date.localeCompare(b.local_date))
    .map((workout) => {
      const totals = (linksByWorkout.get(workout.id) ?? [])
        .filter((link) => !exerciseId || link.exercise_id === exerciseId)
        .reduce((total, link) => {
          const exercise = exercises.get(link.exercise_id);

          if (
            !exercise ||
            (options.muscle && exercise.muscle_group !== options.muscle)
          ) {
            return total;
          }

          const metrics = METRICS[exerciseKind(exercise)];

          return (setsByLink.get(link.id) ?? []).reduce(
            (subtotal, set) => accumulate(subtotal, metrics(set)),
            total,
          );
        }, emptyTotals());

      return {
        date: workout.local_date,
        ...totals,
        training_days: Number(totals.sets > 0),
      };
    });
}

type OverviewDailyAccumulator = {
  date: string;
  sets: number;
  strength_sets: number;
  cardio_sets: number;
  volume_g: number;
  reps: number;
  distance_m: number;
  duration_seconds: number;
};

type OverviewMuscleAccumulator = {
  muscle_group: string;
  sets: number;
  volume_g: number;
  duration_seconds: number;
  distance_m: number;
  exerciseIds: Set<string>;
};

type OverviewExerciseAccumulator = {
  exercise_id: string;
  dates: Set<string>;
  sets: number;
  volume_g: number;
  max_weight_g: number;
  max_1rm_x40g: number;
  reps: number;
  distance_m: number;
  duration_seconds: number;
  last_date: string;
};

/**
 * 全体分析ビュー向けに、日別活動量・部位別バランス・実施種目ハイライトを集計する。
 * 実施済みかつウォームアップ以外のセットのみを対象とする。
 */
export function buildAnalyticsOverview(
  state: AppState,
  revision: number,
  options: { start?: string; end?: string; muscle?: string } = {},
): AnalyticsOverviewData {
  const start = options.start || '';
  const end = options.end || OPEN_DATE_END;
  const muscle = options.muscle || '';
  const exercisesById = new Map(
    state.exercises.map((exercise) => [exercise.id, exercise]),
  );
  const workoutsById = new Map(
    state.workouts.map((workout) => [workout.id, workout]),
  );
  const setsByLink = groupBy(
    state.sets.filter(isCompletedWorkingSet),
    (set) => set.workout_exercise_id,
  );

  const dailyByDate = new Map<string, OverviewDailyAccumulator>();
  const musclesByName = new Map<string, OverviewMuscleAccumulator>();
  const exercisesByKey = new Map<string, OverviewExerciseAccumulator>();
  const allTimeByExercise = new Map<
    string,
    { last_date: string; dates: Set<string> }
  >();

  for (const link of state.workout_exercises) {
    const workout = workoutsById.get(link.session_id);
    const exercise = exercisesById.get(link.exercise_id);
    const workingSets = setsByLink.get(link.id);

    if (!workout || !exercise || !workingSets || workingSets.length === 0) {
      continue;
    }

    const date = workout.local_date;
    const allTime = allTimeByExercise.get(exercise.id) ?? {
      last_date: date,
      dates: new Set<string>(),
    };

    allTime.dates.add(date);
    if (date > allTime.last_date) {
      allTime.last_date = date;
    }

    allTimeByExercise.set(exercise.id, allTime);

    if (date < start || date > end) {
      continue;
    }

    const kind = exerciseKind(exercise);
    const linkSets = workingSets.length;
    let linkVolumeG = 0;
    let linkMaxWeightG = 0;
    let linkMax1rmX40G = 0;
    let linkReps = 0;
    let linkDistanceM = 0;
    let linkDurationS = 0;

    for (const set of workingSets) {
      if (kind === 'weighted') {
        const weightG = kgToGrams(set.weight_kg ?? 0);
        const setReps = set.reps ?? 0;

        linkVolumeG += weightG * setReps;
        linkMaxWeightG = Math.max(linkMaxWeightG, weightG);
        linkMax1rmX40G = Math.max(
          linkMax1rmX40G,
          weightG * (ONE_RM_DIVISOR + setReps),
        );
        linkReps += setReps;
      } else if (kind === 'cardio') {
        linkDistanceM += toMeters(set.distance_km);
        linkDurationS += set.duration_seconds ?? 0;
      } else {
        linkReps += set.reps ?? 0;
      }
    }

    const muscleEntry = musclesByName.get(exercise.muscle_group) ?? {
      muscle_group: exercise.muscle_group,
      sets: 0,
      volume_g: 0,
      duration_seconds: 0,
      distance_m: 0,
      exerciseIds: new Set<string>(),
    };

    muscleEntry.sets += linkSets;
    muscleEntry.volume_g += linkVolumeG;
    muscleEntry.duration_seconds += linkDurationS;
    muscleEntry.distance_m += linkDistanceM;
    muscleEntry.exerciseIds.add(exercise.id);
    musclesByName.set(exercise.muscle_group, muscleEntry);

    if (muscle && exercise.muscle_group !== muscle) {
      continue;
    }

    const dayEntry = dailyByDate.get(date) ?? {
      date,
      sets: 0,
      strength_sets: 0,
      cardio_sets: 0,
      volume_g: 0,
      reps: 0,
      distance_m: 0,
      duration_seconds: 0,
    };

    dayEntry.sets += linkSets;
    if (kind === 'cardio') {
      dayEntry.cardio_sets += linkSets;
    } else {
      dayEntry.strength_sets += linkSets;
    }

    dayEntry.volume_g += linkVolumeG;
    dayEntry.reps += linkReps;
    dayEntry.distance_m += linkDistanceM;
    dayEntry.duration_seconds += linkDurationS;
    dailyByDate.set(date, dayEntry);

    const exEntry = exercisesByKey.get(exercise.id) ?? {
      exercise_id: exercise.id,
      dates: new Set<string>(),
      sets: 0,
      volume_g: 0,
      max_weight_g: 0,
      max_1rm_x40g: 0,
      reps: 0,
      distance_m: 0,
      duration_seconds: 0,
      last_date: date,
    };

    exEntry.dates.add(date);
    exEntry.sets += linkSets;
    exEntry.volume_g += linkVolumeG;
    exEntry.max_weight_g = Math.max(exEntry.max_weight_g, linkMaxWeightG);
    exEntry.max_1rm_x40g = Math.max(exEntry.max_1rm_x40g, linkMax1rmX40G);
    exEntry.reps += linkReps;
    exEntry.distance_m += linkDistanceM;
    exEntry.duration_seconds += linkDurationS;
    if (date > exEntry.last_date) {
      exEntry.last_date = date;
    }

    exercisesByKey.set(exercise.id, exEntry);
  }

  const daily: AnalyticsDailyPointData[] = [...dailyByDate.values()]
    .sort((a, b) => compareStrings(a.date, b.date))
    .map((row) => ({
      date: row.date,
      sets: row.sets,
      strength_sets: row.strength_sets,
      cardio_sets: row.cardio_sets,
      volume: row.volume_g / GRAMS_PER_KG,
      reps: row.reps,
      distance_km: row.distance_m / METERS_PER_KM,
      duration_seconds: row.duration_seconds,
    }));

  const muscles: AnalyticsMuscleSummaryData[] = [...musclesByName.values()]
    .map((row) => ({
      muscle_group: row.muscle_group,
      sets: row.sets,
      volume: row.volume_g / GRAMS_PER_KG,
      duration_seconds: row.duration_seconds,
      distance_km: row.distance_m / METERS_PER_KM,
      exercise_count: row.exerciseIds.size,
    }))
    .sort(
      (a, b) =>
        b.sets - a.sets || compareStrings(a.muscle_group, b.muscle_group),
    );

  const exercises: AnalyticsExerciseHighlightData[] = [
    ...exercisesByKey.values(),
  ]
    .map((row) => ({
      exercise_id: row.exercise_id,
      days: row.dates.size,
      sets: row.sets,
      volume: row.volume_g / GRAMS_PER_KG,
      max_weight: row.max_weight_g / GRAMS_PER_KG,
      estimated_1rm: row.max_1rm_x40g / ONE_RM_SCALE,
      reps: row.reps,
      distance_km: row.distance_m / METERS_PER_KM,
      duration_seconds: row.duration_seconds,
      last_date: row.last_date,
    }))
    .sort(
      (a, b) =>
        b.sets - a.sets ||
        compareStrings(b.last_date, a.last_date) ||
        compareStrings(a.exercise_id, b.exercise_id),
    );

  const active_exercises: AnalyticsActiveExerciseData[] = [
    ...allTimeByExercise.entries(),
  ]
    .map(([exercise_id, info]) => ({
      exercise_id,
      last_date: info.last_date,
      total_days: info.dates.size,
    }))
    .sort(
      (a, b) =>
        compareStrings(b.last_date, a.last_date) ||
        b.total_days - a.total_days ||
        compareStrings(a.exercise_id, b.exercise_id),
    );

  return {
    revision,
    daily,
    muscles,
    exercises,
    active_exercises,
  };
}

/**
 * 単一種目の日別セッション実績系列を構築する。
 * 完了済みかつウォームアップ以外のセットのみを対象とし、該当セットがない日は除外する。
 */
export function buildExerciseAnalyticsSessions(
  exercise: ExerciseRecord | undefined,
  entries: ReadonlyArray<{
    date: string;
    order_index: number;
    sets: readonly SetData[];
  }>,
): AnalyticsExerciseSessionData[] {
  if (!exercise || entries.length === 0) {
    return [];
  }

  const kind = exerciseKind(exercise);
  const grouped = groupBy(entries, (entry) => entry.date);

  return [...grouped.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .flatMap(([date, dayEntries]) => {
      const orderedSets = [...dayEntries]
        .sort((a, b) => a.order_index - b.order_index)
        .flatMap((entry) =>
          [...entry.sets]
            .filter(isCompletedWorkingSet)
            .sort((a, b) => a.set_index - b.set_index),
        );

      if (orderedSets.length === 0) {
        return [];
      }

      let volumeG = 0;
      let maxWeightG = 0;
      let max1rmX40G = 0;
      let maxReps = 0;
      let totalReps = 0;
      let minAssistanceG: number | null = null;
      let distanceM = 0;
      let durationS = 0;
      let best1rmSet: AnalyticsPerformedSetData | null = null;
      let best1rmWeightG = -1;
      let bestWeightSet: AnalyticsPerformedSetData | null = null;
      let bestWeightReps = -1;

      const performedSets = orderedSets.map((set) => {
        const performed = toPerformedSet(set);

        if (kind === 'weighted') {
          const weightG = kgToGrams(set.weight_kg ?? 0);
          const setReps = set.reps ?? 0;
          const set1rmX40G = weightG * (ONE_RM_DIVISOR + setReps);

          volumeG += weightG * setReps;
          totalReps += setReps;
          maxReps = Math.max(maxReps, setReps);

          if (
            best1rmSet === null ||
            set1rmX40G > max1rmX40G ||
            (set1rmX40G === max1rmX40G && weightG > best1rmWeightG)
          ) {
            max1rmX40G = set1rmX40G;
            best1rmWeightG = weightG;
            best1rmSet = performed;
          }

          if (
            bestWeightSet === null ||
            weightG > maxWeightG ||
            (weightG === maxWeightG && setReps > bestWeightReps)
          ) {
            maxWeightG = weightG;
            bestWeightReps = setReps;
            bestWeightSet = performed;
          }
        } else if (kind === 'cardio') {
          distanceM += toMeters(set.distance_km);
          durationS += set.duration_seconds ?? 0;
        } else {
          const setReps = set.reps ?? 0;

          totalReps += setReps;
          maxReps = Math.max(maxReps, setReps);

          if (kind === 'assisted' && set.assistance_kg !== null) {
            const assistanceG = kgToGrams(set.assistance_kg);

            minAssistanceG =
              minAssistanceG === null
                ? assistanceG
                : Math.min(minAssistanceG, assistanceG);
          }
        }

        return performed;
      });

      return [
        {
          date,
          sets: performedSets.length,
          volume: volumeG / GRAMS_PER_KG,
          max_weight: maxWeightG / GRAMS_PER_KG,
          estimated_1rm: max1rmX40G / ONE_RM_SCALE,
          max_reps: maxReps,
          reps: totalReps,
          min_assistance_kg:
            minAssistanceG === null ? null : minAssistanceG / GRAMS_PER_KG,
          distance_km: distanceM / METERS_PER_KM,
          duration_seconds: durationS,
          best_1rm_set: best1rmSet,
          best_weight_set: bestWeightSet,
          performed_sets: performedSets,
        },
      ];
    });
}

/** AppStateから指定種目の詳細分析データを構築する。 */
export function buildExerciseAnalyticsDetail(
  state: AppState,
  revision: number,
  exerciseId: string,
): AnalyticsExerciseDetailData {
  const exercise = state.exercises.find((item) => item.id === exerciseId);

  if (!exercise) {
    return {
      revision,
      exercise_id: exerciseId,
      sessions: [],
    };
  }

  const workoutsById = new Map(
    state.workouts.map((workout) => [workout.id, workout]),
  );
  const setsByLink = groupBy(state.sets, (set) => set.workout_exercise_id);
  const entries = state.workout_exercises
    .filter((link) => link.exercise_id === exerciseId)
    .flatMap((link) => {
      const workout = workoutsById.get(link.session_id);

      if (!workout) {
        return [];
      }

      return [
        {
          date: workout.local_date,
          order_index: link.order_index,
          sets: setsByLink.get(link.id) ?? [],
        },
      ];
    });

  return {
    revision,
    exercise_id: exerciseId,
    sessions: buildExerciseAnalyticsSessions(exercise, entries),
  };
}
