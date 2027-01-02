import { shiftDate } from './domain.js';
import { exerciseKind, type ExerciseKind } from './exerciseRules.js';
import { hasSetInput } from './recordContent.js';
import { groupBy } from './recordIndex.js';
import type {
  AppState,
  ExerciseRecord,
  HomeDaySummaryData,
  HomeOverviewData,
  SetData,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from './schemas.js';
import { SET_TYPES } from './setFields.js';

export const OVERVIEW_DAYS = 7;

export const RECENT_PERIODS = [7, 28] as const;

export const MAX_RECENT_DAYS = Math.max(...RECENT_PERIODS);

export const RECENT_RECORD_LIMIT = 4;

export type HomeDayMetricPoint = {
  date: string;
  volume: number;
  duration_seconds: number;
};

type DayMetrics = { volume: number; duration_seconds: number };

const DAY_METRIC_ACCUMULATORS: Record<
  ExerciseKind,
  (metrics: DayMetrics, set: SetData) => void
> = {
  weighted: (metrics, set) => {
    metrics.volume += (set.weight_kg ?? 0) * (set.reps ?? 0);
  },
  cardio: (metrics, set) => {
    metrics.duration_seconds += set.duration_seconds ?? 0;
  },
  assisted: () => undefined,
  bodyweight: () => undefined,
};

/**
 * 7 日間（`today - 6`〜`today`）のホーム推移グラフ配列を組み立てる。
 * SQLite 側とローカル／下書き側の双方で同じ日付並びと欠損 0 埋め規則を共有する。
 */
export function buildHomeWeekWindow(
  today: string,
  metricsByDate: ReadonlyMap<string, HomeDayMetricPoint>,
): HomeDayMetricPoint[] {
  return Array.from({ length: OVERVIEW_DAYS }, (_, index) => {
    const date = shiftDate(today, index - OVERVIEW_DAYS + 1);
    const metric = metricsByDate.get(date);

    return {
      date,
      volume: metric?.volume ?? 0,
      duration_seconds: metric?.duration_seconds ?? 0,
    };
  });
}

function summarizeSession(
  workout: WorkoutRecord,
  links: WorkoutExerciseRecord[],
  setsByLink: ReadonlyMap<string, SetData[]>,
  exercisesById: ReadonlyMap<string, ExerciseRecord>,
  includeMetrics: boolean,
): { summary: HomeDaySummaryData; metrics: DayMetrics } | null {
  const orderedLinks = [...links].sort((a, b) => a.order_index - b.order_index);
  const names: string[] = [];
  const metrics: DayMetrics = { volume: 0, duration_seconds: 0 };
  let exerciseCount = 0;
  let completed = 0;
  let total = 0;

  for (const link of orderedLinks) {
    const inputSets = (setsByLink.get(link.id) ?? []).filter(hasSetInput);

    if (inputSets.length === 0 && link.notes.trim().length === 0) {
      continue;
    }

    const exercise = exercisesById.get(link.exercise_id);

    if (exercise) {
      names.push(exercise.name);
    }

    const accumulate =
      includeMetrics && exercise
        ? DAY_METRIC_ACCUMULATORS[exerciseKind(exercise)]
        : undefined;

    exerciseCount += 1;
    total += inputSets.length;

    for (const set of inputSets) {
      if (set.is_completed) {
        completed += 1;
        if (accumulate && set.set_type !== SET_TYPES.WARMUP) {
          accumulate(metrics, set);
        }
      }
    }
  }

  if (exerciseCount === 0 && workout.notes.trim().length === 0) {
    return null;
  }

  return {
    summary: {
      date: workout.local_date,
      names,
      exerciseCount,
      completed,
      total,
      notes: workout.notes,
    },
    metrics,
  };
}

/**
 * `AppState` からホーム画面の概況データ（`HomeOverviewData`）を純粋に算出する。
 * SQLite 版（`backend/db/viewQueries.ts`）と完全に同一の境界規則を適用する:
 * - `monthSummaries` は日付昇順
 * - `recent` は `today` 以前を日付降順で最大 `RECENT_RECORD_LIMIT` 件
 * - `totals` は直近 `MAX_RECENT_DAYS` 日（`<= today`）の記録日を昇順で保持（自重・メモのみの 0/0 日も含む）
 * - `muscleLastUsed` は `today` 以前の完了セットが存在する直近実施日
 */
export function computeHomeOverviewFromState(
  state: AppState,
  revision: number,
  today: string,
  month: string,
): HomeOverviewData {
  const recentWindowStart = shiftDate(today, -(MAX_RECENT_DAYS - 1));
  const currentMonthPrefix = today.slice(0, 7);
  const exercisesById = new Map(state.exercises.map((item) => [item.id, item]));
  const linksByWorkout = groupBy(
    state.workout_exercises,
    (item) => item.session_id,
  );
  const setsByLink = groupBy(state.sets, (item) => item.workout_exercise_id);

  const summaries: HomeDaySummaryData[] = [];
  const totals: HomeDayMetricPoint[] = [];
  const totalsByDate = new Map<string, HomeDayMetricPoint>();
  const muscleLastUsed: Record<string, string> = {};
  let completedDaysCount = 0;
  let currentMonthDaysCount = 0;
  let displayedMonthDaysCount = 0;
  let todaySummary: HomeDaySummaryData | null = null;

  for (const workout of state.workouts) {
    const links = linksByWorkout.get(workout.id) ?? [];
    const inRecentWindow =
      workout.local_date >= recentWindowStart && workout.local_date <= today;
    const result = summarizeSession(
      workout,
      links,
      setsByLink,
      exercisesById,
      inRecentWindow,
    );

    if (!result) {
      continue;
    }

    const { summary, metrics } = result;

    summaries.push(summary);
    if (summary.date === today) {
      todaySummary = summary;
    }

    if (summary.completed > 0) {
      completedDaysCount += 1;
      if (summary.date.startsWith(currentMonthPrefix)) {
        currentMonthDaysCount += 1;
      }

      if (summary.date.startsWith(month)) {
        displayedMonthDaysCount += 1;
      }
    }

    if (workout.local_date <= today) {
      for (const link of links) {
        const hasCompleted = (setsByLink.get(link.id) ?? []).some(
          (set) => set.is_completed,
        );

        if (!hasCompleted) {
          continue;
        }

        const muscle = exercisesById.get(link.exercise_id)?.muscle_group;

        if (!muscle) {
          continue;
        }

        const current = muscleLastUsed[muscle];

        if (!current || workout.local_date > current) {
          muscleLastUsed[muscle] = workout.local_date;
        }
      }
    }

    if (inRecentWindow) {
      const point = { date: workout.local_date, ...metrics };

      totals.push(point);
      totalsByDate.set(workout.local_date, point);
    }
  }

  totals.sort((a, b) => a.date.localeCompare(b.date));
  const monthSummaries = summaries
    .filter((item) => item.date.startsWith(month))
    .sort((a, b) => a.date.localeCompare(b.date));
  const recent = summaries
    .filter((item) => item.date <= today)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, RECENT_RECORD_LIMIT);

  return {
    revision,
    completedDaysCount,
    currentMonthDaysCount,
    displayedMonthDaysCount,
    monthSummaries,
    recent,
    today: todaySummary,
    volume: totalsByDate.get(today)?.volume ?? 0,
    cardioSeconds: totalsByDate.get(today)?.duration_seconds ?? 0,
    week: buildHomeWeekWindow(today, totalsByDate),
    totals,
    muscleLastUsed,
  };
}
