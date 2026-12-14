import { Block, Button, Segmented, SegmentedButton } from 'konsta/react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import type {
  AnalyticsActiveExerciseData,
  AnalyticsExerciseDetailData,
  AnalyticsExerciseHighlightData,
  AnalyticsMuscleSummaryData,
  AnalyticsOverviewData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import {
  getCachedAnalyticsExerciseDetail,
  getCachedAnalyticsOverview,
  loadAnalyticsExerciseDetailCached,
  loadAnalyticsOverviewCached,
} from '../../journal';
import { dateLabel } from '../../lib/dates';
import { equipmentNames } from '../../lib/labels';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import {
  ANALYSIS_PERIODS,
  buildExerciseChartPoints,
  buildOverviewBuckets,
  buildPersonalRecords,
  formatCompactVolume,
  formatDurationSummary,
  formatExerciseHighlightBadge,
  formatNumber,
  formatPerformedSetChip,
  formatRangeCaption,
  isLowerBetterMetric,
  metricsForExercise,
  OVERVIEW_METRICS,
  resolvePeriodRange,
  type AnalysisPeriod,
  type BucketGranularity,
  type ExerciseMetric,
  type MetricAccent,
  type OverviewMetric,
} from './analyticsModel';
import { ExercisePickerSheet } from './ExercisePickerSheet';

const HistoryChart = lazy(() => import('./HistoryChart'));

const QUICK_EXERCISE_LIMIT = 6;
const INITIAL_SESSION_LIST_LIMIT = 8;

const GRANULARITY_LABELS: Record<BucketGranularity, string> = {
  day: '日別',
  week: '週別',
  month: '月別',
};

const ACCENT_TEXT_CLASS: Record<MetricAccent, string> = {
  pink: 'text-pink-600 dark:text-pink-400',
  violet: 'text-violet-700 dark:text-violet-300',
  cyan: 'text-cyan-800 dark:text-cyan-300',
};

function PeriodBar({
  period,
  onSelectPeriod,
}: {
  period: AnalysisPeriod;
  onSelectPeriod: (next: AnalysisPeriod) => void;
}) {
  return (
    <Segmented
      strong
      rounded
      role="group"
      aria-label="集計期間"
      className="mb-4 w-full"
    >
      {ANALYSIS_PERIODS.map((option) => {
        const active = period === option.key;

        return (
          <SegmentedButton
            key={option.key}
            active={active}
            aria-pressed={active}
            className="min-h-8! px-1! text-xs! font-semibold! whitespace-nowrap"
            onClick={() => onSelectPeriod(option.key)}
          >
            {option.label}
          </SegmentedButton>
        );
      })}
    </Segmented>
  );
}

const EMPTY_OVERVIEW: AnalyticsOverviewData = {
  revision: 0,
  daily: [],
  muscles: [],
  exercises: [],
  active_exercises: [],
};

function OverviewHighlightsGrid({
  totalDays,
  totalSets,
  strengthSets,
  cardioSets,
  totalVolume,
  totalCardioSeconds,
  totalDistanceKm,
}: {
  totalDays: number;
  totalSets: number;
  strengthSets: number;
  cardioSets: number;
  totalVolume: number;
  totalCardioSeconds: number;
  totalDistanceKm: number;
}) {
  const volume = formatCompactVolume(totalVolume);

  return (
    <section aria-label="期間ハイライト" className="grid grid-cols-2 gap-3">
      <Block
        strong
        inset
        className="mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4!"
      >
        <div className="text-xs font-semibold text-app-ink/55">実施日数</div>
        <p className="mt-2.5! mb-0! text-2xl leading-none font-bold tracking-tight tabular-nums">
          {formatNumber(totalDays, 0)}
          <span className="ml-1 text-sm font-medium text-app-ink/60">日</span>
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
          1日平均 {formatNumber(totalDays > 0 ? totalSets / totalDays : 0, 1)}
          セット
        </p>
      </Block>

      <Block
        strong
        inset
        className="mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4!"
      >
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
      </Block>

      <Block
        strong
        inset
        className="mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4!"
      >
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
      </Block>

      <Block
        strong
        inset
        className="mx-0! my-0! min-w-0 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4!"
      >
        <div className="text-xs font-semibold text-app-ink/55">有酸素運動</div>
        <p className="mt-2.5! mb-0! text-2xl leading-none font-bold tracking-tight text-cyan-800 tabular-nums dark:text-cyan-300">
          {formatDurationSummary(totalCardioSeconds)}
        </p>
        <p className="mt-1.5! mb-0! text-xs text-app-ink/55 tabular-nums">
          距離 {formatNumber(totalDistanceKm, 1)} km
        </p>
      </Block>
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
    <Block
      component="section"
      strong
      inset
      aria-label="部位別のバランス"
      className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
    >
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
    </Block>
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
    <Block
      component="section"
      strong
      inset
      aria-label="実施した種目"
      className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
    >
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
                <span className="text-base text-app-ink/40" aria-hidden="true">
                  ›
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </Block>
  );
}

export function AnalysisPanel({
  exercises,
  exercisesById,
  revision,
  initialMetric = 'sets',
  onSelectDate,
}: {
  exercises: readonly ExerciseRecord[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  revision: number;
  initialMetric?: OverviewMetric;
  onSelectDate: (date: string) => void;
}) {
  const today = useMemo(() => localDate(), []);
  const [userPeriod, setUserPeriod] = useState<AnalysisPeriod | null>(null);
  const [autoFallbackAll, setAutoFallbackAll] = useState(false);
  const period: AnalysisPeriod = userPeriod ?? (autoFallbackAll ? 'all' : '3m');

  const [selectedExerciseId, setSelectedExerciseId] = useState('');
  const [selectedMuscle, setSelectedMuscle] = useState('');
  const [overviewMetric, setOverviewMetric] =
    useState<OverviewMetric>(initialMetric);
  const [exerciseMetric, setExerciseMetric] =
    useState<ExerciseMetric>('estimated_1rm');
  const [activeChartKey, setActiveChartKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showAllSessions, setShowAllSessions] = useState(false);

  const range = useMemo(
    () => resolvePeriodRange(period, today),
    [period, today],
  );
  const overviewParams = useMemo(
    () => ({
      start: range.start || undefined,
      end: range.end === OPEN_DATE_END ? undefined : range.end,
      muscle: selectedMuscle || undefined,
    }),
    [range.start, range.end, selectedMuscle],
  );

  const [overviewState, setOverviewState] = useState<{
    data: AnalyticsOverviewData;
    loaded: boolean;
  }>(() => {
    const cached = getCachedAnalyticsOverview({
      start: resolvePeriodRange('3m', today).start || undefined,
      end: resolvePeriodRange('3m', today).end,
    });

    return {
      data: cached?.data ?? EMPTY_OVERVIEW,
      loaded: cached !== undefined,
    };
  });
  const [overviewError, setOverviewError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  const [detailState, setDetailState] = useState<{
    data: AnalyticsExerciseDetailData | null;
    loading: boolean;
  }>({ data: null, loading: false });
  const [detailError, setDetailError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedAnalyticsOverview(overviewParams);

    if (cached) {
      setOverviewState({ data: cached.data, loaded: true });
    }

    setOverviewError('');
    void loadAnalyticsOverviewCached(overviewParams, revision)
      .then((data) => {
        if (cancelled) {
          return;
        }

        if (
          userPeriod === null &&
          !autoFallbackAll &&
          !selectedMuscle &&
          data.daily.length === 0 &&
          data.active_exercises.length > 0
        ) {
          setAutoFallbackAll(true);

          return;
        }

        setOverviewState({ data, loaded: true });
        setOverviewError('');
      })
      .catch((error) => {
        logClassifiedError(
          '全体分析データの取得に失敗しました',
          error,
          isExpectedRequestError,
        );
        if (!cancelled) {
          setOverviewError('分析データを読み込めませんでした。');
          setOverviewState((prev) => ({ ...prev, loaded: true }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    overviewParams,
    revision,
    reloadToken,
    userPeriod,
    autoFallbackAll,
    selectedMuscle,
  ]);

  useEffect(() => {
    if (!selectedExerciseId) {
      setDetailState({ data: null, loading: false });
      setDetailError('');

      return;
    }

    let cancelled = false;
    const cached = getCachedAnalyticsExerciseDetail(selectedExerciseId);

    if (cached) {
      setDetailState({ data: cached.data, loading: false });
    } else {
      setDetailState((prev) => ({ ...prev, loading: true }));
    }

    setDetailError('');
    void loadAnalyticsExerciseDetailCached(selectedExerciseId, revision)
      .then((data) => {
        if (!cancelled) {
          setDetailState({ data, loading: false });
          setDetailError('');
        }
      })
      .catch((error) => {
        logClassifiedError(
          '種目別分析データの取得に失敗しました',
          error,
          isExpectedRequestError,
        );
        if (!cancelled) {
          setDetailError('種目の分析データを読み込めませんでした。');
          setDetailState((prev) => ({ ...prev, loading: false }));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedExerciseId, revision, reloadToken]);

  const selectedExercise = selectedExerciseId
    ? exercisesById.get(selectedExerciseId)
    : undefined;

  const availableExerciseMetrics = useMemo(() => {
    if (!selectedExercise) {
      return [];
    }

    return metricsForExercise(
      selectedExercise,
      detailState.data?.sessions ?? [],
    );
  }, [selectedExercise, detailState.data]);

  const effectiveExerciseMetric: ExerciseMetric = useMemo(() => {
    if (availableExerciseMetrics.length === 0) {
      return 'estimated_1rm';
    }

    const exists = availableExerciseMetrics.some(
      (item) => item.key === exerciseMetric,
    );

    return exists ? exerciseMetric : availableExerciseMetrics[0].key;
  }, [availableExerciseMetrics, exerciseMetric]);

  function selectPeriod(next: AnalysisPeriod) {
    setUserPeriod(next);
    setActiveChartKey(null);
  }

  function selectExercise(nextId: string) {
    setSelectedExerciseId(nextId);
    setActiveChartKey(null);
    setShowAllSessions(false);
    if (nextId) {
      const target = exercisesById.get(nextId);

      if (target) {
        const nextMetrics = metricsForExercise(target, []);

        if (nextMetrics[0]) {
          setExerciseMetric(nextMetrics[0].key);
        }
      }
    }
  }

  function selectMuscle(nextMuscle: string) {
    setSelectedMuscle(nextMuscle);
    setActiveChartKey(null);
  }

  const quickExercises = useMemo(() => {
    const activeIds = overviewState.data.active_exercises.map(
      (item: AnalyticsActiveExerciseData) => item.exercise_id,
    );
    const activeRecords = activeIds
      .map((id) => exercisesById.get(id))
      .filter(
        (item): item is ExerciseRecord =>
          item !== undefined && !item.is_archived,
      );

    const favorites = activeRecords.filter((item) => item.is_favorite);
    const others = activeRecords.filter((item) => !item.is_favorite);
    const picked = [...favorites, ...others].slice(0, QUICK_EXERCISE_LIMIT);

    if (
      selectedExercise &&
      !picked.some((item) => item.id === selectedExercise.id)
    ) {
      return [selectedExercise, ...picked.slice(0, QUICK_EXERCISE_LIMIT - 1)];
    }

    return picked;
  }, [overviewState.data.active_exercises, exercisesById, selectedExercise]);

  const overviewBucketsResult = useMemo(
    () => buildOverviewBuckets(overviewState.data.daily, period, today),
    [overviewState.data.daily, period, today],
  );

  const overviewTotals = useMemo(() => {
    let totalDays = 0;
    let totalSets = 0;
    let strengthSets = 0;
    let cardioSets = 0;
    let totalVolume = 0;
    let totalCardioSeconds = 0;
    let totalDistanceKm = 0;

    for (const day of overviewState.data.daily) {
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
  }, [overviewState.data.daily]);

  const filteredExerciseSessions = useMemo(() => {
    const all = detailState.data?.sessions ?? [];

    return all.filter(
      (session) => session.date >= range.start && session.date <= range.end,
    );
  }, [detailState.data, range.start, range.end]);

  const exerciseChartPoints = useMemo(() => {
    if (!selectedExercise) {
      return [];
    }

    return buildExerciseChartPoints(
      selectedExercise,
      filteredExerciseSessions,
      effectiveExerciseMetric,
    );
  }, [selectedExercise, filteredExerciseSessions, effectiveExerciseMetric]);

  const personalRecords = useMemo(() => {
    if (!selectedExercise || !detailState.data) {
      return [];
    }

    return buildPersonalRecords(selectedExercise, detailState.data.sessions);
  }, [selectedExercise, detailState.data]);

  const hasAnyRecordedHistory =
    overviewState.data.active_exercises.length > 0 ||
    overviewState.data.daily.length > 0;

  const activeError = selectedExercise ? detailError : overviewError;

  return (
    <div className="history-analysis space-y-3.5">
      {exercises.length > 0 && (
        <div
          role="group"
          aria-label="分析の対象"
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5"
        >
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <button
              type="button"
              aria-pressed={selectedExerciseId === ''}
              onClick={() => selectExercise('')}
              className={`min-h-8 shrink-0 rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                selectedExerciseId === ''
                  ? 'bg-app-ink text-app-panel'
                  : 'border border-app-ink/12 bg-app-panel text-app-ink/80 hover:bg-app-ink/6'
              }`}
            >
              すべて
            </button>
            {quickExercises.map((item) => {
              const active = item.id === selectedExerciseId;

              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectExercise(active ? '' : item.id)}
                  className={`min-h-8 max-w-40 shrink-0 truncate rounded-full px-3.5 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-app-ink text-app-panel'
                      : 'border border-app-ink/12 bg-app-panel text-app-ink/80 hover:bg-app-ink/6'
                  }`}
                >
                  {item.name}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="種目を選ぶ"
            onClick={() => setPickerOpen(true)}
            className="min-h-8 shrink-0 rounded-full border border-app-ink/12 bg-app-panel px-3 py-1 text-xs font-semibold text-app-action hover:bg-app-ink/6"
          >
            種目を選ぶ
          </button>
        </div>
      )}

      {activeError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300"
        >
          <span>{activeError}</span>
          <Button
            rounded
            large
            inline
            clear
            onClick={() => setReloadToken((count) => count + 1)}
          >
            再試行
          </Button>
        </div>
      )}

      {!selectedExercise ? (
        !overviewState.loaded ? null : !hasAnyRecordedHistory ? (
          overviewError ? null : (
            <Block
              strong
              inset
              className="history-empty mx-0! my-0! space-y-3 rounded-2xl! border border-app-ink/[0.07] bg-app-panel! px-4! py-10! text-center"
            >
              <h2 className="text-lg font-semibold">
                まだ完了した記録がありません
              </h2>
              <p className="text-sm text-app-ink/65">
                セットを記録すると、ここに運動ペースと部位バランスが表示されます。
              </p>
              <Button
                rounded
                large
                inline
                className="primary"
                onClick={() => onSelectDate(today)}
              >
                今日の記録を開く
              </Button>
            </Block>
          )
        ) : (
          <OverviewContent
            metric={overviewMetric}
            onChangeMetric={(next) => {
              setOverviewMetric(next);
              setActiveChartKey(null);
            }}
            bucketsResult={overviewBucketsResult}
            totals={overviewTotals}
            muscles={overviewState.data.muscles}
            highlights={overviewState.data.exercises}
            exercisesById={exercisesById}
            selectedMuscle={selectedMuscle}
            activeChartKey={activeChartKey}
            period={period}
            onSelectPeriod={selectPeriod}
            onSelectChartKey={setActiveChartKey}
            onToggleMuscle={selectMuscle}
            onSelectExercise={selectExercise}
            onSelectDate={onSelectDate}
            onResetPeriod={() => selectPeriod('all')}
          />
        )
      ) : (
        <ExerciseDetailContent
          exercise={selectedExercise}
          loading={detailState.loading && !detailState.data}
          metrics={availableExerciseMetrics}
          metric={effectiveExerciseMetric}
          onChangeMetric={(next) => {
            setExerciseMetric(next);
            setActiveChartKey(null);
          }}
          points={exerciseChartPoints}
          filteredSessions={filteredExerciseSessions}
          allSessionsCount={detailState.data?.sessions.length ?? 0}
          personalRecords={personalRecords}
          rangeCaption={formatRangeCaption(range.start, range.end)}
          period={period}
          onSelectPeriod={selectPeriod}
          activeChartKey={activeChartKey}
          showAllSessions={showAllSessions}
          onSelectChartKey={setActiveChartKey}
          onToggleShowAllSessions={() =>
            setShowAllSessions((current) => !current)
          }
          onBackToOverview={() => selectExercise('')}
          onSelectDate={onSelectDate}
          onShowAllPeriod={() => selectPeriod('all')}
        />
      )}

      {pickerOpen && (
        <ExercisePickerSheet
          exercises={exercises}
          activeExercises={overviewState.data.active_exercises}
          selectedExerciseId={selectedExerciseId}
          onSelect={selectExercise}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function OverviewContent({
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
  totals: {
    totalDays: number;
    totalSets: number;
    strengthSets: number;
    cardioSets: number;
    totalVolume: number;
    totalCardioSeconds: number;
    totalDistanceKm: number;
  };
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
    if (activeBucket) {
      if (metric === 'volume') {
        const vol = formatCompactVolume(activeBucket.volume);

        return {
          caption: '選択した期間',
          value: vol.value,
          unit: vol.unit,
          subtext: `${activeBucket.titleLabel} · ${activeBucket.days}日実施（${activeBucket.sets}セット）`,
        };
      }

      if (metric === 'cardio') {
        return {
          caption: '選択した期間',
          value: formatNumber(activeBucket.cardio, 1),
          unit: '分',
          subtext: `${activeBucket.titleLabel} · 距離 ${formatNumber(activeBucket.distance_km, 1)} km`,
        };
      }

      return {
        caption: '選択した期間',
        value: formatNumber(activeBucket[metric], 0),
        unit: descriptor.unit,
        subtext: `${activeBucket.titleLabel} · ${activeBucket.days}日実施`,
      };
    }

    const recordedDayDivisor = Math.max(totals.totalDays, 1);

    if (metric === 'volume') {
      const vol = formatCompactVolume(totals.totalVolume);
      const avg = formatCompactVolume(totals.totalVolume / recordedDayDivisor);

      return {
        caption: selectedMuscle ? `${selectedMuscle} · 期間合計` : '期間合計',
        value: vol.value,
        unit: vol.unit,
        subtext: `${rangeCaption} · 1回平均 ${avg.value}${avg.unit}（${totals.totalDays}日実施）`,
      };
    }

    if (metric === 'cardio') {
      const totalMins = totals.totalCardioSeconds / 60;

      return {
        caption: selectedMuscle ? `${selectedMuscle} · 期間合計` : '期間合計',
        value: formatNumber(totalMins, 0),
        unit: '分',
        subtext: `${rangeCaption} · 合計 ${formatNumber(totals.totalDistanceKm, 1)} km`,
      };
    }

    if (metric === 'days') {
      return {
        caption: selectedMuscle ? `${selectedMuscle} · 期間合計` : '期間合計',
        value: formatNumber(totals.totalDays, 0),
        unit: descriptor.unit,
        subtext: `${rangeCaption} · 合計 ${formatNumber(totals.totalSets, 0)}セット実施`,
      };
    }

    return {
      caption: selectedMuscle ? `${selectedMuscle} · 期間合計` : '期間合計',
      value: formatNumber(totals.totalSets, 0),
      unit: descriptor.unit,
      subtext: `${rangeCaption} · ${totals.totalDays}日実施（1回平均 ${formatNumber(totals.totalSets / recordedDayDivisor, 1)}セット）`,
    };
  }, [
    activeBucket,
    metric,
    totals,
    selectedMuscle,
    rangeCaption,
    descriptor.unit,
  ]);

  return (
    <div className="space-y-4">
      <Block
        component="section"
        strong
        inset
        aria-label="全体の推移"
        className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
      >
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
                    className="text-xs font-semibold text-app-action"
                  >
                    記録を開く ›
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
      </Block>

      <OverviewHighlightsGrid
        totalDays={totals.totalDays}
        totalSets={totals.totalSets}
        strengthSets={totals.strengthSets}
        cardioSets={totals.cardioSets}
        totalVolume={totals.totalVolume}
        totalCardioSeconds={totals.totalCardioSeconds}
        totalDistanceKm={totals.totalDistanceKm}
      />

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

function ExerciseDetailContent({
  exercise,
  loading,
  metrics,
  metric,
  onChangeMetric,
  points,
  filteredSessions,
  allSessionsCount,
  personalRecords,
  rangeCaption,
  period,
  onSelectPeriod,
  activeChartKey,
  showAllSessions,
  onSelectChartKey,
  onToggleShowAllSessions,
  onBackToOverview,
  onSelectDate,
  onShowAllPeriod,
}: {
  exercise: ExerciseRecord;
  loading: boolean;
  metrics: ReturnType<typeof metricsForExercise>;
  metric: ExerciseMetric;
  onChangeMetric: (metric: ExerciseMetric) => void;
  points: ReturnType<typeof buildExerciseChartPoints>;
  filteredSessions: AnalyticsExerciseDetailData['sessions'];
  allSessionsCount: number;
  personalRecords: ReturnType<typeof buildPersonalRecords>;
  rangeCaption: string;
  period: AnalysisPeriod;
  onSelectPeriod: (next: AnalysisPeriod) => void;
  activeChartKey: string | null;
  showAllSessions: boolean;
  onSelectChartKey: (key: string | null) => void;
  onToggleShowAllSessions: () => void;
  onBackToOverview: () => void;
  onSelectDate: (date: string) => void;
  onShowAllPeriod: () => void;
}) {
  const descriptor = metrics.find((item) => item.key === metric) ?? metrics[0];
  const lowerBetter = isLowerBetterMetric(metric);
  const activePoint = activeChartKey
    ? points.find((item) => item.key === activeChartKey)
    : undefined;

  const bestPoint = useMemo(() => {
    if (points.length === 0) {
      return undefined;
    }

    return points.reduce((best, cur) =>
      lowerBetter
        ? cur.value < best.value
          ? cur
          : best
        : cur.value > best.value
          ? cur
          : best,
    );
  }, [points, lowerBetter]);

  const progressDelta = useMemo(() => {
    if (points.length < 2 || metric === 'pace') {
      return null;
    }

    const first = points[0].value;
    const latest = points[points.length - 1].value;
    const rawDiff = latest - first;

    if (Math.abs(rawDiff) < 0.01) {
      return null;
    }

    const improved = lowerBetter ? rawDiff < 0 : rawDiff > 0;
    const sign = rawDiff > 0 ? '+' : '';

    return {
      label: `${sign}${formatNumber(rawDiff, 1)} ${descriptor?.unit ?? ''}`,
      improved,
    };
  }, [points, metric, lowerBetter, descriptor?.unit]);

  const chartData = useMemo(
    () =>
      points.map((point) => ({
        key: point.key,
        axisLabel: point.axisLabel,
        value: point.value,
      })),
    [points],
  );

  const recentSessions = useMemo(() => {
    const reversed = [...filteredSessions].reverse();

    return showAllSessions
      ? reversed
      : reversed.slice(0, INITIAL_SESSION_LIST_LIMIT);
  }, [filteredSessions, showAllSessions]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBackToOverview}
            className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-app-action"
          >
            <span aria-hidden="true">‹</span> 全体サマリーに戻る
          </button>
          <h2 className="text-xl font-bold [overflow-wrap:anywhere]">
            {exercise.name}
          </h2>
          <p className="my-0.5! text-xs text-app-ink/60">
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
            {allSessionsCount > 0 ? ` · 通算 ${allSessionsCount}日実施` : ''}
          </p>
        </div>
      </div>

      <Block
        component="section"
        strong
        inset
        aria-label={`${exercise.name}の推移`}
        className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
      >
        <PeriodBar period={period} onSelectPeriod={onSelectPeriod} />

        {metrics.length > 1 && (
          <div
            role="group"
            aria-label="種目の指標"
            className="mb-3.5 flex gap-1.5"
          >
            {metrics.map((item) => {
              const active = item.key === metric;

              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeMetric(item.key)}
                  className={`min-h-8 flex-1 rounded-xl px-2 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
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
        )}

        {loading ? (
          <p
            role="status"
            className="py-12 text-center text-sm text-app-ink/55"
          >
            データを読み込んでいます…
          </p>
        ) : points.length === 0 || !descriptor || !bestPoint ? (
          <div className="py-8 text-center">
            <p className="my-1! text-sm font-medium text-app-ink/70">
              {allSessionsCount > 0
                ? 'この期間には記録がありません'
                : 'この種目の完了済みセットがまだありません'}
            </p>
            {allSessionsCount > 0 && period !== 'all' ? (
              <Button rounded inline clear onClick={onShowAllPeriod}>
                全期間を表示
              </Button>
            ) : (
              <Button rounded inline clear onClick={onBackToOverview}>
                全体サマリーへ戻る
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="history-chart-title mb-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs! font-semibold! tracking-wide text-app-ink/55">
                  {descriptor.label}（
                  {activePoint ? '選択した記録日' : '期間ベスト'}）
                </h3>
                {activePoint ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectDate(activePoint.date)}
                      className="text-xs font-semibold text-app-action"
                    >
                      記録を開く ›
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectChartKey(null)}
                      className="text-xs font-medium text-app-ink/55"
                    >
                      解除
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-app-ink/50 tabular-nums">
                    {points.length}回記録
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
                <div className="flex items-baseline gap-1.5">
                  <strong
                    className={`text-[2.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums ${ACCENT_TEXT_CLASS[descriptor.accent]}`}
                  >
                    {(activePoint ?? bestPoint).formattedValue}
                  </strong>
                  <span className="text-sm font-semibold text-app-ink/65">
                    {(activePoint ?? bestPoint).unit}
                  </span>
                </div>
                {!activePoint && progressDelta && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                      progressDelta.improved
                        ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                        : 'bg-app-ink/8 text-app-ink/65'
                    }`}
                  >
                    {progressDelta.label}
                  </span>
                )}
              </div>

              <p className="mt-1! mb-0! text-xs text-app-ink/60 tabular-nums">
                {activePoint
                  ? `${activePoint.titleLabel} · ${activePoint.detailText}`
                  : `${bestPoint.titleLabel} · ${bestPoint.detailText}（${rangeCaption}）`}
              </p>
            </div>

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
                  mode="area"
                  data={chartData}
                  accent={descriptor.accent}
                  activeKey={activeChartKey}
                  isPace={metric === 'pace'}
                  onSelectKey={onSelectChartKey}
                />
              </Suspense>
            </div>

            <p className="history-chart-note mt-2! mb-0! text-[11px] text-app-ink/50">
              完了済みのセットを集計（ウォームアップ除外）。
              {metric === 'estimated_1rm'
                ? '推定1RMは 重量×(1+回数/40) による計算上の目安です。'
                : '点をタップするとその日の実績を確認できます。'}
            </p>
          </>
        )}
      </Block>

      {personalRecords.length > 0 && (
        <Block
          component="section"
          strong
          inset
          aria-label="自己ベスト"
          className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
        >
          <h3 className="mb-2 text-base font-semibold">自己ベスト（全期間）</h3>
          <div className="-mx-2 divide-y divide-app-ink/8">
            {personalRecords.map((record) => (
              <button
                key={record.label}
                type="button"
                onClick={() => onSelectDate(record.date)}
                className="flex min-h-13 w-full items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-ink/4"
              >
                <div className="min-w-0">
                  <span className="block text-sm font-semibold">
                    {record.label}
                  </span>
                  <span className="block text-xs text-app-ink/55 tabular-nums">
                    {record.caption}
                  </span>
                </div>
                <div className="flex shrink-0 items-baseline gap-1">
                  <strong className="text-lg font-bold tabular-nums">
                    {record.value}
                  </strong>
                  {record.unit && (
                    <span className="text-xs font-medium text-app-ink/60">
                      {record.unit}
                    </span>
                  )}
                  <span
                    className="ml-1 text-sm text-app-ink/40"
                    aria-hidden="true"
                  >
                    ›
                  </span>
                </div>
              </button>
            ))}
          </div>
        </Block>
      )}

      {recentSessions.length > 0 && (
        <Block
          component="section"
          strong
          inset
          aria-label="この種目の履歴"
          className="mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! p-4! sm:p-5!"
        >
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold">この種目の記録</h3>
            <span className="text-xs text-app-ink/55 tabular-nums">
              {filteredSessions.length}日分
            </span>
          </div>
          <div className="divide-y divide-app-ink/8">
            {recentSessions.map((session) => (
              <div key={session.date} className="py-3 first:pt-1 last:pb-0">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {dateLabel(session.date)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectDate(session.date)}
                    className="text-xs font-semibold text-app-action"
                  >
                    記録を開く ›
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {session.performed_sets.map((set, index) => (
                    <span
                      key={index}
                      className="rounded-lg bg-app-ink/6 px-2.5 py-1 text-xs font-medium tabular-nums"
                    >
                      <span className="mr-1 text-app-ink/45">{index + 1}.</span>
                      {formatPerformedSetChip(set, exercise)}
                      {set.rir !== null ? ` (RIR ${set.rir})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {filteredSessions.length > INITIAL_SESSION_LIST_LIMIT && (
            <div className="mt-3 text-center">
              <Button rounded inline clear onClick={onToggleShowAllSessions}>
                {showAllSessions
                  ? '表示を折りたたむ'
                  : `さらに表示（全${filteredSessions.length}日）`}
              </Button>
            </div>
          )}
        </Block>
      )}
    </div>
  );
}

export default AnalysisPanel;
