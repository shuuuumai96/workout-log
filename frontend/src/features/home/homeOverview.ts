import type {
  AppState,
  HomeOverviewData,
  SetData,
} from '../../../../shared/schemas';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import { exerciseKind } from '../../../../shared/exerciseRules';
import { hasSetInput } from '../../../../shared/recordContent';
import { groupBy } from '../../../../shared/recordIndex';
import { SET_TYPES } from '../../../../shared/setFields';
import { shiftDate } from '../../lib/dates';

export const OVERVIEW_DAYS = 7;

export const RECENT_PERIODS = [7, 28] as const;
const MAX_RECENT_DAYS = Math.max(...RECENT_PERIODS);
const KILOGRAMS_PER_TONNE = 1000;
const LOCALE_JA = 'ja-JP';
const TONNE_UNIT = 't';
const KILOGRAM_UNIT = 'kg';
const TONNE_FRACTION_DIGITS = 2;
const KILOGRAM_FRACTION_DIGITS = 1;
const PAD_LENGTH = 2;
const PAD_CHAR = '0';

const tonneFormat = new Intl.NumberFormat(LOCALE_JA, {
  maximumFractionDigits: TONNE_FRACTION_DIGITS,
});
const kilogramFormat = new Intl.NumberFormat(LOCALE_JA, {
  maximumFractionDigits: KILOGRAM_FRACTION_DIGITS,
});

type DayMetrics = { volume: number; duration_seconds: number };

const DAY_METRIC_ACCUMULATORS: Record<
  ReturnType<typeof exerciseKind>,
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

export function formatHomeVolume(kilograms: number) {
  const useTonnes = kilograms >= KILOGRAMS_PER_TONNE;
  const value = useTonnes ? kilograms / KILOGRAMS_PER_TONNE : kilograms;

  return {
    value: useTonnes ? tonneFormat.format(value) : kilogramFormat.format(value),
    unit: useTonnes ? TONNE_UNIT : KILOGRAM_UNIT,
  };
}

export function homeOverview(data: AppState, today: string) {
  const recentWindowStart = shiftDate(today, -(MAX_RECENT_DAYS - 1));
  const exercises = new Map(
    data.exercises.map((exercise) => [exercise.id, exercise]),
  );
  const setsByLink = groupBy(
    data.sets.filter(hasSetInput),
    (set) => set.workout_exercise_id,
  );
  const linksByWorkout = groupBy(
    data.workout_exercises.filter(
      (link) => link.notes.trim() || setsByLink.has(link.id),
    ),
    (link) => link.session_id,
  );
  const summaries: {
    date: string;
    names: string[];
    exerciseCount: number;
    completed: number;
    total: number;
    notes: string;
  }[] = [];
  const totals: { date: string; volume: number; duration_seconds: number }[] =
    [];
  const totalsByDate = new Map<string, DayMetrics>();
  let todaySummary: (typeof summaries)[number] | undefined;

  for (const workout of data.workouts) {
    const links = linksByWorkout.get(workout.id) ?? [];

    if (!links.length && !workout.notes.trim()) {
      continue;
    }

    links.sort((first, second) => first.order_index - second.order_index);
    const inRecentWindow =
      workout.local_date >= recentWindowStart && workout.local_date <= today;
    const dayMetrics: DayMetrics = { volume: 0, duration_seconds: 0 };
    const names: string[] = [];
    let completed = 0;
    let total = 0;

    for (const link of links) {
      const exercise = exercises.get(link.exercise_id);

      if (exercise) {
        names.push(exercise.name);
      }

      const accumulate = exercise
        ? DAY_METRIC_ACCUMULATORS[exerciseKind(exercise)]
        : undefined;
      const sets = setsByLink.get(link.id);

      if (!sets) {
        continue;
      }

      total += sets.length;
      for (const set of sets) {
        if (set.is_completed) {
          completed++;
          if (
            inRecentWindow &&
            accumulate &&
            set.set_type !== SET_TYPES.WARMUP
          ) {
            accumulate(dayMetrics, set);
          }
        }
      }
    }

    const summary = {
      date: workout.local_date,
      names,
      exerciseCount: links.length,
      completed,
      total,
      notes: workout.notes,
    };

    summaries.push(summary);
    if (workout.local_date === today) {
      todaySummary = summary;
    }

    if (inRecentWindow) {
      totals.push({ date: workout.local_date, ...dayMetrics });
      totalsByDate.set(workout.local_date, dayMetrics);
    }
  }

  const week = Array.from({ length: OVERVIEW_DAYS }, (_, index) => {
    const date = shiftDate(today, index - OVERVIEW_DAYS + 1);
    const row = totalsByDate.get(date);

    return {
      date,
      volume: row?.volume ?? 0,
      duration_seconds: row?.duration_seconds ?? 0,
    };
  });

  return {
    summaries,
    totals,
    today: todaySummary,
    volume: totalsByDate.get(today)?.volume ?? 0,
    cardioSeconds: totalsByDate.get(today)?.duration_seconds ?? 0,
    week,
  };
}

export function durationLabel(seconds: number) {
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(seconds % SECONDS_PER_MINUTE).padStart(PAD_LENGTH, PAD_CHAR)}`;
}

/**
 * 未保存の下書きがある当日分だけを作業データから再集計し、サーバー取得済みのホーム概要へ上書き合成する。
 */
export function overlayTodayDraft(
  serverOverview: HomeOverviewData,
  workingData: AppState,
  today: string,
): HomeOverviewData {
  const hasLocalToday = workingData.workouts.some(
    (row) => row.local_date === today,
  );

  if (!hasLocalToday) {
    return serverOverview;
  }

  const local = homeOverview(workingData, today);
  const localToday = local.today ?? null;
  const week = serverOverview.week.map((point) =>
    point.date === today
      ? {
          date: today,
          volume: local.volume,
          duration_seconds: local.cardioSeconds,
        }
      : point,
  );
  const otherTotals = serverOverview.totals.filter(
    (point) => point.date !== today,
  );
  const totals = localToday
    ? [
        ...otherTotals,
        {
          date: today,
          volume: local.volume,
          duration_seconds: local.cardioSeconds,
        },
      ]
    : otherTotals;

  const muscleLastUsed = { ...serverOverview.muscleLastUsed };
  const todayWorkout = workingData.workouts.find(
    (row) => row.local_date === today,
  );
  const exercisesById = new Map(
    workingData.exercises.map((exercise) => [exercise.id, exercise]),
  );
  const completedLinkIds = new Set(
    workingData.sets
      .filter((set) => set.is_completed)
      .map((set) => set.workout_exercise_id),
  );
  const todayCompletedMuscles = new Set<string>();

  if (todayWorkout) {
    for (const link of workingData.workout_exercises) {
      if (
        link.session_id === todayWorkout.id &&
        completedLinkIds.has(link.id)
      ) {
        const muscle = exercisesById.get(link.exercise_id)?.muscle_group;

        if (muscle) {
          todayCompletedMuscles.add(muscle);
          muscleLastUsed[muscle] = today;
        }
      }
    }
  }

  // 当日下書きで完了セットを取り消した部位は、サーバー値に today が残らないよう過去日から巻き戻す
  const workoutsById = new Map(
    workingData.workouts.map((workout) => [workout.id, workout]),
  );

  for (const [muscle, lastDate] of Object.entries(muscleLastUsed)) {
    if (lastDate !== today || todayCompletedMuscles.has(muscle)) {
      continue;
    }

    let fallbackDate = '';

    for (const link of workingData.workout_exercises) {
      if (!completedLinkIds.has(link.id)) {
        continue;
      }

      if (exercisesById.get(link.exercise_id)?.muscle_group !== muscle) {
        continue;
      }

      const date = workoutsById.get(link.session_id)?.local_date;

      if (date && date < today && date > fallbackDate) {
        fallbackDate = date;
      }
    }

    if (fallbackDate) {
      muscleLastUsed[muscle] = fallbackDate;
    } else {
      delete muscleLastUsed[muscle];
    }
  }

  return {
    ...serverOverview,
    today: localToday,
    volume: local.volume,
    cardioSeconds: local.cardioSeconds,
    week,
    totals,
    muscleLastUsed,
  };
}

export type HomeOverview = ReturnType<typeof homeOverview>;
