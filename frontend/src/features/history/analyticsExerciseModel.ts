import {
  formatPace,
  pace,
  SECONDS_PER_MINUTE,
} from '../../../../shared/domain';
import {
  exerciseKind,
  type ExerciseKind,
} from '../../../../shared/exerciseRules';
import type {
  AnalyticsExerciseSessionData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { dateLabel } from '../../lib/dates';
import {
  formatCompactVolume,
  formatDurationClock,
  formatPerformedSetChip,
  integerFormat,
  oneDecimalFormat,
  shortMonthDay,
  twoDecimalFormat,
} from './analyticsFormat';

export type MetricAccent = 'blue' | 'emerald' | 'cyan';

export const ACCENT_TEXT_CLASS: Record<MetricAccent, string> = {
  blue: 'text-primary',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  cyan: 'text-cyan-700 dark:text-cyan-400',
};

export type MetricDescriptor<M extends string = string> = {
  key: M;
  label: string;
  shortLabel: string;
  unit: string;
  accent: MetricAccent;
};

export type ExerciseMetric =
  | 'estimated_1rm'
  | 'max_weight'
  | 'volume'
  | 'max_reps'
  | 'min_assistance_kg'
  | 'reps'
  | 'sets'
  | 'duration_minutes'
  | 'distance_km'
  | 'pace';

const WEIGHTED_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'estimated_1rm',
    label: '推定最大挙上重量（1RM）',
    shortLabel: '推定1RM',
    unit: 'kg',
    accent: 'blue',
  },
  {
    key: 'max_weight',
    label: '最大重量',
    shortLabel: '最大重量',
    unit: 'kg',
    accent: 'blue',
  },
  {
    key: 'volume',
    label: '総負荷量',
    shortLabel: '総負荷量',
    unit: 'kg',
    accent: 'blue',
  },
];

const BODYWEIGHT_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'max_reps',
    label: '最大回数（1セット）',
    shortLabel: '最大回数',
    unit: '回',
    accent: 'emerald',
  },
  {
    key: 'reps',
    label: '合計回数',
    shortLabel: '合計回数',
    unit: '回',
    accent: 'emerald',
  },
  {
    key: 'sets',
    label: 'セット数',
    shortLabel: 'セット数',
    unit: 'セット',
    accent: 'emerald',
  },
];

const ASSISTED_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'max_reps',
    label: '最大回数（1セット）',
    shortLabel: '最大回数',
    unit: '回',
    accent: 'emerald',
  },
  {
    key: 'min_assistance_kg',
    label: '最小補助重量',
    shortLabel: '最小補助',
    unit: 'kg',
    accent: 'emerald',
  },
  {
    key: 'reps',
    label: '合計回数',
    shortLabel: '合計回数',
    unit: '回',
    accent: 'emerald',
  },
];

const CARDIO_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'duration_minutes',
    label: '運動時間',
    shortLabel: '時間',
    unit: '分',
    accent: 'cyan',
  },
  {
    key: 'distance_km',
    label: '走行・移動距離',
    shortLabel: '距離',
    unit: 'km',
    accent: 'cyan',
  },
  {
    key: 'pace',
    label: '平均ペース',
    shortLabel: 'ペース',
    unit: '分/km',
    accent: 'cyan',
  },
];

const EXERCISE_METRICS_STRATEGIES: Record<
  ExerciseKind,
  (
    sessions: readonly AnalyticsExerciseSessionData[],
  ) => ReadonlyArray<MetricDescriptor<ExerciseMetric>>
> = {
  weighted: () => WEIGHTED_METRICS,
  bodyweight: () => BODYWEIGHT_METRICS,
  assisted: (sessions) => {
    const hasAssistance = sessions.some(
      (session) => session.min_assistance_kg !== null,
    );

    return hasAssistance
      ? ASSISTED_METRICS
      : ASSISTED_METRICS.filter((item) => item.key !== 'min_assistance_kg');
  },
  cardio: (sessions) => {
    const hasDistance = sessions.some((session) => session.distance_km > 0);
    const hasPace = sessions.some(
      (session) => session.distance_km > 0 && session.duration_seconds > 0,
    );

    const available: Partial<Record<ExerciseMetric, boolean>> = {
      distance_km: hasDistance,
      pace: hasPace,
    };

    return CARDIO_METRICS.filter((item) => available[item.key] ?? true);
  },
};

/** 種目の種類に応じて意味のある指標一覧だけを返す。 */
export function metricsForExercise(
  exercise: ExerciseRecord,
  sessions: readonly AnalyticsExerciseSessionData[],
): ReadonlyArray<MetricDescriptor<ExerciseMetric>> {
  return EXERCISE_METRICS_STRATEGIES[exerciseKind(exercise)](sessions);
}

export type ExerciseChartPoint = {
  key: string;
  date: string;
  axisLabel: string;
  titleLabel: string;
  value: number;
  formattedValue: string;
  unit: string;
  detailText: string;
  session: AnalyticsExerciseSessionData;
};

type MetricPointReading = {
  value: number;
  formattedValue: string;
  unit: string;
  detailText: string;
};

type ExerciseMetricPointStrategy = (
  session: AnalyticsExerciseSessionData,
  exercise: ExerciseRecord,
) => MetricPointReading | null;

const EXERCISE_METRIC_STRATEGIES: Record<
  ExerciseMetric,
  ExerciseMetricPointStrategy
> = {
  estimated_1rm: (session, exercise) => ({
    value: session.estimated_1rm,
    formattedValue: oneDecimalFormat.format(session.estimated_1rm),
    unit: 'kg',
    detailText: session.best_1rm_set
      ? `ベスト: ${formatPerformedSetChip(session.best_1rm_set, exercise)}`
      : `${session.sets}セット実施`,
  }),
  max_weight: (session, exercise) => ({
    value: session.max_weight,
    formattedValue: twoDecimalFormat.format(session.max_weight),
    unit: 'kg',
    detailText: session.best_weight_set
      ? `ベスト: ${formatPerformedSetChip(session.best_weight_set, exercise)}`
      : `${session.sets}セット実施`,
  }),
  volume: (session) => ({
    value: session.volume,
    formattedValue: integerFormat.format(Math.round(session.volume)),
    unit: 'kg',
    detailText: `${session.sets}セット · 合計${session.reps}回`,
  }),
  max_reps: (session) => ({
    value: session.max_reps,
    formattedValue: integerFormat.format(session.max_reps),
    unit: '回',
    detailText: `${session.sets}セット · 合計${session.reps}回`,
  }),
  min_assistance_kg: (session) => {
    if (session.min_assistance_kg === null) {
      return null;
    }

    return {
      value: session.min_assistance_kg,
      formattedValue: twoDecimalFormat.format(session.min_assistance_kg),
      unit: 'kg',
      detailText: `最大${session.max_reps}回 · ${session.sets}セット`,
    };
  },
  reps: (session) => ({
    value: session.reps,
    formattedValue: integerFormat.format(session.reps),
    unit: '回',
    detailText: `${session.sets}セット実施`,
  }),
  sets: (session) => ({
    value: session.sets,
    formattedValue: integerFormat.format(session.sets),
    unit: 'セット',
    detailText: `合計${session.reps}回`,
  }),
  duration_minutes: (session) => {
    const minutes = session.duration_seconds / SECONDS_PER_MINUTE;

    return {
      value: minutes,
      formattedValue: oneDecimalFormat.format(minutes),
      unit: '分',
      detailText:
        session.distance_km > 0
          ? `${twoDecimalFormat.format(session.distance_km)} km · ${formatDurationClock(session.duration_seconds)}`
          : formatDurationClock(session.duration_seconds),
    };
  },
  distance_km: (session) => {
    if (session.distance_km <= 0) {
      return null;
    }

    const sessionPace = pace(session.distance_km, session.duration_seconds);

    return {
      value: session.distance_km,
      formattedValue: twoDecimalFormat.format(session.distance_km),
      unit: 'km',
      detailText:
        sessionPace === null
          ? formatDurationClock(session.duration_seconds)
          : `${formatDurationClock(session.duration_seconds)} · ${formatPace(sessionPace)}`,
    };
  },
  pace: (session) => {
    const sessionPace = pace(session.distance_km, session.duration_seconds);

    if (sessionPace === null) {
      return null;
    }

    return {
      value: sessionPace,
      formattedValue: formatPace(sessionPace).replace('/km', ''),
      unit: '/km',
      detailText: `${twoDecimalFormat.format(session.distance_km)} km · ${formatDurationClock(session.duration_seconds)}`,
    };
  },
};

export function buildExerciseChartPoints(
  exercise: ExerciseRecord,
  sessions: readonly AnalyticsExerciseSessionData[],
  metric: ExerciseMetric,
): ExerciseChartPoint[] {
  const strategy = EXERCISE_METRIC_STRATEGIES[metric];

  return sessions.flatMap((session) => {
    const reading = strategy(session, exercise);

    if (!reading) {
      return [];
    }

    return [
      {
        key: session.date,
        date: session.date,
        axisLabel: shortMonthDay(session.date),
        titleLabel: dateLabel(session.date),
        ...reading,
        session,
      },
    ];
  });
}

export function isLowerBetterMetric(metric: ExerciseMetric): boolean {
  return metric === 'pace' || metric === 'min_assistance_kg';
}

export type PersonalRecordBadge = {
  label: string;
  value: string;
  unit: string;
  caption: string;
  date: string;
};

type PersonalRecordStrategy = (
  exercise: ExerciseRecord,
  allSessions: readonly AnalyticsExerciseSessionData[],
) => PersonalRecordBadge[];

const PERSONAL_RECORD_STRATEGIES: Record<ExerciseKind, PersonalRecordStrategy> =
  {
    weighted: (exercise, allSessions) => {
      const bestWeight = allSessions.reduce((best, cur) =>
        cur.max_weight > best.max_weight ? cur : best,
      );
      const best1rm = allSessions.reduce((best, cur) =>
        cur.estimated_1rm > best.estimated_1rm ? cur : best,
      );
      const bestVol = allSessions.reduce((best, cur) =>
        cur.volume > best.volume ? cur : best,
      );
      const records: PersonalRecordBadge[] = [];

      if (bestWeight.max_weight > 0) {
        records.push({
          label: '過去最高重量',
          value: twoDecimalFormat.format(bestWeight.max_weight),
          unit: 'kg',
          caption: bestWeight.best_weight_set
            ? `${formatPerformedSetChip(bestWeight.best_weight_set, exercise)} · ${dateLabel(bestWeight.date)}`
            : dateLabel(bestWeight.date),
          date: bestWeight.date,
        });
      }

      if (best1rm.estimated_1rm > 0) {
        records.push({
          label: '最高推定1RM',
          value: oneDecimalFormat.format(best1rm.estimated_1rm),
          unit: 'kg',
          caption: best1rm.best_1rm_set
            ? `${formatPerformedSetChip(best1rm.best_1rm_set, exercise)} · ${dateLabel(best1rm.date)}`
            : dateLabel(best1rm.date),
          date: best1rm.date,
        });
      }

      if (bestVol.volume > 0) {
        const vol = formatCompactVolume(bestVol.volume);

        records.push({
          label: '1日の最大総負荷量',
          value: vol.value,
          unit: vol.unit,
          caption: `${bestVol.sets}セット · ${dateLabel(bestVol.date)}`,
          date: bestVol.date,
        });
      }

      return records;
    },
    assisted: (_exercise, allSessions) => {
      const records: PersonalRecordBadge[] = [];
      const withAssist = allSessions.filter(
        (item) => item.min_assistance_kg !== null,
      );

      if (withAssist.length > 0) {
        const lightest = withAssist.reduce((best, cur) =>
          (cur.min_assistance_kg ?? Infinity) <
          (best.min_assistance_kg ?? Infinity)
            ? cur
            : best,
        );

        records.push({
          label: '最小補助重量',
          value: twoDecimalFormat.format(lightest.min_assistance_kg ?? 0),
          unit: 'kg',
          caption: `最大${lightest.max_reps}回 · ${dateLabel(lightest.date)}`,
          date: lightest.date,
        });
      }

      const bestReps = allSessions.reduce((best, cur) =>
        cur.max_reps > best.max_reps ? cur : best,
      );

      if (bestReps.max_reps > 0) {
        records.push({
          label: '1セット最高回数',
          value: integerFormat.format(bestReps.max_reps),
          unit: '回',
          caption: dateLabel(bestReps.date),
          date: bestReps.date,
        });
      }

      return records;
    },
    bodyweight: (_exercise, allSessions) => {
      const bestSingle = allSessions.reduce((best, cur) =>
        cur.max_reps > best.max_reps ? cur : best,
      );
      const bestDay = allSessions.reduce((best, cur) =>
        cur.reps > best.reps ? cur : best,
      );

      return [
        {
          label: '1セット最高回数',
          value: integerFormat.format(bestSingle.max_reps),
          unit: '回',
          caption: dateLabel(bestSingle.date),
          date: bestSingle.date,
        },
        {
          label: '1日の最多回数',
          value: integerFormat.format(bestDay.reps),
          unit: '回',
          caption: `${bestDay.sets}セット · ${dateLabel(bestDay.date)}`,
          date: bestDay.date,
        },
      ];
    },
    cardio: (_exercise, allSessions) => {
      const records: PersonalRecordBadge[] = [];
      const longestTime = allSessions.reduce((best, cur) =>
        cur.duration_seconds > best.duration_seconds ? cur : best,
      );

      if (longestTime.duration_seconds > 0) {
        records.push({
          label: '最長時間',
          value: formatDurationClock(longestTime.duration_seconds),
          unit: '',
          caption: dateLabel(longestTime.date),
          date: longestTime.date,
        });
      }

      const longestDist = allSessions.reduce((best, cur) =>
        cur.distance_km > best.distance_km ? cur : best,
      );

      if (longestDist.distance_km > 0) {
        records.push({
          label: '最長距離',
          value: twoDecimalFormat.format(longestDist.distance_km),
          unit: 'km',
          caption: dateLabel(longestDist.date),
          date: longestDist.date,
        });
      }

      const withPace = allSessions
        .map((session) => ({
          session,
          paceValue: pace(session.distance_km, session.duration_seconds),
        }))
        .filter(
          (
            entry,
          ): entry is {
            session: AnalyticsExerciseSessionData;
            paceValue: number;
          } => entry.paceValue !== null,
        );

      if (withPace.length > 0) {
        const fastest = withPace.reduce((best, cur) =>
          cur.paceValue < best.paceValue ? cur : best,
        );

        records.push({
          label: 'ベストペース',
          value: formatPace(fastest.paceValue).replace('/km', ''),
          unit: '/km',
          caption: `${twoDecimalFormat.format(fastest.session.distance_km)}km · ${dateLabel(fastest.session.date)}`,
          date: fastest.session.date,
        });
      }

      return records;
    },
  };

/** 全セッションからその種目の自己ベスト（PR）一覧を算出する。 */
export function buildPersonalRecords(
  exercise: ExerciseRecord,
  allSessions: readonly AnalyticsExerciseSessionData[],
): PersonalRecordBadge[] {
  if (allSessions.length === 0) {
    return [];
  }

  return PERSONAL_RECORD_STRATEGIES[exerciseKind(exercise)](
    exercise,
    allSessions,
  );
}

export type ExerciseProgressSummary = {
  latestPoint: ExerciseChartPoint | undefined;
  bestPoint: ExerciseChartPoint | undefined;
  progressDelta: { label: string; improved: boolean } | null;
};

/** 期間内の種目推移から最新値・ベスト値・初回→最新の変化バッジを算出する。 */
export function summarizeExerciseProgress(
  points: readonly ExerciseChartPoint[],
  metric: ExerciseMetric,
  unit: string,
): ExerciseProgressSummary {
  if (points.length === 0) {
    return {
      latestPoint: undefined,
      bestPoint: undefined,
      progressDelta: null,
    };
  }

  const latestPoint = points[points.length - 1];
  const lowerBetter = isLowerBetterMetric(metric);
  const bestPoint = points.reduce((best, cur) =>
    lowerBetter
      ? cur.value < best.value
        ? cur
        : best
      : cur.value > best.value
        ? cur
        : best,
  );

  if (points.length < 2 || metric === 'pace') {
    return { latestPoint, bestPoint, progressDelta: null };
  }

  const rawDiff = latestPoint.value - points[0].value;

  if (Math.abs(rawDiff) < 0.01) {
    return { latestPoint, bestPoint, progressDelta: null };
  }

  const improved = lowerBetter ? rawDiff < 0 : rawDiff > 0;
  const sign = rawDiff > 0 ? '+' : '';

  return {
    latestPoint,
    bestPoint,
    progressDelta: {
      label: `${sign}${oneDecimalFormat.format(rawDiff)} ${unit}`,
      improved,
    },
  };
}
