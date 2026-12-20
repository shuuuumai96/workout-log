import {
  formatPace,
  OPEN_DATE_END,
  pace,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  shiftDate,
} from '../../../../shared/domain';
import { exerciseKind } from '../../../../shared/exerciseRules';
import type {
  AnalyticsDailyPointData,
  AnalyticsExerciseHighlightData,
  AnalyticsExerciseSessionData,
  AnalyticsPerformedSetData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { SET_TYPES } from '../../../../shared/setFields';
import { dateLabel } from '../../lib/dates';
import { notebookWeek } from './notebook';

export type AnalysisPeriod = '1m' | '3m' | '6m' | '1y' | 'all';

export const ANALYSIS_PERIODS: ReadonlyArray<{
  key: AnalysisPeriod;
  label: string;
  days: number | null;
}> = [
  { key: '1m', label: '1か月', days: 30 },
  { key: '3m', label: '3か月', days: 90 },
  { key: '6m', label: '半年', days: 180 },
  { key: '1y', label: '1年', days: 365 },
  { key: 'all', label: 'すべて', days: null },
];

export type OverviewMetric = 'sets' | 'volume' | 'days' | 'cardio';

export type MetricAccent = 'pink' | 'violet' | 'cyan';

export type MetricDescriptor<M extends string = string> = {
  key: M;
  label: string;
  shortLabel: string;
  unit: string;
  accent: MetricAccent;
};

/**
 * ホーム画面と揃えたセマンティック配色:
 * - pink: 活動量・継続（セット数・実施日数・自重/アシスト回数）
 * - violet: 筋力・重量負荷（総負荷量・最大重量・推定1RM）
 * - cyan: 有酸素運動（時間・距離・ペース）
 */
export const OVERVIEW_METRICS: ReadonlyArray<MetricDescriptor<OverviewMetric>> =
  [
    {
      key: 'sets',
      label: '完了セット数',
      shortLabel: 'セット数',
      unit: 'セット',
      accent: 'pink',
    },
    {
      key: 'volume',
      label: '総負荷量',
      shortLabel: '総負荷量',
      unit: 'kg',
      accent: 'violet',
    },
    {
      key: 'days',
      label: 'トレーニング日数',
      shortLabel: '日数',
      unit: '日',
      accent: 'pink',
    },
    {
      key: 'cardio',
      label: '有酸素運動の時間',
      shortLabel: '有酸素',
      unit: '分',
      accent: 'cyan',
    },
  ];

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
    accent: 'violet',
  },
  {
    key: 'max_weight',
    label: '最大重量',
    shortLabel: '最大重量',
    unit: 'kg',
    accent: 'violet',
  },
  {
    key: 'volume',
    label: '総負荷量',
    shortLabel: '総負荷量',
    unit: 'kg',
    accent: 'violet',
  },
];

const BODYWEIGHT_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'max_reps',
    label: '最大回数（1セット）',
    shortLabel: '最大回数',
    unit: '回',
    accent: 'pink',
  },
  {
    key: 'reps',
    label: '合計回数',
    shortLabel: '合計回数',
    unit: '回',
    accent: 'pink',
  },
  {
    key: 'sets',
    label: 'セット数',
    shortLabel: 'セット数',
    unit: 'セット',
    accent: 'pink',
  },
];

const ASSISTED_METRICS: ReadonlyArray<MetricDescriptor<ExerciseMetric>> = [
  {
    key: 'max_reps',
    label: '最大回数（1セット）',
    shortLabel: '最大回数',
    unit: '回',
    accent: 'pink',
  },
  {
    key: 'min_assistance_kg',
    label: '最小補助重量',
    shortLabel: '最小補助',
    unit: 'kg',
    accent: 'pink',
  },
  {
    key: 'reps',
    label: '合計回数',
    shortLabel: '合計回数',
    unit: '回',
    accent: 'pink',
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

const DAILY_SPAN_LIMIT_DAYS = 35;
const WEEKLY_SPAN_LIMIT_DAYS = 185;
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;
const TONNE_THRESHOLD_KG = 10_000;
const KG_PER_TONNE = 1000;

const integerFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 0,
});
const oneDecimalFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 1,
});
const twoDecimalFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: 2,
});

export const formatNumber = (value: number, digits: 0 | 1 | 2 = 1) => {
  if (digits === 0) {
    return integerFormat.format(Math.round(value));
  }

  if (digits === 2) {
    return twoDecimalFormat.format(value);
  }

  return oneDecimalFormat.format(value);
};

export function formatCompactVolume(volumeKg: number): {
  value: string;
  unit: string;
} {
  if (volumeKg >= TONNE_THRESHOLD_KG) {
    return {
      value: twoDecimalFormat.format(volumeKg / KG_PER_TONNE),
      unit: 't',
    };
  }

  return {
    value: oneDecimalFormat.format(volumeKg),
    unit: 'kg',
  };
}

export function formatDurationSummary(totalSeconds: number): string {
  if (totalSeconds <= 0) {
    return '0分';
  }

  const hours = Math.floor(totalSeconds / SECONDS_PER_HOUR);
  const minutes = Math.round(
    (totalSeconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE,
  );

  if (hours > 0) {
    return minutes > 0 ? `${hours}時間${minutes}分` : `${hours}時間`;
  }

  if (totalSeconds < SECONDS_PER_MINUTE) {
    return `${totalSeconds}秒`;
  }

  return `${Math.round(totalSeconds / SECONDS_PER_MINUTE)}分`;
}

export function formatDurationClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const secs = totalSeconds % SECONDS_PER_MINUTE;

  return secs > 0 ? `${mins}分${String(secs).padStart(2, '0')}秒` : `${mins}分`;
}

/** 指定された期間キーと基準日から開始日・終了日を算出する。 */
export function resolvePeriodRange(
  period: AnalysisPeriod,
  today: string,
): { start: string; end: string } {
  const found = ANALYSIS_PERIODS.find((item) => item.key === period);

  if (!found || found.days === null) {
    return { start: '', end: OPEN_DATE_END };
  }

  return {
    start: shiftDate(today, -(found.days - 1)),
    end: today,
  };
}

function dayDiffInclusive(start: string, end: string): number {
  const startMs = new Date(`${start}T12:00:00`).getTime();
  const endMs = new Date(`${end}T12:00:00`).getTime();

  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return 1;
  }

  return Math.round((endMs - startMs) / MS_PER_DAY) + 1;
}

export function shortMonthDay(date: string): string {
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));

  return `${month}/${day}`;
}

export function formatRangeCaption(start: string, end: string): string {
  if (!start || end === OPEN_DATE_END) {
    return '全期間';
  }

  if (start === end) {
    return dateLabel(start);
  }

  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const startYear = Number(start.slice(0, 4));
  const endYear = Number(end.slice(0, 4));
  const startLabel = `${Number(start.slice(5, 7))}月${Number(start.slice(8, 10))}日`;
  const endLabel = `${Number(end.slice(5, 7))}月${Number(end.slice(8, 10))}日`;

  return sameYear
    ? `${startYear}年 ${startLabel}〜${endLabel}`
    : `${startYear}年${startLabel}〜${endYear}年${endLabel}`;
}

export type BucketGranularity = 'day' | 'week' | 'month';

export type OverviewChartBucket = {
  key: string;
  axisLabel: string;
  titleLabel: string;
  singleDate: string | null;
  sets: number;
  volume: number;
  days: number;
  cardio: number;
  distance_km: number;
};

function chooseGranularity(
  period: AnalysisPeriod,
  spanStart: string,
  spanEnd: string,
): BucketGranularity {
  if (period === '1m') {
    return 'day';
  }

  if (period === '3m' || period === '6m') {
    return 'week';
  }

  if (period === '1y') {
    return 'month';
  }

  const spanDays = dayDiffInclusive(spanStart, spanEnd);

  if (spanDays <= DAILY_SPAN_LIMIT_DAYS) {
    return 'day';
  }

  if (spanDays <= WEEKLY_SPAN_LIMIT_DAYS) {
    return 'week';
  }

  return 'month';
}

/**
 * 全体ビューのバーチャート用に、期間の長さに応じて日別・週別・月別バケットへ自動集約する。
 * 空白期間も等間隔で並べることで運動習慣のリズムを直感的に可視化する。
 */
export function buildOverviewBuckets(
  daily: readonly AnalyticsDailyPointData[],
  period: AnalysisPeriod,
  today: string,
): {
  granularity: BucketGranularity;
  rangeCaption: string;
  buckets: OverviewChartBucket[];
} {
  if (daily.length === 0) {
    const range = resolvePeriodRange(period, today);

    return {
      granularity: period === '1m' ? 'day' : period === '1y' ? 'month' : 'week',
      rangeCaption: formatRangeCaption(range.start, range.end),
      buckets: [],
    };
  }

  const range = resolvePeriodRange(period, today);
  const firstRecorded = daily[0].date;
  const lastRecorded = daily[daily.length - 1].date;
  const spanStart = range.start || firstRecorded;
  const spanEnd =
    range.end === OPEN_DATE_END
      ? lastRecorded > today
        ? lastRecorded
        : today
      : lastRecorded > range.end
        ? lastRecorded
        : range.end;
  const granularity = chooseGranularity(period, spanStart, spanEnd);
  const byDate = new Map(daily.map((row) => [row.date, row]));
  const rangeCaption = formatRangeCaption(spanStart, spanEnd);

  if (granularity === 'day') {
    const buckets: OverviewChartBucket[] = [];

    for (
      let cursor = spanStart;
      cursor <= spanEnd;
      cursor = shiftDate(cursor, 1)
    ) {
      const point = byDate.get(cursor);

      buckets.push({
        key: cursor,
        axisLabel: shortMonthDay(cursor),
        titleLabel: dateLabel(cursor),
        singleDate: cursor,
        sets: point?.sets ?? 0,
        volume: point?.volume ?? 0,
        days: point && point.sets > 0 ? 1 : 0,
        cardio: (point?.duration_seconds ?? 0) / SECONDS_PER_MINUTE,
        distance_km: point?.distance_km ?? 0,
      });
    }

    return { granularity, rangeCaption, buckets };
  }

  if (granularity === 'week') {
    const firstWeek = notebookWeek(spanStart);
    const lastWeek = notebookWeek(spanEnd);
    const weekMap = new Map<string, OverviewChartBucket>();

    for (
      let weekStart = firstWeek;
      weekStart <= lastWeek;
      weekStart = shiftDate(weekStart, DAYS_PER_WEEK)
    ) {
      const clippedStart = weekStart < spanStart ? spanStart : weekStart;
      const rawWeekEnd = shiftDate(weekStart, DAYS_PER_WEEK - 1);
      const clippedEnd = rawWeekEnd > spanEnd ? spanEnd : rawWeekEnd;

      weekMap.set(weekStart, {
        key: weekStart,
        axisLabel: shortMonthDay(clippedStart),
        titleLabel: `${shortMonthDay(clippedStart)}〜${shortMonthDay(clippedEnd)}`,
        singleDate: null,
        sets: 0,
        volume: 0,
        days: 0,
        cardio: 0,
        distance_km: 0,
      });
    }

    for (const row of daily) {
      const bucket = weekMap.get(notebookWeek(row.date));

      if (!bucket) {
        continue;
      }

      bucket.sets += row.sets;
      bucket.volume += row.volume;
      bucket.days += row.sets > 0 ? 1 : 0;
      bucket.cardio += row.duration_seconds / SECONDS_PER_MINUTE;
      bucket.distance_km += row.distance_km;
    }

    return {
      granularity,
      rangeCaption,
      buckets: [...weekMap.values()],
    };
  }

  const firstMonth = spanStart.slice(0, 7);
  const lastMonth = spanEnd.slice(0, 7);
  const monthMap = new Map<string, OverviewChartBucket>();
  let [cursorYear, cursorMonth] = firstMonth.split('-').map(Number);
  const [endYear, endMonth] = lastMonth.split('-').map(Number);

  while (
    cursorYear < endYear ||
    (cursorYear === endYear && cursorMonth <= endMonth)
  ) {
    const key = `${cursorYear}-${String(cursorMonth).padStart(2, '0')}`;

    monthMap.set(key, {
      key,
      axisLabel: `${cursorMonth}月`,
      titleLabel: `${cursorYear}年${cursorMonth}月`,
      singleDate: null,
      sets: 0,
      volume: 0,
      days: 0,
      cardio: 0,
      distance_km: 0,
    });
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
  }

  for (const row of daily) {
    const bucket = monthMap.get(row.date.slice(0, 7));

    if (!bucket) {
      continue;
    }

    bucket.sets += row.sets;
    bucket.volume += row.volume;
    bucket.days += row.sets > 0 ? 1 : 0;
    bucket.cardio += row.duration_seconds / SECONDS_PER_MINUTE;
    bucket.distance_km += row.distance_km;
  }

  return {
    granularity,
    rangeCaption,
    buckets: [...monthMap.values()],
  };
}

/** 種目の種類に応じて意味のある指標一覧だけを返す。 */
export function metricsForExercise(
  exercise: ExerciseRecord,
  sessions: readonly AnalyticsExerciseSessionData[],
): ReadonlyArray<MetricDescriptor<ExerciseMetric>> {
  const kind = exerciseKind(exercise);

  if (kind === 'weighted') {
    return WEIGHTED_METRICS;
  }

  if (kind === 'bodyweight') {
    return BODYWEIGHT_METRICS;
  }

  if (kind === 'assisted') {
    const hasAssistance = sessions.some(
      (session) => session.min_assistance_kg !== null,
    );

    return hasAssistance
      ? ASSISTED_METRICS
      : ASSISTED_METRICS.filter((item) => item.key !== 'min_assistance_kg');
  }

  const hasDistance = sessions.some((session) => session.distance_km > 0);
  const hasPace = sessions.some(
    (session) => session.distance_km > 0 && session.duration_seconds > 0,
  );

  return CARDIO_METRICS.filter((item) => {
    if (item.key === 'distance_km') {
      return hasDistance;
    }

    if (item.key === 'pace') {
      return hasPace;
    }

    return true;
  });
}

export function formatPerformedSetChip(
  set: AnalyticsPerformedSetData,
  exercise: ExerciseRecord,
): string {
  const kind = exerciseKind(exercise);
  const dropPrefix = set.set_type === SET_TYPES.DROP ? 'D ' : '';

  if (kind === 'weighted') {
    return `${dropPrefix}${twoDecimalFormat.format(set.weight_kg ?? 0)}kg × ${set.reps ?? 0}`;
  }

  if (kind === 'assisted') {
    const assist =
      set.assistance_kg === null
        ? ''
        : `補助${twoDecimalFormat.format(set.assistance_kg)}kg × `;

    return `${dropPrefix}${assist}${set.reps ?? 0}回`;
  }

  if (kind === 'bodyweight') {
    const added =
      set.weight_kg !== null && set.weight_kg > 0
        ? `+${twoDecimalFormat.format(set.weight_kg)}kg × `
        : '';

    return `${dropPrefix}${added}${set.reps ?? 0}回`;
  }

  const time = formatDurationClock(set.duration_seconds ?? 0);

  if (set.distance_km !== null && set.distance_km > 0) {
    return `${twoDecimalFormat.format(set.distance_km)}km · ${time}`;
  }

  return time;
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

/** 全セッションからその種目の自己ベスト（PR）一覧を算出する。 */
export function buildPersonalRecords(
  exercise: ExerciseRecord,
  allSessions: readonly AnalyticsExerciseSessionData[],
): PersonalRecordBadge[] {
  if (allSessions.length === 0) {
    return [];
  }

  const kind = exerciseKind(exercise);

  if (kind === 'weighted') {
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
  }

  if (kind === 'assisted') {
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
  }

  if (kind === 'bodyweight') {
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
  }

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
}

export function formatExerciseHighlightBadge(
  highlight: AnalyticsExerciseHighlightData,
  exercise: ExerciseRecord,
): string {
  const kind = exerciseKind(exercise);

  if (kind === 'weighted' && highlight.max_weight > 0) {
    return `最高 ${twoDecimalFormat.format(highlight.max_weight)} kg`;
  }

  if (kind === 'cardio') {
    if (highlight.distance_km > 0) {
      return `${twoDecimalFormat.format(highlight.distance_km)} km`;
    }

    return formatDurationSummary(highlight.duration_seconds);
  }

  if (highlight.reps > 0) {
    return `合計 ${integerFormat.format(highlight.reps)} 回`;
  }

  return `${highlight.sets} セット`;
}
