import { useAtomValue } from 'jotai';
import { Button } from 'konsta/react';
import { useCallback, useMemo, useState } from 'react';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import type { AnalyticsOverviewData } from '../../../../shared/schemas';
import { AnalysisOverviewSkeleton } from '../../components/LoadingSkeleton';
import { PageHeading } from '../../components/PageHeading';
import { RetryAlert } from '../../components/RetryAlert';
import {
  analyticsExerciseDetailResource,
  analyticsOverviewResource,
  exercisesAtom,
  journalRevisionAtom,
  useViewResource,
} from '../../journal';
import { AnalysisContext, type AnalysisContextValue } from './AnalysisContext';
import { AnalysisExerciseDetailView } from './AnalysisExerciseDetailView';
import { AnalysisOverviewView } from './AnalysisOverviewView';
import { AnalysisMetricTile } from './AnalysisPeriodBar';
import {
  buildExerciseChartPoints,
  buildOverviewBuckets,
  buildPersonalRecords,
  computeOverviewTotals,
  formatRangeCaption,
  metricsForExercise,
  resolvePeriodRange,
  selectQuickExercises,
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

export type AnalysisPageProps = {
  onSelectDate: (date: string) => void;
  initialMetric?: OverviewMetric;
  initialExerciseId?: string;
};

export default function AnalysisPage({
  onSelectDate,
  initialMetric = 'sets',
  initialExerciseId = '',
}: AnalysisPageProps) {
  const exercises = useAtomValue(exercisesAtom);
  const revision = useAtomValue(journalRevisionAtom);
  const exercisesById = useMemo(
    () => new Map(exercises.map((exercise) => [exercise.id, exercise])),
    [exercises],
  );
  const today = useMemo(() => localDate(), []);
  const [userPeriod, setUserPeriod] = useState<AnalysisPeriod | null>(null);
  const [autoFallbackAll, setAutoFallbackAll] = useState(false);
  const period: AnalysisPeriod = userPeriod ?? (autoFallbackAll ? 'all' : '3m');

  const [selectedExerciseId, setSelectedExerciseId] =
    useState(initialExerciseId);
  const [selectedMuscle, setSelectedMuscle] = useState('');
  const [overviewMetric, setOverviewMetric] =
    useState<OverviewMetric>(initialMetric);
  const [exerciseMetric, setExerciseMetric] =
    useState<ExerciseMetric>('estimated_1rm');
  const [activeChartKey, setActiveChartKey] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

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

  const overviewResource = useViewResource(
    analyticsOverviewResource,
    overviewParams,
    {
      revision,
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
    },
  );

  const detailResource = useViewResource(
    analyticsExerciseDetailResource,
    selectedExerciseId,
    {
      enabled: Boolean(selectedExerciseId),
      resetWhenDisabled: true,
      revision,
      fallback: null,
      errorMessage: '種目の分析データを読み込めませんでした。',
      logLabel: '種目別分析データの取得に失敗しました',
    },
  );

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

  const selectPeriod = useCallback((next: AnalysisPeriod) => {
    setUserPeriod(next);
    setActiveChartKey(null);
  }, []);

  const selectExercise = useCallback(
    (nextId: string) => {
      setSelectedExerciseId(nextId);
      setActiveChartKey(null);
      if (nextId) {
        const target = exercisesById.get(nextId);

        if (target) {
          const nextMetrics = metricsForExercise(target, []);

          if (nextMetrics[0]) {
            setExerciseMetric(nextMetrics[0].key);
          }
        }
      }
    },
    [exercisesById],
  );

  const toggleMuscle = useCallback((nextMuscle: string) => {
    setSelectedMuscle(nextMuscle);
    setActiveChartKey(null);
  }, []);

  const changeOverviewMetric = useCallback((next: OverviewMetric) => {
    setOverviewMetric(next);
    setActiveChartKey(null);
  }, []);

  const changeExerciseMetric = useCallback((next: ExerciseMetric) => {
    setExerciseMetric(next);
    setActiveChartKey(null);
  }, []);

  const quickExercises = useMemo(
    () =>
      selectQuickExercises(
        overviewResource.data.active_exercises,
        exercisesById,
        selectedExercise,
        QUICK_EXERCISE_LIMIT,
      ),
    [overviewResource.data.active_exercises, exercisesById, selectedExercise],
  );

  const overviewBucketsResult = useMemo(
    () => buildOverviewBuckets(overviewResource.data.daily, period, today),
    [overviewResource.data.daily, period, today],
  );

  const overviewTotals = useMemo(
    () => computeOverviewTotals(overviewResource.data.daily),
    [overviewResource.data.daily],
  );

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

  const contextValue = useMemo<AnalysisContextValue>(
    () => ({
      state: {
        period,
        activeChartKey,
        overview: {
          metric: overviewMetric,
          bucketsResult: overviewBucketsResult,
          totals: overviewTotals,
          muscles: overviewResource.data.muscles,
          highlights: overviewResource.data.exercises,
          exercisesById,
          selectedMuscle,
        },
        detail: selectedExercise
          ? {
              exercise: selectedExercise,
              loading: detailResource.loading && !detailResource.data,
              metrics: availableExerciseMetrics,
              metric: effectiveExerciseMetric,
              points: exerciseChartPoints,
              filteredSessions: filteredExerciseSessions,
              allSessionsCount: detailResource.data?.sessions.length ?? 0,
              personalRecords,
              rangeCaption: formatRangeCaption(range.start, range.end),
            }
          : null,
      },
      actions: {
        selectPeriod,
        selectChartKey: setActiveChartKey,
        changeOverviewMetric,
        changeExerciseMetric,
        toggleMuscle,
        selectExercise,
        selectDate: onSelectDate,
      },
    }),
    [
      period,
      activeChartKey,
      overviewMetric,
      overviewBucketsResult,
      overviewTotals,
      overviewResource.data.muscles,
      overviewResource.data.exercises,
      exercisesById,
      selectedMuscle,
      selectedExercise,
      detailResource.loading,
      detailResource.data,
      availableExerciseMetrics,
      effectiveExerciseMetric,
      exerciseChartPoints,
      filteredExerciseSessions,
      personalRecords,
      range.start,
      range.end,
      selectPeriod,
      changeOverviewMetric,
      changeExerciseMetric,
      toggleMuscle,
      selectExercise,
      onSelectDate,
    ],
  );

  const hasAnyRecordedHistory =
    overviewResource.data.active_exercises.length > 0 ||
    overviewResource.data.daily.length > 0;
  const activeError = selectedExercise
    ? detailResource.error
    : overviewResource.error;

  return (
    <div className="analysis-page">
      <PageHeading title="分析" className="mb-3" />
      <AnalysisContext value={contextValue}>
        <div className="history-analysis flex flex-col gap-3.5">
          {exercises.length > 0 && (
            <div
              role="group"
              aria-label="分析の対象"
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5"
            >
              <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto py-0.5 scrollbar-none [&::-webkit-scrollbar]:hidden">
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
                selectedExercise
                  ? detailResource.reload
                  : overviewResource.reload
              }
            />
          )}

          {!selectedExercise ? (
            !overviewResource.loaded ? (
              <AnalysisOverviewSkeleton />
            ) : !hasAnyRecordedHistory ? (
              overviewResource.error ? null : (
                <AnalysisMetricTile className="history-empty space-y-3 px-4! py-10! text-center">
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
                </AnalysisMetricTile>
              )
            ) : (
              <AnalysisOverviewView />
            )
          ) : (
            <AnalysisExerciseDetailView key={selectedExercise.id} />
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
      </AnalysisContext>
    </div>
  );
}
