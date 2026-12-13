import type { JournalPatch } from '../../../shared/journalChanges';
import { API_PATHS } from '../../../shared/apiPaths';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AnalyticsSummaryRow,
  BootstrapData,
  ExercisePreviousData,
  HistoryPageData,
  HomeOverviewData,
  MutationInspectPayload,
  RecordDayData,
  WorkoutCalendarData,
} from '../../../shared/schemas';
import {
  api,
  ApiError,
  apiGet,
  apiIfModified,
  type ConflictPayload,
} from '../lib/api';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';

const ETAG_QUOTE = '"';
let pendingPreload:
  { etag?: string; promise: Promise<BootstrapData | undefined> } | undefined;

const toEtag = (cached?: BootstrapData) =>
  cached ? `${ETAG_QUOTE}${cached.revision}${ETAG_QUOTE}` : undefined;

export function preloadBootstrap(cached?: BootstrapData) {
  const etag = toEtag(cached);
  const promise = apiIfModified<BootstrapData>(API_PATHS.bootstrap, etag);

  promise.catch((error) => {
    logClassifiedError(
      '初期マスターデータのプリロードに失敗しました',
      error,
      isExpectedRequestError,
    );
  });
  pendingPreload = { etag, promise };
}

export async function fetchBootstrap(
  cached?: BootstrapData,
): Promise<BootstrapData> {
  const etag = toEtag(cached);
  const preloaded =
    pendingPreload && pendingPreload.etag === etag
      ? pendingPreload.promise
      : undefined;

  pendingPreload = undefined;
  const latest = await (preloaded ??
    apiIfModified<BootstrapData>(API_PATHS.bootstrap, etag));

  return latest ?? cached!;
}

export type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AnalyticsSummaryRow,
};

const toRevisionEtag = (revision?: number) =>
  revision !== undefined && revision > 0
    ? `${ETAG_QUOTE}${revision}${ETAG_QUOTE}`
    : undefined;

export function fetchHomeOverview(
  today: string,
  month: string,
  cachedRevision?: number,
) {
  const query = new URLSearchParams({ today, month });
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<HomeOverviewData>(`${API_PATHS.home}?${query}`, etag)
    : apiGet<HomeOverviewData>(`${API_PATHS.home}?${query}`);
}

export function fetchRecordDay(date: string, cachedRevision?: number) {
  const query = new URLSearchParams({ date });
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<RecordDayData>(`${API_PATHS.recordDay}?${query}`, etag)
    : apiGet<RecordDayData>(`${API_PATHS.recordDay}?${query}`);
}

export function fetchExerciseContext(date: string, exerciseId: string) {
  const query = new URLSearchParams({ date, exercise_id: exerciseId });

  return apiGet<ExercisePreviousData>(`${API_PATHS.exerciseContext}?${query}`);
}

export function fetchWorkoutCalendar(month: string) {
  const query = new URLSearchParams({ month });

  return apiGet<WorkoutCalendarData>(`${API_PATHS.workoutCalendar}?${query}`);
}

export function fetchHistoryPage(
  params: Record<string, string | undefined>,
  cachedRevision?: number,
) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      query.set(key, value);
    }
  }

  const suffix = query.size > 0 ? `?${query}` : '';
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<HistoryPageData>(`${API_PATHS.history}${suffix}`, etag)
    : apiGet<HistoryPageData>(`${API_PATHS.history}${suffix}`);
}

export function fetchAnalyticsSummary(
  params: Record<string, string | undefined>,
  cachedRevision?: number,
) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      query.set(key, value);
    }
  }

  const suffix = query.size > 0 ? `?${query}` : '';
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<AnalyticsSummaryRow[]>(
        `${API_PATHS.analyticsSummary}${suffix}`,
        etag,
      )
    : apiGet<AnalyticsSummaryRow[]>(`${API_PATHS.analyticsSummary}${suffix}`);
}

export function fetchAnalyticsOverview(
  params: { start?: string; end?: string; muscle?: string },
  cachedRevision?: number,
) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      query.set(key, value);
    }
  }

  const suffix = query.size > 0 ? `?${query}` : '';
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<AnalyticsOverviewData>(
        `${API_PATHS.analyticsOverview}${suffix}`,
        etag,
      )
    : apiGet<AnalyticsOverviewData>(`${API_PATHS.analyticsOverview}${suffix}`);
}

export function fetchAnalyticsExerciseDetail(
  exerciseId: string,
  cachedRevision?: number,
) {
  const query = new URLSearchParams({ exercise_id: exerciseId });
  const etag = toRevisionEtag(cachedRevision);

  return etag
    ? apiIfModified<AnalyticsExerciseDetailData>(
        `${API_PATHS.analyticsExerciseDetail}?${query}`,
        etag,
      )
    : apiGet<AnalyticsExerciseDetailData>(
        `${API_PATHS.analyticsExerciseDetail}?${query}`,
      );
}

export function inspectMutationScope(scope: MutationInspectPayload) {
  return api<ConflictPayload>(API_PATHS.mutationsInspect, scope);
}

/**
 * 変更行のみのバッチを送信する。
 * サーバー反映後の応答欠落時は同じmutation_idで1回即時再送し、サーバー側の冪等テーブルで確定させる。
 */
export async function saveMutationBatch(
  mutationId: string,
  changes: JournalPatch,
): Promise<number> {
  const payload = {
    mutation_id: mutationId,
    before: changes.before,
    after: changes.after,
  };

  try {
    const { revision } = await api<{ revision: number }>(
      API_PATHS.mutations,
      payload,
    );

    return revision;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }

    const { revision } = await api<{ revision: number }>(
      API_PATHS.mutations,
      payload,
    );

    return revision;
  }
}
