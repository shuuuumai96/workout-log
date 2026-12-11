import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../shared/schemas';
import { INCLINE_UNITS, SET_TYPES } from '../../../shared/setFields';
import { DEFAULT_REST_SECONDS } from '../../../shared/domain';
import { identity } from '../lib/identity';

export function freshSet(link: string, index: number): SetData {
  return {
    ...identity(),
    workout_exercise_id: link,
    set_index: index,
    weight_kg: null,
    reps: null,
    assistance_kg: null,
    rir: null,
    set_type: SET_TYPES.NORMAL,
    is_completed: false,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: INCLINE_UNITS.PERCENT,
    notes: '',
  };
}

/** 前回値の転記で引き継ぐ計測値だけを抜き出し、メモや識別子は上書きしない。 */
export function copyableSetValues(source: SetData): Partial<SetData> {
  return {
    weight_kg: source.weight_kg,
    reps: source.reps,
    assistance_kg: source.assistance_kg,
    rir: source.rir,
    set_type: source.set_type,
    duration_seconds: source.duration_seconds,
    distance_km: source.distance_km,
    incline_value: source.incline_value,
    incline_unit: source.incline_unit,
  };
}

export function clonedSet(
  link: string,
  index: number,
  source: SetData,
): SetData {
  return {
    ...source,
    ...identity(),
    workout_exercise_id: link,
    set_index: index,
    is_completed: false,
    notes: '',
  };
}

export function addToDate(
  draft: AppState,
  exercise: ExerciseRecord,
  date: string,
) {
  let session = draft.workouts.find((x) => x.local_date === date);

  if (!session) {
    session = { ...identity(), local_date: date, notes: '' };
    draft.workouts.push(session);
  }

  const sessionId = session.id;
  const lastOrderIndex = draft.workout_exercises.reduce(
    (last, link) =>
      link.session_id === sessionId ? Math.max(last, link.order_index) : last,
    -1,
  );
  const link = {
    ...identity(),
    session_id: sessionId,
    exercise_id: exercise.id,
    order_index: lastOrderIndex + 1,
    rest_seconds: DEFAULT_REST_SECONDS,
    notes: '',
  };

  draft.workout_exercises.push(link);
  draft.sets.push(freshSet(link.id, 0));

  return link.id;
}

/**
 * 指定日の記録で種目を選ぶ。
 * 末尾が同じ種目で未完了セットがあるときだけ既存の枠を開き、それ以外は末尾に新しい枠を追加する。
 */
export function selectExerciseOnDate(
  draft: AppState,
  exercise: ExerciseRecord,
  date: string,
) {
  const session = draft.workouts.find((row) => row.local_date === date);

  if (session) {
    const lastLink = draft.workout_exercises
      .filter((link) => link.session_id === session.id)
      .reduce<AppState['workout_exercises'][number] | undefined>(
        (last, link) =>
          !last || link.order_index >= last.order_index ? link : last,
        undefined,
      );

    if (lastLink?.exercise_id === exercise.id) {
      const sets = draft.sets.filter(
        (set) => set.workout_exercise_id === lastLink.id,
      );

      if (sets.length === 0 || sets.some((set) => !set.is_completed)) {
        return lastLink.id;
      }
    }
  }

  return addToDate(draft, exercise, date);
}
