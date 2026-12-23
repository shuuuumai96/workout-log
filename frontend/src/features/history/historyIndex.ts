import { groupBy } from '../../../../shared/recordIndex';
import type { HistoryPageData } from '../../../../shared/schemas';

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

export type HistoryIndex = {
  linksByWorkout: Map<string, HistoryPageData['workout_exercises']>;
  setsByLink: Map<string, HistoryPageData['sets']>;
  previousByLinkMap: Map<string, { linkId: string; date: string }>;
};

export function buildHistoryIndex(page: HistoryPageData): HistoryIndex {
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

  return {
    linksByWorkout,
    setsByLink,
    previousByLinkMap: new Map(Object.entries(page.previousByLink)),
  };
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
