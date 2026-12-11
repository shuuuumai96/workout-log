import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../../shared/schemas';
import { INCLINE_UNITS } from '../../../../shared/setFields';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { exerciseKind } from '../../../../shared/exerciseRules';
import { groupBy } from '../../../../shared/recordIndex';
import { shiftDate } from '../../lib/dates';

const DAYS_PER_WEEK = 7;
const NOTEBOOK_FRACTION_DIGITS = 3;
const numberFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: NOTEBOOK_FRACTION_DIGITS,
});

type PreviousNote = { linkId: string; date: string };

export function indexGroupedNotebook(
  workouts: AppState['workouts'],
  linksByWorkout: Map<string, AppState['workout_exercises']>,
  setsByLink: Map<string, AppState['sets']>,
) {
  const previousByLink = new Map<string, PreviousNote>();
  const lastByExercise = new Map<string, PreviousNote>();

  for (const sets of setsByLink.values()) {
    sets.sort((a, b) => a.set_index - b.set_index);
  }

  for (let index = workouts.length - 1; index >= 0; index--) {
    const workout = workouts[index];
    const links = linksByWorkout.get(workout.id) ?? [];

    for (const link of links) {
      const previous = lastByExercise.get(link.exercise_id);

      if (previous) {
        previousByLink.set(link.id, previous);
      }
    }

    // 同日に同じ種目が複数あるときは、元の配列で最初のリンクを前回として使う。
    for (let linkIndex = links.length - 1; linkIndex >= 0; linkIndex--) {
      const link = links[linkIndex];

      lastByExercise.set(link.exercise_id, {
        linkId: link.id,
        date: workout.local_date,
      });
    }

    links.sort((a, b) => a.order_index - b.order_index);
  }

  return { linksByWorkout, setsByLink, previousByLink };
}

export function indexNotebook(
  workouts: AppState['workouts'],
  matchingLinks: AppState['workout_exercises'],
  matchingSets: AppState['sets'],
) {
  const setsByLink = groupBy(matchingSets, (set) => set.workout_exercise_id);
  const linksByWorkout = groupBy(
    matchingLinks.filter(
      (link) => link.notes.trim() || setsByLink.has(link.id),
    ),
    (link) => link.session_id,
  );

  return indexGroupedNotebook(workouts, linksByWorkout, setsByLink);
}

/** ノートの日付索引は月曜始まり。日付だけの値をUTCへ変換しない。 */
export function notebookWeek(date: string) {
  const weekday = new Date(`${date}T12:00:00`).getDay();

  return shiftDate(date, -(weekday + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK);
}

const number = (value: number | null) =>
  value === null ? '—' : numberFormat.format(value);
const reps = (set: SetData) => `${number(set.reps)}回`;

function cardioLabel(set: SetData) {
  const seconds = set.duration_seconds;
  const time =
    seconds === null
      ? '—'
      : `${Math.floor(seconds / SECONDS_PER_MINUTE)}分${seconds % SECONDS_PER_MINUTE}秒`;
  const incline =
    set.incline_value === null
      ? ''
      : ` · 傾斜${number(set.incline_value)}${set.incline_unit === INCLINE_UNITS.PERCENT ? INCLINE_UNITS.PERCENT : '°'}`;

  return `${number(set.distance_km)} km · ${time}${incline}`;
}

const SET_LABELS = {
  weighted: (set) => `${number(set.weight_kg)} kg × ${reps(set)}`,
  assisted: (set) => `補助 ${number(set.assistance_kg)} kg × ${reps(set)}`,
  bodyweight: (set) =>
    `${reps(set)}${set.weight_kg === null ? '' : ` · 加重 ${number(set.weight_kg)} kg`}`,
  cardio: cardioLabel,
} satisfies Record<ReturnType<typeof exerciseKind>, (set: SetData) => string>;

export function notebookSet(set: SetData, exercise: ExerciseRecord) {
  return SET_LABELS[exerciseKind(exercise)](set);
}
