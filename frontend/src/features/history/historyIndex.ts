import { groupBy } from '../../../../shared/recordIndex';
import type {
  ExerciseRecord,
  HistoryPageData,
  SetData,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from '../../../../shared/schemas';
import { exerciseOccurrences } from '../../lib/exerciseOccurrences';

export const EMPTY_HISTORY_PAGE: HistoryPageData = {
  revision: 0,
  totalRecordedDays: 0,
  dates: [],
  nextCursor: null,
  workouts: [],
  workout_exercises: [],
  sets: [],
  previousByLink: {},
};

export type HistoryExerciseEntry = {
  link: WorkoutExerciseRecord;
  exercise: ExerciseRecord;
  sets: SetData[];
  previous?: { linkId: string; date: string };
  occurrence?: string;
};

export type HistoryDayEntry = {
  workout: WorkoutRecord;
  month: string;
  newMonth: boolean;
  entries: HistoryExerciseEntry[];
};

/**
 * 履歴ページ応答から日別カード描画用の事前結合モデルを組み立てる。
 * 各カードへ生の Map を複数渡す必要をなくし、標準 `React.memo` で安全にメモ化できるようにする。
 */
export function buildHistoryDayEntries(
  page: HistoryPageData,
  exercisesById: ReadonlyMap<string, ExerciseRecord>,
): HistoryDayEntry[] {
  const setsByLink = groupBy(page.sets, (set) => set.workout_exercise_id);

  for (const rows of setsByLink.values()) {
    rows.sort((a, b) => a.set_index - b.set_index);
  }

  const linksByWorkout = groupBy(
    page.workout_exercises,
    (link) => link.session_id,
  );

  for (const rows of linksByWorkout.values()) {
    rows.sort((a, b) => a.order_index - b.order_index);
  }

  return page.workouts.map((workout, index) => {
    const month = workout.local_date.slice(0, 7);
    const newMonth =
      index === 0 || page.workouts[index - 1].local_date.slice(0, 7) !== month;
    const links = linksByWorkout.get(workout.id) ?? [];
    const occurrences = exerciseOccurrences(links);
    const entries: HistoryExerciseEntry[] = [];

    for (const link of links) {
      const exercise = exercisesById.get(link.exercise_id);

      if (!exercise) {
        continue;
      }

      entries.push({
        link,
        exercise,
        sets: setsByLink.get(link.id) ?? [],
        previous: Object.hasOwn(page.previousByLink, link.id)
          ? page.previousByLink[link.id]
          : undefined,
        occurrence: occurrences.get(link.id),
      });
    }

    return { workout, month, newMonth, entries };
  });
}

export function mergeHistoryPage(
  current: HistoryPageData,
  nextPage: HistoryPageData,
): HistoryPageData {
  return {
    revision: nextPage.revision,
    totalRecordedDays: nextPage.totalRecordedDays,
    dates: nextPage.dates,
    nextCursor: nextPage.nextCursor,
    workouts: [...current.workouts, ...nextPage.workouts],
    workout_exercises: [
      ...current.workout_exercises,
      ...nextPage.workout_exercises,
    ],
    sets: [...current.sets, ...nextPage.sets],
    previousByLink: {
      ...current.previousByLink,
      ...nextPage.previousByLink,
    },
  };
}
