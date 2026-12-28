import { createContext, use } from 'react';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsExerciseHighlightData,
  AnalyticsMuscleSummaryData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import type {
  AnalysisPeriod,
  buildExerciseChartPoints,
  buildOverviewBuckets,
  buildPersonalRecords,
  ExerciseMetric,
  metricsForExercise,
  OverviewMetric,
  OverviewTotals,
} from './analyticsModel';

export type AnalysisOverviewContextData = {
  metric: OverviewMetric;
  bucketsResult: ReturnType<typeof buildOverviewBuckets>;
  totals: OverviewTotals;
  muscles: readonly AnalyticsMuscleSummaryData[];
  highlights: readonly AnalyticsExerciseHighlightData[];
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  selectedMuscle: string;
};

export type AnalysisDetailContextData = {
  exercise: ExerciseRecord;
  loading: boolean;
  metrics: ReturnType<typeof metricsForExercise>;
  metric: ExerciseMetric;
  points: ReturnType<typeof buildExerciseChartPoints>;
  filteredSessions: AnalyticsExerciseDetailData['sessions'];
  allSessionsCount: number;
  personalRecords: ReturnType<typeof buildPersonalRecords>;
  rangeCaption: string;
};

export type AnalysisContextValue = {
  state: {
    period: AnalysisPeriod;
    activeChartKey: string | null;
    overview: AnalysisOverviewContextData;
    detail: AnalysisDetailContextData | null;
  };
  actions: {
    selectPeriod: (next: AnalysisPeriod) => void;
    selectChartKey: (key: string | null) => void;
    changeOverviewMetric: (next: OverviewMetric) => void;
    changeExerciseMetric: (next: ExerciseMetric) => void;
    toggleMuscle: (muscle: string) => void;
    selectExercise: (exerciseId: string) => void;
    selectDate: (date: string) => void;
  };
};

/**
 * 分析タブ全体の状態と操作を React 19 Context で提供し、
 * `AnalysisOverviewView` / `AnalysisExerciseDetailView` への多段 prop drilling を解消する。
 */
export const AnalysisContext = createContext<AnalysisContextValue | null>(null);

export function useAnalysisContext(): AnalysisContextValue {
  const value = use(AnalysisContext);

  if (!value) {
    throw new Error('useAnalysisContext must be used within AnalysisContext');
  }

  return value;
}
