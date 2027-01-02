import type { AppState, HomeOverviewData } from '../../../../shared/schemas';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import {
  computeHomeOverviewFromState,
  OVERVIEW_DAYS,
  RECENT_PERIODS,
} from '../../../../shared/homeOverview';

export { OVERVIEW_DAYS, RECENT_PERIODS };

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

export function formatHomeVolume(kilograms: number) {
  const useTonnes = kilograms >= KILOGRAMS_PER_TONNE;
  const value = useTonnes ? kilograms / KILOGRAMS_PER_TONNE : kilograms;

  return {
    value: useTonnes ? tonneFormat.format(value) : kilogramFormat.format(value),
    unit: useTonnes ? TONNE_UNIT : KILOGRAM_UNIT,
  };
}

export function homeOverview(data: AppState, today: string) {
  const computed = computeHomeOverviewFromState(
    data,
    0,
    today,
    today.slice(0, 7),
  );

  return {
    summaries: computed.recent,
    totals: computed.totals,
    today: computed.today ?? undefined,
    volume: computed.volume,
    cardioSeconds: computed.cardioSeconds,
    week: computed.week,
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
