import { Button } from 'konsta/react';
import { useMemo, useState } from 'react';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import type {
  AnalyticsActiveExerciseData,
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { RetryAlert } from '../../components/RetryAlert';
import {
  getCachedAnalyticsExerciseDetail,
  getCachedAnalyticsOverview,
  loadAnalyticsExerciseDetailCached,
  loadAnalyticsOverviewCached,
  useCachedResource,
} from '../../journal';
import { AnalysisExerciseDetailView } from './AnalysisExerciseDetailView';
import {
  AnalysisOverviewView,
  type OverviewTotals,
} from './AnalysisOverviewView';
import { AnalysisCard } from './AnalysisShared';
import {
  buildExerciseChartPoints,
  buildOverviewBuckets,
  buildPersonalRecords,
  formatRangeCaption,
  metricsForExercise,
  resolvePeriodRange,
  type AnalysisPeriod,
  type ExerciseMetric,
  type OverviewMetric,
} from './analyticsModel';
import { ExercisePickerSheet } from './ExercisePickerSheet';

const QUICK_EXERCISE_LIMIT = 6;

const EMPTY_OVERVIEW: AnalyticsOverviewData = {
  revision: 0,
  daily: [],
  muscles: [],
  exercises: [],
  active_exercises: [],
};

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

  const overviewResource = useCachedResource<AnalyticsOverviewData>({
    cacheKey: `${overviewParams.start ?? ''}|${overviewParams.end ?? ''}|${overviewParams.muscle ?? ''}`,
    revision,
    readCache: () => getCachedAnalyticsOverview(overviewParams)?.data,
    load: () => loadAnalyticsOverviewCached(overviewParams, revision),
    fallback: EMPTY_OVERVIEW,
    errorMessage: '分析データを読み込めませんでした。',
    logLabel: '全体分析データの取得に失敗しました',
    shouldCommit: (data) => {
      if (
        userPeriod === null &&
        !autoFallbackAll &&
        !selectedMuscle &&
        data.daily.length === 0 &&
        data.active_exercises.length > 0
      ) {
        setAutoFallbackAll(true);

        return false;
      }

      return true;
    },
  });

  const detailResource = useCachedResource<AnalyticsExerciseDetailData | null>({
    enabled: Boolean(selectedExerciseId),
    resetWhenDisabled: true,
    cacheKey: selectedExerciseId,
    revision,
    readCache: () =>
      selectedExerciseId
        ? getCachedAnalyticsExerciseDetail(selectedExerciseId)?.data
        : undefined,
    load: () => loadAnalyticsExerciseDetailCached(selectedExerciseId, revision),
    fallback: null,
    errorMessage: '種目の分析データを読み込めませんでした。',
    logLabel: '種目別分析データの取得に失敗しました',
  });

  const selectedExercise = selectedExerciseId
    ? exercisesById.get(selectedExerciseId)
    : undefined;

  const availableExerciseMetrics = useMemo(() => {
    if (!selectedExercise) {
      return [];
    }

    return metricsForExercise(
      selectedExercise,
      detailResource.data?.sessions ?? [],
    );
  }, [selectedExercise, detailResource.data]);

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
    const activeIds = overviewResource.data.active_exercises.map(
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
  }, [overviewResource.data.active_exercises, exercisesById, selectedExercise]);

  const overviewBucketsResult = useMemo(
    () => buildOverviewBuckets(overviewResource.data.daily, period, today),
    [overviewResource.data.daily, period, today],
  );

  const overviewTotals = useMemo<OverviewTotals>(() => {
    let totalDays = 0;
    let totalSets = 0;
    let strengthSets = 0;
    let cardioSets = 0;
    let totalVolume = 0;
    let totalCardioSeconds = 0;
    let totalDistanceKm = 0;

    for (const day of overviewResource.data.daily) {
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
  }, [overviewResource.data.daily]);

  const filteredExerciseSessions = useMemo(() => {
    const all = detailResource.data?.sessions ?? [];

    return all.filter(
      (session) => session.date >= range.start && session.date <= range.end,
    );
  }, [detailResource.data, range.start, range.end]);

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
    if (!selectedExercise || !detailResource.data) {
      return [];
    }

    return buildPersonalRecords(selectedExercise, detailResource.data.sessions);
  }, [selectedExercise, detailResource.data]);

  const hasAnyRecordedHistory =
    overviewResource.data.active_exercises.length > 0 ||
    overviewResource.data.daily.length > 0;
  const activeError = selectedExercise
    ? detailResource.error
    : overviewResource.error;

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
        <RetryAlert
          message={activeError}
          className="rounded-2xl"
          onRetry={
            selectedExercise ? detailResource.reload : overviewResource.reload
          }
        />
      )}

      {!selectedExercise ? (
        !overviewResource.loaded ? null : !hasAnyRecordedHistory ? (
          overviewResource.error ? null : (
            <AnalysisCard
              compact
              className="history-empty space-y-3 px-4! py-10! text-center"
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
            </AnalysisCard>
          )
        ) : (
          <AnalysisOverviewView
            metric={overviewMetric}
            onChangeMetric={(next) => {
              setOverviewMetric(next);
              setActiveChartKey(null);
            }}
            bucketsResult={overviewBucketsResult}
            totals={overviewTotals}
            muscles={overviewResource.data.muscles}
            highlights={overviewResource.data.exercises}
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
        <AnalysisExerciseDetailView
          exercise={selectedExercise}
          loading={detailResource.loading && !detailResource.data}
          metrics={availableExerciseMetrics}
          metric={effectiveExerciseMetric}
          onChangeMetric={(next) => {
            setExerciseMetric(next);
            setActiveChartKey(null);
          }}
          points={exerciseChartPoints}
          filteredSessions={filteredExerciseSessions}
          allSessionsCount={detailResource.data?.sessions.length ?? 0}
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
          activeExercises={overviewResource.data.active_exercises}
          selectedExerciseId={selectedExerciseId}
          onSelect={selectExercise}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

export default AnalysisPanel;
