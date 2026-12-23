import { Button } from 'konsta/react';
import { lazy, Suspense, useMemo } from 'react';
import { SECONDS_PER_MINUTE } from '../../../../shared/domain';
import type {
  AnalyticsExerciseHighlightData,
  AnalyticsMuscleSummaryData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { ChevronIcon } from '../../components/Icons';
import {
  buildOverviewBuckets,
  formatCompactVolume,
  formatDurationSummary,
  formatExerciseHighlightBadge,
  formatNumber,
  OVERVIEW_METRICS,
  type AnalysisPeriod,
  type BucketGranularity,
  type OverviewChartBucket,
  type OverviewMetric,
} from './analyticsModel';
import { ACCENT_TEXT_CLASS, AnalysisCard, PeriodBar } from './AnalysisShared';

const HistoryChart = lazy(() => import('./HistoryChart'));

const GRANULARITY_LABELS: Record<BucketGranularity, string> = {
  day: '日別',
  week: '週別',
  month: '月別',
};

export type OverviewTotals = {
  totalDays: number;
  totalSets: number;
  strengthSets: number;
  cardioSets: number;
  totalVolume: number;
  totalCardioSeconds: number;
  totalDistanceKm: number;
};

type HeroReading = {
  value: string;
  unit: string;
  subtext: string;
};

type OverviewHeroStrategy = {
  formatBucket: (bucket: OverviewChartBucket) => HeroReading;
  formatSummary: (
    totals: OverviewTotals,
    rangeCaption: string,
    recordedDayDivisor: number,
  ) => HeroReading;
};

const OVERVIEW_HERO_STRATEGIES: Record<OverviewMetric, OverviewHeroStrategy> = {
  sets: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.sets, 0),
      unit: 'セット',
      subtext: `${bucket.titleLabel} · ${bucket.days}日実施`,
    }),
    formatSummary: (totals, rangeCaption, recordedDayDivisor) => ({
      value: formatNumber(totals.totalSets, 0),
      unit: 'セット',
      subtext: `${rangeCaption} · ${totals.totalDays}日実施（1回平均 ${formatNumber(totals.totalSets / recordedDayDivisor, 1)}セット）`,
    }),
  },
  volume: {
    formatBucket: (bucket) => {
      const vol = formatCompactVolume(bucket.volume);

      return {
        value: vol.value,
        unit: vol.unit,
        subtext: `${bucket.titleLabel} · ${bucket.days}日実施（${bucket.sets}セット）`,
      };
    },
    formatSummary: (totals, rangeCaption, recordedDayDivisor) => {
      const vol = formatCompactVolume(totals.totalVolume);
      const avg = formatCompactVolume(totals.totalVolume / recordedDayDivisor);

      return {
        value: vol.value,
        unit: vol.unit,
        subtext: `${rangeCaption} · 1回平均 ${avg.value}${avg.unit}（${totals.totalDays}日実施）`,
      };
    },
  },
  days: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.days, 0),
      unit: '日',
      subtext: `${bucket.titleLabel} · ${bucket.days}日実施`,
    }),
    formatSummary: (totals, rangeCaption) => ({
      value: formatNumber(totals.totalDays, 0),
      unit: '日',
      subtext: `${rangeCaption} · 合計 ${formatNumber(totals.totalSets, 0)}セット実施`,
    }),
  },
  cardio: {
    formatBucket: (bucket) => ({
      value: formatNumber(bucket.cardio, 1),
      unit: '分',
      subtext: `${bucket.titleLabel} · 距離 ${formatNumber(bucket.distance_km, 1)} km`,
    }),
    formatSummary: (totals, rangeCaption) => ({
      value: formatNumber(totals.totalCardioSeconds / SECONDS_PER_MINUTE, 0),
      unit: '分',
      subtext: `${rangeCaption} · 合計 ${formatNumber(totals.totalDistanceKm, 1)} km`,
    }),
  },
};

function OverviewHighlightsGrid({
  totalDays,
  totalSets,
  strengthSets,
  cardioSets,
  totalVolume,
  totalCardioSeconds,
  totalDistanceKm,
}: OverviewTotals) {
  const volume = formatCompactVolume(totalVolume);

  return (
    <section aria-label="期間ハイライト" className="grid grid-cols-2 gap-3">
      <AnalysisCard compact>
        <div className="text-xs font-semibold text-app-ink/55">実施日数</div>
        <p className="mt-2.5! mb-0! text-2xl leading-none font-bold tracking-tight tabular-nums">
          {formatNumber(totalDays, 0)}
          <span className="ml-1 text-sm font-medium text-app-ink/60">日</span>
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
          1日平均 {formatNumber(totalDays > 0 ? totalSets / totalDays : 0, 1)}
          セット
        </p>
      </AnalysisCard>

      <AnalysisCard compact>
        <div className="text-xs font-semibold text-app-ink/55">完了セット</div>
        <p className="mt-2.5! mb-0! text-2xl leading-none font-bold tracking-tight text-pink-600 tabular-nums dark:text-pink-400">
          {formatNumber(totalSets, 0)}
          <span className="ml-1 text-sm font-medium text-app-ink/60">
            セット
          </span>
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
          筋力 {strengthSets} · 有酸素 {cardioSets}
        </p>
      </AnalysisCard>

      <AnalysisCard compact>
        <div className="text-xs font-semibold text-app-ink/55">総負荷量</div>
        <p className="mt-2.5! mb-0! break-all text-2xl leading-none font-bold tracking-tight text-violet-700 tabular-nums dark:text-violet-300">
          {volume.value}
          <span className="ml-1 text-sm font-medium text-app-ink/60">
            {volume.unit}
          </span>
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55">
          通常の重量種目合計
        </p>
      </AnalysisCard>

      <AnalysisCard compact>
        <div className="text-xs font-semibold text-app-ink/55">有酸素運動</div>
        <p className="mt-2.5! mb-0! text-2xl leading-none font-bold tracking-tight text-cyan-800 tabular-nums dark:text-cyan-300">
          {formatDurationSummary(totalCardioSeconds)}
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
          距離 {formatNumber(totalDistanceKm, 1)} km
        </p>
      </AnalysisCard>
    </section>
  );
}

function MuscleBalanceCard({
  muscles,
  selectedMuscle,
  onToggleMuscle,
}: {
  muscles: readonly AnalyticsMuscleSummaryData[];
  selectedMuscle: string;
  onToggleMuscle: (muscle: string) => void;
}) {
  if (muscles.length === 0) {
    return null;
  }

  const grandTotalSets = muscles.reduce((sum, item) => sum + item.sets, 0);
  const maxMuscleSets = Math.max(...muscles.map((item) => item.sets), 1);

  return (
    <AnalysisCard ariaLabel="部位別のバランス">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">部位別のバランス</h3>
          <p className="my-0.5! text-xs text-app-ink/55">
            部位をタップするとグラフと種目を絞り込めます
          </p>
        </div>
        {selectedMuscle && (
          <Button
            rounded
            inline
            clear
            className="h-8! min-h-8! shrink-0 px-2.5! text-xs! font-semibold!"
            onClick={() => onToggleMuscle('')}
          >
            すべて表示
          </Button>
        )}
      </div>

      <div className="space-y-2">
        {muscles.map((item) => {
          const share =
            grandTotalSets > 0
              ? Math.round((item.sets / grandTotalSets) * 100)
              : 0;
          const barWidth = Math.max(
            6,
            Math.round((item.sets / maxMuscleSets) * 100),
          );
          const active = selectedMuscle === item.muscle_group;
          const dimmed = selectedMuscle !== '' && !active;
          const isCardio = item.muscle_group === '有酸素';

          return (
            <button
              key={item.muscle_group}
              type="button"
              aria-pressed={active}
              onClick={() => onToggleMuscle(active ? '' : item.muscle_group)}
              className={`block w-full rounded-2xl px-3 py-2.5 text-left transition-opacity ${
                active
                  ? 'bg-primary/10 ring-1 ring-primary/40'
                  : 'hover:bg-app-ink/4'
              } ${dimmed ? 'opacity-50' : ''}`}
            >
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-semibold">
                    {item.muscle_group}
                  </span>
                  <span className="text-xs text-app-ink/50">
                    {item.exercise_count}種目
                  </span>
                </div>
                <span className="text-sm font-semibold tabular-nums">
                  {item.sets}
                  <span className="ml-0.5 text-xs font-normal text-app-ink/60">
                    セット ({share}%)
                  </span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-app-ink/8">
                <div
                  className={`h-full rounded-full ${
                    isCardio ? 'bg-cyan-500' : 'bg-violet-500'
                  }`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </AnalysisCard>
  );
}

function ExerciseHighlightsCard({
  highlights,
  exercisesById,
  selectedMuscle,
  onSelectExercise,
}: {
  highlights: readonly AnalyticsExerciseHighlightData[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  selectedMuscle: string;
  onSelectExercise: (exerciseId: string) => void;
}) {
  if (highlights.length === 0) {
    return null;
  }

  return (
    <AnalysisCard ariaLabel="実施した種目">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">
          {selectedMuscle ? `${selectedMuscle}の種目` : '実施した種目'}
        </h3>
        <span className="text-xs text-app-ink/55">{highlights.length}種目</span>
      </div>
      <div className="-mx-2 divide-y divide-app-ink/8">
        {highlights.map((item) => {
          const exercise = exercisesById.get(item.exercise_id);

          if (!exercise) {
            return null;
          }

          return (
            <button
              key={item.exercise_id}
              type="button"
              onClick={() => onSelectExercise(item.exercise_id)}
              className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl px-2 py-3 text-left hover:bg-app-ink/4"
            >
              <div className="min-w-0">
                <span className="block text-base font-semibold [overflow-wrap:anywhere]">
                  {exercise.name}
                </span>
                <span className="block text-xs text-app-ink/55 tabular-nums">
                  {exercise.muscle_group} · {item.days}日 · {item.sets}セット
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="rounded-full bg-app-ink/6 px-2.5 py-1 text-xs font-semibold tabular-nums">
                  {formatExerciseHighlightBadge(item, exercise)}
                </span>
                <ChevronIcon
                  direction="right"
                  className="size-4 text-app-ink/35"
                />
              </div>
            </button>
          );
        })}
      </div>
    </AnalysisCard>
  );
}

export function AnalysisOverviewView({
  metric,
  onChangeMetric,
  bucketsResult,
  totals,
  muscles,
  highlights,
  exercisesById,
  selectedMuscle,
  activeChartKey,
  period,
  onSelectPeriod,
  onSelectChartKey,
  onToggleMuscle,
  onSelectExercise,
  onSelectDate,
  onResetPeriod,
}: {
  metric: OverviewMetric;
  onChangeMetric: (metric: OverviewMetric) => void;
  bucketsResult: ReturnType<typeof buildOverviewBuckets>;
  totals: OverviewTotals;
  muscles: readonly AnalyticsMuscleSummaryData[];
  highlights: readonly AnalyticsExerciseHighlightData[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  selectedMuscle: string;
  activeChartKey: string | null;
  period: AnalysisPeriod;
  onSelectPeriod: (next: AnalysisPeriod) => void;
  onSelectChartKey: (key: string | null) => void;
  onToggleMuscle: (muscle: string) => void;
  onSelectExercise: (exerciseId: string) => void;
  onSelectDate: (date: string) => void;
  onResetPeriod: () => void;
}) {
  const descriptor =
    OVERVIEW_METRICS.find((item) => item.key === metric) ?? OVERVIEW_METRICS[0];
  const { buckets, granularity, rangeCaption } = bucketsResult;
  const activeBucket = activeChartKey
    ? buckets.find((item) => item.key === activeChartKey)
    : undefined;

  const chartData = useMemo(
    () =>
      buckets.map((bucket) => ({
        key: bucket.key,
        axisLabel: bucket.axisLabel,
        value: bucket[metric],
      })),
    [buckets, metric],
  );

  const heroDisplay = useMemo(() => {
    const strategy = OVERVIEW_HERO_STRATEGIES[metric];

    if (activeBucket) {
      return {
        caption: '選択した期間',
        ...strategy.formatBucket(activeBucket),
      };
    }

    const caption = selectedMuscle
      ? `${selectedMuscle} · 期間合計`
      : '期間合計';

    return {
      caption,
      ...strategy.formatSummary(
        totals,
        rangeCaption,
        Math.max(totals.totalDays, 1),
      ),
    };
  }, [activeBucket, metric, totals, selectedMuscle, rangeCaption]);

  return (
    <div className="space-y-4">
      <AnalysisCard ariaLabel="全体の推移">
        <PeriodBar period={period} onSelectPeriod={onSelectPeriod} />

        {selectedMuscle && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-primary/10 px-3 py-1.5 text-xs font-medium">
            <span>部位「{selectedMuscle}」で絞り込み中</span>
            <button
              type="button"
              onClick={() => onToggleMuscle('')}
              className="font-semibold text-app-action"
            >
              解除
            </button>
          </div>
        )}

        <div className="history-chart-title mb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs! font-semibold! tracking-wide text-app-ink/55">
              {descriptor.label}（{heroDisplay.caption}）
            </h2>
            {activeBucket ? (
              <div className="flex items-center gap-2">
                {activeBucket.singleDate && activeBucket.days > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectDate(activeBucket.singleDate!)}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
                  >
                    <span>記録を開く</span>
                    <ChevronIcon direction="right" className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectChartKey(null)}
                  className="text-xs font-medium text-app-ink/55"
                >
                  選択解除
                </button>
              </div>
            ) : (
              <span className="rounded-full bg-app-ink/6 px-2 py-0.5 text-[11px] font-medium text-app-ink/60">
                {GRANULARITY_LABELS[granularity]}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-baseline gap-1.5">
            <strong
              className={`text-[2.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums ${ACCENT_TEXT_CLASS[descriptor.accent]}`}
            >
              {heroDisplay.value}
            </strong>
            <span className="text-sm font-semibold text-app-ink/65">
              {heroDisplay.unit}
            </span>
          </div>
          <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
            {heroDisplay.subtext}
          </p>
        </div>

        <div
          role="group"
          aria-label="全体の指標"
          className="mb-3 grid grid-cols-4 gap-1.5"
        >
          {OVERVIEW_METRICS.map((item) => {
            const active = item.key === metric;

            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={active}
                onClick={() => onChangeMetric(item.key)}
                className={`min-h-8 rounded-xl px-1.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-app-ink/10 text-app-ink'
                    : 'bg-transparent text-app-ink/55 hover:bg-app-ink/5'
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
        </div>

        {buckets.length === 0 ? (
          <div className="py-8 text-center">
            <p className="my-1! text-sm font-medium text-app-ink/70">
              この期間には記録がありません
            </p>
            {period !== 'all' && (
              <Button rounded inline clear onClick={onResetPeriod}>
                全期間を表示
              </Button>
            )}
          </div>
        ) : (
          <div className="history-chart h-56 min-w-0">
            <Suspense
              fallback={
                <p
                  role="status"
                  className="py-16 text-center text-xs text-app-ink/55"
                >
                  グラフを読み込んでいます…
                </p>
              }
            >
              <HistoryChart
                mode="bar"
                data={chartData}
                accent={descriptor.accent}
                activeKey={activeChartKey}
                onSelectKey={onSelectChartKey}
              />
            </Suspense>
          </div>
        )}

        <p className="history-chart-note mt-2! mb-0! text-[11px] text-app-ink/50">
          完了済みのセットを集計（ウォームアップ除外）。棒をタップすると詳細を確認できます。
        </p>
      </AnalysisCard>

      <OverviewHighlightsGrid {...totals} />

      <MuscleBalanceCard
        muscles={muscles}
        selectedMuscle={selectedMuscle}
        onToggleMuscle={onToggleMuscle}
      />

      <ExerciseHighlightsCard
        highlights={highlights}
        exercisesById={exercisesById}
        selectedMuscle={selectedMuscle}
        onSelectExercise={onSelectExercise}
      />
    </div>
  );
}
