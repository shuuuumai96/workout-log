import {
  OPEN_DATE_END,
  SECONDS_PER_MINUTE,
  shiftDate,
} from '../../../../shared/domain';
import type {
  AnalyticsActiveExerciseData,
  AnalyticsDailyPointData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { dateLabel } from '../../lib/dates';
import { DEFAULT_ANALYSIS_PERIOD_DAYS } from '../../lib/earlyFetch';
import type { MetricDescriptor } from './analyticsExerciseModel';
import {
  formatCompactVolume,
  formatNumber,
  formatRangeCaption,
  shortMonthDay,
} from './analyticsFormat';
import { notebookWeek } from './notebook';

export {
  ACCENT_TEXT_CLASS,
  buildExerciseChartPoints,
  buildPersonalRecords,
  isLowerBetterMetric,
  metricsForExercise,
  summarizeExerciseProgress,
  type ExerciseChartPoint,
  type ExerciseMetric,
  type ExerciseProgressSummary,
  type MetricAccent,
  type MetricDescriptor,
  type PersonalRecordBadge,
} from './analyticsExerciseModel';

export {
  formatCompactVolume,
  formatDurationClock,
  formatDurationSummary,
  formatExerciseHighlightBadge,
  formatNumber,
  formatPerformedSetChip,
  formatRangeCaption,
  shortMonthDay,
} from './analyticsFormat';

export type AnalysisPeriod = '1m' | '3m' | '6m' | '1y' | 'all';

export const ANALYSIS_PERIODS: ReadonlyArray<{
  key: AnalysisPeriod;
  label: string;
  days: number | null;
}> = [
  { key: '1m', label: '1か月', days: 30 },
  { key: '3m', label: '3か月', days: DEFAULT_ANALYSIS_PERIOD_DAYS },
  { key: '6m', label: '半年', days: 180 },
  { key: '1y', label: '1年', days: 365 },
  { key: 'all', label: 'すべて', days: null },
];

export type OverviewMetric = 'sets' | 'volume' | 'days' | 'cardio';

/**
 * ホーム画面と揃えたセマンティック配色:
 * - blue: 筋力・重量負荷（総負荷量・最大重量・推定1RM）
 * - emerald: 継続・活動量（セット数・実施日数・自重/アシスト回数）
 * - cyan: 有酸素運動（時間・距離・ペース）
 */
export const OVERVIEW_METRICS: ReadonlyArray<MetricDescriptor<OverviewMetric>> =
  [
    {
      key: 'sets',
      label: '完了セット数',
      shortLabel: 'セット数',
      unit: 'セット',
      accent: 'emerald',
    },
    {
      key: 'volume',
      label: '総負荷量',
      shortLabel: '総負荷量',
      unit: 'kg',
      accent: 'blue',
    },
    {
      key: 'days',
      label: 'トレーニング日数',
      shortLabel: '日数',
      unit: '日',
      accent: 'emerald',
    },
    {
      key: 'cardio',
      label: '有酸素運動の時間',
      shortLabel: '有酸素',
      unit: '分',
      accent: 'cyan',
    },
  ];

const DAILY_SPAN_LIMIT_DAYS = 35;
const WEEKLY_SPAN_LIMIT_DAYS = 185;
const DAYS_PER_WEEK = 7;
const MS_PER_DAY = 86_400_000;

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

const FIXED_GRANULARITY_BY_PERIOD: Partial<
  Record<AnalysisPeriod, BucketGranularity>
> = {
  '1m': 'day',
  '3m': 'week',
  '6m': 'week',
  '1y': 'month',
};

function chooseGranularity(
  period: AnalysisPeriod,
  spanStart: string,
  spanEnd: string,
): BucketGranularity {
  const fixed = FIXED_GRANULARITY_BY_PERIOD[period];

  if (fixed) {
    return fixed;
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

function accumulateDailyRow(
  bucket: OverviewChartBucket,
  row: AnalyticsDailyPointData,
) {
  bucket.sets += row.sets;
  bucket.volume += row.volume;
  bucket.days += row.sets > 0 ? 1 : 0;
  bucket.cardio += row.duration_seconds / SECONDS_PER_MINUTE;
  bucket.distance_km += row.distance_km;
}

type OverviewBucketBuilder = (
  daily: readonly AnalyticsDailyPointData[],
  spanStart: string,
  spanEnd: string,
) => OverviewChartBucket[];

const OVERVIEW_BUCKET_BUILDERS: Record<
  BucketGranularity,
  OverviewBucketBuilder
> = {
  day: (daily, spanStart, spanEnd) => {
    const byDate = new Map(daily.map((row) => [row.date, row]));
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

    return buckets;
  },
  week: (daily, spanStart, spanEnd) => {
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

      if (bucket) {
        accumulateDailyRow(bucket, row);
      }
    }

    return [...weekMap.values()];
  },
  month: (daily, spanStart, spanEnd) => {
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

      if (bucket) {
        accumulateDailyRow(bucket, row);
      }
    }

    return [...monthMap.values()];
  },
};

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
      granularity: FIXED_GRANULARITY_BY_PERIOD[period] ?? 'week',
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
  const rangeCaption = formatRangeCaption(spanStart, spanEnd);

  return {
    granularity,
    rangeCaption,
    buckets: OVERVIEW_BUCKET_BUILDERS[granularity](daily, spanStart, spanEnd),
  };
}

export type OverviewTotals = {
  totalDays: number;
  totalSets: number;
  strengthSets: number;
  cardioSets: number;
  totalVolume: number;
  totalCardioSeconds: number;
  totalDistanceKm: number;
};

/** バケット配列の平均値（期間平均ライン用）を算出する。 */
export function computeOverviewBucketAverage(
  buckets: readonly OverviewChartBucket[],
  metric: OverviewMetric,
): number | null {
  if (buckets.length < 2) {
    return null;
  }

  const total = buckets.reduce((sum, bucket) => sum + bucket[metric], 0);

  if (total <= 0) {
    return null;
  }

  return total / buckets.length;
}

/** 全体ビューの日別集計行から期間サマリー指標を集計する。 */
export function computeOverviewTotals(
  daily: readonly AnalyticsDailyPointData[],
): OverviewTotals {
  let totalDays = 0;
  let totalSets = 0;
  let strengthSets = 0;
  let cardioSets = 0;
  let totalVolume = 0;
  let totalCardioSeconds = 0;
  let totalDistanceKm = 0;

  for (const day of daily) {
    if (day.sets > 0) {
      totalDays += 1;
    }

    totalSets += day.sets;
    strengthSets += day.strength_sets;
    cardioSets += day.cardio_sets;
    totalVolume += day.volume;
    totalCardioSeconds += day.duration_seconds;
    totalDistanceKm += day.distance_km;
  }

  return {
    totalDays,
    totalSets,
    strengthSets,
    cardioSets,
    totalVolume,
    totalCardioSeconds,
    totalDistanceKm,
  };
}

export type OverviewHeroDisplay = {
  caption: string;
  value: string;
  unit: string;
  subtext: string;
};

type OverviewHeroReading = Omit<OverviewHeroDisplay, 'caption'>;

type OverviewHeroStrategy = {
  formatBucket: (bucket: OverviewChartBucket) => OverviewHeroReading;
  formatSummary: (
    totals: OverviewTotals,
    rangeCaption: string,
    recordedDayDivisor: number,
  ) => OverviewHeroReading;
};

const OVERVIEW_HERO_STRATEGIES: Record<OverviewMetric, OverviewHeroStrategy> = {
  sets: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.sets, 0),
      unit: 'セット',
      subtext: `${bucket.titleLabel} · ${bucket.days}日`,
    }),
    formatSummary: (totals, rangeCaption, recordedDayDivisor) => ({
      value: formatNumber(totals.totalSets, 0),
      unit: 'セット',
      subtext: `${rangeCaption} · ${totals.totalDays}日 · 平均 ${formatNumber(totals.totalSets / recordedDayDivisor, 1)}/回`,
    }),
  },
  volume: {
    formatBucket: (bucket) => {
      const vol = formatCompactVolume(bucket.volume);

      return {
        value: vol.value,
        unit: vol.unit,
        subtext: `${bucket.titleLabel} · ${bucket.days}日 · ${bucket.sets}セット`,
      };
    },
    formatSummary: (totals, rangeCaption, recordedDayDivisor) => {
      const vol = formatCompactVolume(totals.totalVolume);
      const avg = formatCompactVolume(totals.totalVolume / recordedDayDivisor);

      return {
        value: vol.value,
        unit: vol.unit,
        subtext: `${rangeCaption} · ${totals.totalDays}日 · 平均 ${avg.value}${avg.unit}/回`,
      };
    },
  },
  days: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.days, 0),
      unit: '日',
      subtext: bucket.titleLabel,
    }),
    formatSummary: (totals, rangeCaption) => ({
      value: formatNumber(totals.totalDays, 0),
      unit: '日',
      subtext: `${rangeCaption} · ${formatNumber(totals.totalSets, 0)}セット`,
    }),
  },
  cardio: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.cardio, 1),
      unit: '分',
      subtext: `${bucket.titleLabel} · ${formatNumber(bucket.distance_km, 1)} km`,
    }),
    formatSummary: (totals, rangeCaption) => ({
      value: formatNumber(totals.totalCardioSeconds / SECONDS_PER_MINUTE, 0),
      unit: '分',
      subtext: `${rangeCaption} · ${formatNumber(totals.totalDistanceKm, 1)} km`,
    }),
  },
};

/** 全体ビューのヒーロー数値（選択バケットまたは期間合計）を指標別に整形する。 */
export function buildOverviewHero({
  metric,
  totals,
  activeBucket,
  selectedMuscle,
  rangeCaption,
}: {
  metric: OverviewMetric;
  totals: OverviewTotals;
  activeBucket?: OverviewChartBucket;
  selectedMuscle: string;
  rangeCaption: string;
}): OverviewHeroDisplay {
  const strategy = OVERVIEW_HERO_STRATEGIES[metric];

  if (activeBucket) {
    return {
      caption: '選択中',
      ...strategy.formatBucket(activeBucket),
    };
  }

  return {
    caption: selectedMuscle || '',
    ...strategy.formatSummary(
      totals,
      rangeCaption,
      Math.max(totals.totalDays, 1),
    ),
  };
}

/** 分析バーのクイック切替チップへ並べる種目を、お気に入り優先で上位 `limit` 件選出する。 */
export function selectQuickExercises(
  activeExercises: readonly AnalyticsActiveExerciseData[],
  exercisesById: ReadonlyMap<string, ExerciseRecord>,
  selectedExercise: ExerciseRecord | undefined,
  limit: number,
): ExerciseRecord[] {
  const activeRecords = activeExercises
    .map((item) => exercisesById.get(item.exercise_id))
    .filter(
      (item): item is ExerciseRecord => item !== undefined && !item.is_archived,
    );
  const favorites = activeRecords.filter((item) => item.is_favorite);
  const others = activeRecords.filter((item) => !item.is_favorite);
  const picked = [...favorites, ...others].slice(0, limit);

  if (
    selectedExercise &&
    !picked.some((item) => item.id === selectedExercise.id)
  ) {
    return [selectedExercise, ...picked.slice(0, Math.max(0, limit - 1))];
  }

  return picked;
}
