import { missingSetInput } from '../../shared/exerciseRules.js';
import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../shared/schemas.js';
import { RECORD_KEYS } from '../../shared/state.js';
import { DomainError } from '../errors.js';

function requireValid(valid: boolean, message: string) {
  if (!valid) {
    throw new DomainError(message);
  }
}

const unique = <T>(values: T[]) => new Set(values).size === values.length;
const ids = (rows: { id: string }[]) => rows.map(({ id }) => id);

export function validateRecordIds(state: AppState) {
  requireValid(
    RECORD_KEYS.every((key) => unique(ids(state[key]))),
    'IDが重複しています',
  );
}

export function validateSetExercise(
  set: SetData,
  exercise: ExerciseRecord | undefined,
): asserts exercise is ExerciseRecord {
  if (!exercise) {
    throw new DomainError('セットの参照が不正です');
  }

  const missing = set.is_completed ? missingSetInput(set, exercise) : undefined;

  if (missing) {
    throw new DomainError(missing);
  }
}

const LOCAL_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isValidLocalDate(date: string) {
  const match = LOCAL_DATE_PATTERN.exec(date);

  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1) {
    return false;
  }

  const leap =
    month === 2 && (year % 400 === 0 || (year % 4 === 0 && year % 100 !== 0));

  return day <= DAYS_IN_MONTH[month] + Number(leap);
}

export const hasUniqueDates = (state: Pick<AppState, 'workouts'>) =>
  unique(state.workouts.map((row) => row.local_date));

export function validateState(state: AppState) {
  validateRecordIds(state);

  const exercises = new Map(state.exercises.map((row) => [row.id, row]));
  const workouts = new Set(ids(state.workouts));
  const templates = new Set(ids(state.workout_templates));
  const links = new Map(state.workout_exercises.map((row) => [row.id, row]));
  const dates = state.workouts.map((row) => row.local_date);

  requireValid(hasUniqueDates(state), '同日の記録が重複しています');
  requireValid(dates.every(isValidLocalDate), '日付が不正です');
  requireValid(
    state.workout_exercises.every(
      (row) => workouts.has(row.session_id) && exercises.has(row.exercise_id),
    ),
    '種目またはセッションの参照が不正です',
  );

  for (const set of state.sets) {
    const link = links.get(set.workout_exercise_id);
    const exercise = link && exercises.get(link.exercise_id);

    validateSetExercise(set, exercise);
  }

  requireValid(
    state.template_exercises.every(
      (row) => templates.has(row.template_id) && exercises.has(row.exercise_id),
    ),
    'テンプレートの参照が不正です',
  );
}
