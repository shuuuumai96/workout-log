import { Button } from 'konsta/react';
import { lazy, Suspense, useMemo } from 'react';
import type {
  AnalyticsExerciseHighlightData,
  AnalyticsMuscleSummaryData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { ChevronIcon } from '../../components/Icons';
import { triggerHaptic } from '../../lib/nativeBridge';
import { useAnalysisContext } from './AnalysisContext';
import { AnalysisPeriodBar, AnalysisSection } from './AnalysisPeriodBar';
import {
  ACCENT_TEXT_CLASS,
  buildOverviewHero,
  computeOverviewBucketAverage,
  formatCompactVolume,
  formatDurationSummary,
  formatExerciseHighlightBadge,
  formatNumber,
  OVERVIEW_METRICS,
  type BucketGranularity,
  type OverviewMetric,
  type OverviewTotals,
} from './analyticsModel';

const OverviewBarChart = lazy(() =>
  import('./HistoryChart').then((module) => ({
    default: module.OverviewBarChart,
  })),
);

const GRANULARITY_LABELS: Record<BucketGranularity, string> = {
  day: '日別',
  week: '週別',
  month: '月別',
};

const GRANULARITY_AVERAGE_PREFIX: Record<BucketGranularity, string> = {
  day: '日平均',
  week: '週平均',
  month: '月平均',
};

function formatAverageBadge(
  average: number,
  metric: OverviewMetric,
  granularity: BucketGranularity,
): string {
  const prefix = GRANULARITY_AVERAGE_PREFIX[granularity];

  if (metric === 'volume') {
    const vol = formatCompactVolume(average);

    return `${prefix} ${vol.value}${vol.unit}`;
  }

  if (metric === 'cardio') {
    return `${prefix} ${formatNumber(average, 1)}分`;
  }

  if (metric === 'days') {
    return `${prefix} ${formatNumber(average, 1)}日`;
  }

  return `${prefix} ${formatNumber(average, 1)}セット`;
}

/** 期間サマリー4タイル自体をグラフ指標スイッチャーとして機能させ、二重表示をなくす。 */
function OverviewMetricSelectorGrid({
  totals,
  metric,
  onSelectMetric,
}: {
  totals: OverviewTotals;
  metric: OverviewMetric;
  onSelectMetric: (next: OverviewMetric) => void;
}) {
  const volume = formatCompactVolume(totals.totalVolume);
  const tiles: ReadonlyArray<{
    key: OverviewMetric;
    label: string;
    value: string;
    unit: string;
    subtext: string;
    accentClass: string;
    ringClass: string;
  }> = [
    {
      key: 'sets',
      label: '完了セット数',
      value: formatNumber(totals.totalSets, 0),
      unit: 'セット',
      subtext: `筋力 ${totals.strengthSets} · 有酸素 ${totals.cardioSets}`,
      accentClass: 'text-emerald-600 dark:text-emerald-400',
      ringClass: 'ring-2 ring-emerald-500/45 bg-emerald-500/4',
    },
    {
      key: 'volume',
      label: '総負荷量',
      value: volume.value,
      unit: volume.unit,
      subtext: '通常重量',
      accentClass: 'text-primary',
      ringClass: 'ring-2 ring-primary/45 bg-primary/4',
    },
    {
      key: 'days',
      label: '実施日数',
      value: formatNumber(totals.totalDays, 0),
      unit: '日',
      subtext: `平均 ${formatNumber(
        totals.totalDays > 0 ? totals.totalSets / totals.totalDays : 0,
        1,
      )}セット/回`,
      accentClass: 'text-app-ink',
      ringClass: 'ring-2 ring-emerald-500/45 bg-emerald-500/4',
    },
    {
      key: 'cardio',
      label: '有酸素運動',
      value: formatDurationSummary(totals.totalCardioSeconds),
      unit: '',
      subtext: `距離 ${formatNumber(totals.totalDistanceKm, 1)} km`,
      accentClass: 'text-cyan-700 dark:text-cyan-400',
      ringClass: 'ring-2 ring-cyan-500/45 bg-cyan-500/4',
    },
  ];

  return (
    <section
      role="group"
      aria-label="全体の指標"
      className="grid grid-cols-2 gap-3 md:grid-cols-4"
    >
      {tiles.map((tile) => {
        const active = metric === tile.key;

        return (
          <button
            key={tile.key}
            type="button"
            aria-pressed={active}
            onClick={() => {
              if (!active) {
                triggerHaptic('selection');
                onSelectMetric(tile.key);
              }
            }}
            className={`min-w-0 rounded-2xl border p-4 text-left transition-colors ${
              active
                ? `border-transparent bg-app-panel ${tile.ringClass}`
                : 'border-app-ink/[0.07] bg-app-panel hover:bg-app-ink/[0.03]'
            }`}
          >
            <span className="block text-xs font-semibold text-app-ink/60">
              {tile.label}
            </span>
            <p
              className={`mt-2.5! mb-0! break-all text-2xl leading-none font-bold tracking-tight tabular-nums md:text-[1.375rem] ${tile.accentClass}`}
            >
              {tile.value}
              {tile.unit && (
                <span className="ml-1 text-xs font-medium text-app-ink/60">
                  {tile.unit}
                </span>
              )}
            </p>
            <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
              {tile.subtext}
            </p>
          </button>
        );
      })}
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
    <AnalysisSection ariaLabel="部位別のバランス">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">部位別のバランス</h3>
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
                    isCardio ? 'bg-cyan-500' : 'bg-primary'
                  }`}
                  style={{ width: `${barWidth}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </AnalysisSection>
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
    <AnalysisSection ariaLabel="実施した種目">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">
          {selectedMuscle ? `${selectedMuscle}の種目` : '実施した種目'}
        </h3>
        <span className="text-xs text-app-ink/55 tabular-nums">
          {highlights.length}種目
        </span>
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
                <span className="block text-base font-semibold wrap-anywhere">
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
    </AnalysisSection>
  );
}

export function AnalysisOverviewView() {
  const {
    state: {
      period,
      activeChartKey,
      overview: {
        metric,
        bucketsResult,
        totals,
        muscles,
        highlights,
        exercisesById,
        selectedMuscle,
      },
    },
    actions: {
      selectPeriod,
      selectChartKey,
      changeOverviewMetric,
      toggleMuscle,
      selectExercise,
      selectDate,
    },
  } = useAnalysisContext();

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

  const averageValue = useMemo(
    () => computeOverviewBucketAverage(buckets, metric),
    [buckets, metric],
  );

  const heroDisplay = useMemo(
    () =>
      buildOverviewHero({
        metric,
        totals,
        activeBucket,
        selectedMuscle,
        rangeCaption,
      }),
    [metric, totals, activeBucket, selectedMuscle, rangeCaption],
  );

  const hasBothBreakdownCards = muscles.length > 0 && highlights.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <AnalysisSection ariaLabel="全体の推移">
        <AnalysisPeriodBar period={period} onSelectPeriod={selectPeriod} />

        {selectedMuscle && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-xl bg-primary/10 px-3 py-1.5 text-xs font-medium">
            <span>部位「{selectedMuscle}」で絞り込み中</span>
            <button
              type="button"
              onClick={() => toggleMuscle('')}
              className="font-semibold text-app-action"
            >
              解除
            </button>
          </div>
        )}

        <div className="history-chart-title mb-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs! font-semibold! tracking-wide text-app-ink/55">
              {descriptor.label}
              {heroDisplay.caption ? ` · ${heroDisplay.caption}` : ''}
            </h2>
            {activeBucket ? (
              <div className="flex items-center gap-2">
                {activeBucket.singleDate && activeBucket.days > 0 && (
                  <button
                    type="button"
                    onClick={() => selectDate(activeBucket.singleDate!)}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
                  >
                    <span>記録を開く</span>
                    <ChevronIcon direction="right" className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => selectChartKey(null)}
                  className="text-xs font-medium text-app-ink/55"
                >
                  選択解除
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                {averageValue !== null && (
                  <span className="text-[11px] font-medium text-app-ink/50 tabular-nums">
                    {formatAverageBadge(averageValue, metric, granularity)}
                  </span>
                )}
                <span className="rounded-full bg-app-ink/6 px-2 py-0.5 text-[11px] font-medium text-app-ink/60">
                  {GRANULARITY_LABELS[granularity]}
                </span>
              </div>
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

        {buckets.length === 0 ? (
          <div className="py-8 text-center">
            <p className="my-1! text-sm font-medium text-app-ink/70">
              この期間には記録がありません
            </p>
            {period !== 'all' && (
              <Button rounded inline clear onClick={() => selectPeriod('all')}>
                全期間を表示
              </Button>
            )}
          </div>
        ) : (
          <div className="history-chart h-56 min-w-0 md:h-64">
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
              <OverviewBarChart
                data={chartData}
                accent={descriptor.accent}
                activeKey={activeChartKey}
                averageValue={averageValue}
                onSelectKey={selectChartKey}
              />
            </Suspense>
          </div>
        )}
      </AnalysisSection>

      <OverviewMetricSelectorGrid
        totals={totals}
        metric={metric}
        onSelectMetric={changeOverviewMetric}
      />

      <div
        className={
          hasBothBreakdownCards
            ? 'grid grid-cols-1 gap-4 md:grid-cols-2 md:items-stretch'
            : 'flex flex-col gap-4'
        }
      >
        <MuscleBalanceCard
          muscles={muscles}
          selectedMuscle={selectedMuscle}
          onToggleMuscle={toggleMuscle}
        />

        <ExerciseHighlightsCard
          highlights={highlights}
          exercisesById={exercisesById}
          selectedMuscle={selectedMuscle}
          onSelectExercise={selectExercise}
        />
      </div>
    </div>
  );
}
