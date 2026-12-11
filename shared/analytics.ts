import type { AppState, SetData } from './schemas.js';
import { estimated1rm, OPEN_DATE_END } from './domain.js';
import { SET_TYPES } from './setFields.js';
import { exerciseKind } from './exerciseRules.js';
import { hasSetInput } from './recordContent.js';
import { groupBy } from './recordIndex.js';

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
