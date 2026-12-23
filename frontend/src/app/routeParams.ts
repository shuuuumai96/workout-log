export const ROUTE_PATHS = {
  home: '/',
  record: '/record',
  recordExercises: '/record/exercises',
  history: '/history',
  settings: '/settings',
  exercises: '/exercises',
  templates: '/templates',
} as const;

export const RECORD_ROUTE_PATHS = new Set<string>([
  ROUTE_PATHS.record,
  ROUTE_PATHS.recordExercises,
]);

export type HistoryViewTab = 'history' | 'analysis';

export type HistoryInitialMetric = 'sets' | 'volume' | 'days' | 'cardio';

const VALID_HISTORY_METRICS = new Set<string>([
  'sets',
  'volume',
  'days',
  'cardio',
]);

function parseIsoDateParam(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }

  const parsed = new Date(`${value}T12:00:00Z`);

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

/** URLのクエリ文字列から記録日・履歴タブ・分析初期指標を安全に解釈する。 */
export function parseRouteLocation(search: string, fallbackDate: string) {
  const params = new URLSearchParams(search);
  const date = parseIsoDateParam(params.get('date')) ?? fallbackDate;
  const historyView: HistoryViewTab =
    params.get('tab') === 'analysis' ? 'analysis' : 'history';
  const metricParam = params.get('metric');
  const historyMetric: HistoryInitialMetric =
    metricParam && VALID_HISTORY_METRICS.has(metricParam)
      ? (metricParam as HistoryInitialMetric)
      : 'sets';

  return { date, historyView, historyMetric };
}
