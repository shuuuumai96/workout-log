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
  ONE_RM_DIVISOR,
  OPEN_DATE_END,
} from './domain.js';
import { SET_TYPES } from './setFields.js';
import { exerciseKind, type ExerciseKind } from './exerciseRules.js';
import { hasSetInput } from './recordContent.js';
import { groupBy } from './recordIndex.js';

const ONE_RM_SCALE = GRAMS_PER_KG * ONE_RM_DIVISOR;

type LinkMetricAccumulator = {
  volumeG: number;
  maxWeightG: number;
  max1rmX40G: number;
  reps: number;
  distanceM: number;
  durationS: number;
};

const OVERVIEW_LINK_ACCUMULATORS: Record<
  ExerciseKind,
  (acc: LinkMetricAccumulator, set: SetData) => void
> = {
  weighted: (acc, set) => {
    const weightG = kgToGrams(set.weight_kg ?? 0);
    const setReps = set.reps ?? 0;

    acc.volumeG += weightG * setReps;
    acc.maxWeightG = Math.max(acc.maxWeightG, weightG);
    acc.max1rmX40G = Math.max(
      acc.max1rmX40G,
      weightG * (ONE_RM_DIVISOR + setReps),
    );
    acc.reps += setReps;
  },
  cardio: (acc, set) => {
    acc.distanceM += toMeters(set.distance_km);
    acc.durationS += set.duration_seconds ?? 0;
  },
  bodyweight: (acc, set) => {
    acc.reps += set.reps ?? 0;
  },
  assisted: (acc, set) => {
    acc.reps += set.reps ?? 0;
  },
};

type SessionMetricAccumulator = {
  volumeG: number;
  maxWeightG: number;
  max1rmX40G: number;
  maxReps: number;
  totalReps: number;
  minAssistanceG: number | null;
  distanceM: number;
  durationS: number;
  best1rmSet: AnalyticsPerformedSetData | null;
  best1rmWeightG: number;
  bestWeightSet: AnalyticsPerformedSetData | null;
  bestWeightReps: number;
};

const accumulateReps = (acc: SessionMetricAccumulator, set: SetData) => {
  const setReps = set.reps ?? 0;

  acc.totalReps += setReps;
  acc.maxReps = Math.max(acc.maxReps, setReps);
};

const SESSION_SET_ACCUMULATORS: Record<
  ExerciseKind,
  (
    acc: SessionMetricAccumulator,
    set: SetData,
    performed: AnalyticsPerformedSetData,
  ) => void
> = {
  weighted: (acc, set, performed) => {
    const weightG = kgToGrams(set.weight_kg ?? 0);
    const setReps = set.reps ?? 0;
    const set1rmX40G = weightG * (ONE_RM_DIVISOR + setReps);

    acc.volumeG += weightG * setReps;
    acc.totalReps += setReps;
    acc.maxReps = Math.max(acc.maxReps, setReps);

    if (
      acc.best1rmSet === null ||
      set1rmX40G > acc.max1rmX40G ||
      (set1rmX40G === acc.max1rmX40G && weightG > acc.best1rmWeightG)
    ) {
      acc.max1rmX40G = set1rmX40G;
      acc.best1rmWeightG = weightG;
      acc.best1rmSet = performed;
    }

    if (
      acc.bestWeightSet === null ||
      weightG > acc.maxWeightG ||
      (weightG === acc.maxWeightG && setReps > acc.bestWeightReps)
    ) {
      acc.maxWeightG = weightG;
      acc.bestWeightReps = setReps;
      acc.bestWeightSet = performed;
    }
  },
  cardio: (acc, set) => {
    acc.distanceM += toMeters(set.distance_km);
    acc.durationS += set.duration_seconds ?? 0;
  },
  bodyweight: accumulateReps,
  assisted: (acc, set) => {
    accumulateReps(acc, set);
    if (set.assistance_kg !== null) {
      const assistanceG = kgToGrams(set.assistance_kg);

      acc.minAssistanceG =
        acc.minAssistanceG === null
          ? assistanceG
          : Math.min(acc.minAssistanceG, assistanceG);
    }
  },
};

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

export type AnalyticsOverviewExerciseMeta = {
  id: string;
  muscle_group: string;
  tracking_type: ExerciseRecord['tracking_type'];
};

export type AnalyticsOverviewMetricRow = {
  local_date: string;
  exercise_id: string;
  sets: number;
  volume_g: number;
  max_weight_g: number | null;
  max_1rm_x40g: number;
  reps: number;
  distance_m: number;
  duration_s: number;
};

export type AnalyticsOverviewSourceInput = {
  revision: number;
  active_exercises: AnalyticsActiveExerciseData[];
  exercise_meta: AnalyticsOverviewExerciseMeta[];
  /** `local_date` 昇順のリンク日次集計行。 */
  metric_rows: AnalyticsOverviewMetricRow[];
};

/**
 * 正規化済みのリンク日次集計行から分析全体ビュー（`AnalyticsOverviewData`）を算出する。
 * SQLite 版（`AnalyticsService.overview`）とローカル／デモ版（`buildAnalyticsOverview`）で
 * 同一の単位換算・部位バランス保持・タイブレーク並び順を共有する。
 */
export function reduceAnalyticsOverview(
  source: AnalyticsOverviewSourceInput,
  options: { muscle?: string } = {},
): AnalyticsOverviewData {
  const muscle = options.muscle || '';
  const exerciseMeta = new Map(
    source.exercise_meta.map((row) => [row.id, row]),
  );
  const active_exercises = [...source.active_exercises].sort(
    (a, b) =>
      compareStrings(b.last_date, a.last_date) ||
      b.total_days - a.total_days ||
      compareStrings(a.exercise_id, b.exercise_id),
  );

  const muscleAcc = new Map<string, OverviewMuscleAccumulator>();
  const dailyAcc: OverviewDailyAccumulator[] = [];
  let currentDaily: OverviewDailyAccumulator | undefined;
  const exerciseAcc = new Map<string, OverviewExerciseAccumulator>();

  for (const row of source.metric_rows) {
    const meta = exerciseMeta.get(row.exercise_id);

    if (!meta) {
      continue;
    }

    let muscleEntry = muscleAcc.get(meta.muscle_group);

    if (!muscleEntry) {
      muscleEntry = {
        muscle_group: meta.muscle_group,
        sets: 0,
        volume_g: 0,
        duration_seconds: 0,
        distance_m: 0,
        exerciseIds: new Set<string>(),
      };
      muscleAcc.set(meta.muscle_group, muscleEntry);
    }

    muscleEntry.sets += row.sets;
    muscleEntry.volume_g += row.volume_g;
    muscleEntry.duration_seconds += row.duration_s;
    muscleEntry.distance_m += row.distance_m;
    muscleEntry.exerciseIds.add(row.exercise_id);

    if (muscle && meta.muscle_group !== muscle) {
      continue;
    }

    if (!currentDaily || currentDaily.date !== row.local_date) {
      currentDaily = {
        date: row.local_date,
        sets: 0,
        strength_sets: 0,
        cardio_sets: 0,
        volume_g: 0,
        reps: 0,
        distance_m: 0,
        duration_seconds: 0,
      };
      dailyAcc.push(currentDaily);
    }

    currentDaily.sets += row.sets;
    if (meta.tracking_type === 'cardio') {
      currentDaily.cardio_sets += row.sets;
    } else {
      currentDaily.strength_sets += row.sets;
    }

    currentDaily.volume_g += row.volume_g;
    currentDaily.reps += row.reps;
    currentDaily.distance_m += row.distance_m;
    currentDaily.duration_seconds += row.duration_s;

    let exEntry = exerciseAcc.get(row.exercise_id);

    if (!exEntry) {
      exEntry = {
        exercise_id: row.exercise_id,
        dates: new Set<string>([row.local_date]),
        sets: row.sets,
        volume_g: row.volume_g,
        max_weight_g: row.max_weight_g ?? 0,
        max_1rm_x40g: row.max_1rm_x40g,
        reps: row.reps,
        distance_m: row.distance_m,
        duration_seconds: row.duration_s,
        last_date: row.local_date,
      };
      exerciseAcc.set(row.exercise_id, exEntry);
    } else {
      exEntry.dates.add(row.local_date);
      if (row.local_date > exEntry.last_date) {
        exEntry.last_date = row.local_date;
      }

      exEntry.sets += row.sets;
      exEntry.volume_g += row.volume_g;
      if (
        row.max_weight_g !== null &&
        row.max_weight_g > exEntry.max_weight_g
      ) {
        exEntry.max_weight_g = row.max_weight_g;
      }

      if (row.max_1rm_x40g > exEntry.max_1rm_x40g) {
        exEntry.max_1rm_x40g = row.max_1rm_x40g;
      }

      exEntry.reps += row.reps;
      exEntry.distance_m += row.distance_m;
      exEntry.duration_seconds += row.duration_s;
    }
  }

  const daily: AnalyticsDailyPointData[] = dailyAcc.map((row) => ({
    date: row.date,
    sets: row.sets,
    strength_sets: row.strength_sets,
    cardio_sets: row.cardio_sets,
    volume: row.volume_g / GRAMS_PER_KG,
    reps: row.reps,
    distance_km: row.distance_m / METERS_PER_KM,
    duration_seconds: row.duration_seconds,
  }));

  const muscles: AnalyticsMuscleSummaryData[] = [...muscleAcc.values()]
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

  const exercises: AnalyticsExerciseHighlightData[] = [...exerciseAcc.values()]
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

  return {
    revision: source.revision,
    daily,
    muscles,
    exercises,
    active_exercises,
  };
}

/**
 * 期間内の全種目サマリー・部位別内訳・日別推移を `AppState` から算出する。
 * `reduceAnalyticsOverview` へ委譲し、SQLite 版と完全一致する結果を返す。
 */
export function buildAnalyticsOverview(
  state: AppState,
  revision: number,
  options: { start?: string; end?: string; muscle?: string } = {},
): AnalyticsOverviewData {
  const start = options.start || '';
  const end = options.end || OPEN_DATE_END;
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
  const allTimeByExercise = new Map<
    string,
    { last_date: string; dates: Set<string> }
  >();
  const metric_rows: AnalyticsOverviewMetricRow[] = [];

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
    const linkMetrics: LinkMetricAccumulator = {
      volumeG: 0,
      maxWeightG: 0,
      max1rmX40G: 0,
      reps: 0,
      distanceM: 0,
      durationS: 0,
    };
    const accumulateLinkSet = OVERVIEW_LINK_ACCUMULATORS[kind];

    for (const set of workingSets) {
      accumulateLinkSet(linkMetrics, set);
    }

    metric_rows.push({
      local_date: date,
      exercise_id: exercise.id,
      sets: workingSets.length,
      volume_g: linkMetrics.volumeG,
      max_weight_g: linkMetrics.maxWeightG,
      max_1rm_x40g: linkMetrics.max1rmX40G,
      reps: linkMetrics.reps,
      distance_m: linkMetrics.distanceM,
      duration_s: linkMetrics.durationS,
    });
  }

  metric_rows.sort((a, b) => compareStrings(a.local_date, b.local_date));

  const active_exercises: AnalyticsActiveExerciseData[] = [
    ...allTimeByExercise.entries(),
  ].map(([exercise_id, info]) => ({
    exercise_id,
    last_date: info.last_date,
    total_days: info.dates.size,
  }));

  return reduceAnalyticsOverview(
    {
      revision,
      active_exercises,
      exercise_meta: state.exercises.map((exercise) => ({
        id: exercise.id,
        muscle_group: exercise.muscle_group,
        tracking_type: exercise.tracking_type,
      })),
      metric_rows,
    },
    { muscle: options.muscle },
  );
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

      const acc: SessionMetricAccumulator = {
        volumeG: 0,
        maxWeightG: 0,
        max1rmX40G: 0,
        maxReps: 0,
        totalReps: 0,
        minAssistanceG: null,
        distanceM: 0,
        durationS: 0,
        best1rmSet: null,
        best1rmWeightG: -1,
        bestWeightSet: null,
        bestWeightReps: -1,
      };
      const accumulateSessionSet = SESSION_SET_ACCUMULATORS[kind];
      const performedSets = orderedSets.map((set) => {
        const performed = toPerformedSet(set);

        accumulateSessionSet(acc, set, performed);

        return performed;
      });

      return [
        {
          date,
          sets: performedSets.length,
          volume: acc.volumeG / GRAMS_PER_KG,
          max_weight: acc.maxWeightG / GRAMS_PER_KG,
          estimated_1rm: acc.max1rmX40G / ONE_RM_SCALE,
          max_reps: acc.maxReps,
          reps: acc.totalReps,
          min_assistance_kg:
            acc.minAssistanceG === null
              ? null
              : acc.minAssistanceG / GRAMS_PER_KG,
          distance_km: acc.distanceM / METERS_PER_KM,
          duration_seconds: acc.durationS,
          best_1rm_set: acc.best1rmSet,
          best_weight_set: acc.bestWeightSet,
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
