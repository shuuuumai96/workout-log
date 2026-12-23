import {
  OPEN_DATE_END,
  SECONDS_PER_MINUTE,
  shiftDate,
} from '../../../../shared/domain';
import type { AnalyticsDailyPointData } from '../../../../shared/schemas';
import { dateLabel } from '../../lib/dates';
import type { MetricDescriptor } from './analyticsExerciseModel';
import { formatRangeCaption, shortMonthDay } from './analyticsFormat';
import { notebookWeek } from './notebook';

export {
  buildExerciseChartPoints,
  buildPersonalRecords,
  isLowerBetterMetric,
  metricsForExercise,
  type ExerciseChartPoint,
  type ExerciseMetric,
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
  { key: '3m', label: '3か月', days: 90 },
  { key: '6m', label: '半年', days: 180 },
  { key: '1y', label: '1年', days: 365 },
  { key: 'all', label: 'すべて', days: null },
];

export type OverviewMetric = 'sets' | 'volume' | 'days' | 'cardio';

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
