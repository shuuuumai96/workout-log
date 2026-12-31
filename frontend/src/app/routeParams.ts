import { parseValidIsoDate } from '../lib/earlyFetch';

export const ROUTE_PATHS = {
  home: '/',
  record: '/record',
  recordExercises: '/record/exercises',
  history: '/history',
  analysis: '/analysis',
  settings: '/settings',
  exercises: '/exercises',
  templates: '/templates',
} as const;

export const RECORD_ROUTE_PATHS = new Set<string>([
  ROUTE_PATHS.record,
  ROUTE_PATHS.recordExercises,
]);

export type AnalysisInitialMetric = 'sets' | 'volume' | 'days' | 'cardio';

const VALID_ANALYSIS_METRICS = new Set<string>([
  'sets',
  'volume',
  'days',
  'cardio',
]);

/** URLのクエリ文字列から記録日・分析初期指標・対象種目IDを安全に解釈する。 */
export function parseRouteLocation(search: string, fallbackDate: string) {
  const params = new URLSearchParams(search);
  const date = parseValidIsoDate(params.get('date')) ?? fallbackDate;
  const metricParam = params.get('metric');
  const analysisMetric: AnalysisInitialMetric =
    metricParam && VALID_ANALYSIS_METRICS.has(metricParam)
      ? (metricParam as AnalysisInitialMetric)
      : 'sets';
  const analysisExerciseId = params.get('exercise')?.trim() || '';

  return { date, analysisMetric, analysisExerciseId };
}
