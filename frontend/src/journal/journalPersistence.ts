import type { JournalPatch } from '../../../shared/journalChanges';
import { API_PATHS } from '../../../shared/apiPaths';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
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

const toRevisionEtag = (revision?: number) =>
  revision !== undefined && revision > 0
    ? `${ETAG_QUOTE}${revision}${ETAG_QUOTE}`
    : undefined;

function buildQueryPath(
  basePath: string,
  params: Record<string, string | undefined>,
) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value) {
      query.set(key, value);
    }
  }

  return query.size > 0 ? `${basePath}?${query}` : basePath;
}

function fetchVersioned<T>(path: string, cachedRevision?: number) {
  const etag = toRevisionEtag(cachedRevision);

  return etag ? apiIfModified<T>(path, etag) : apiGet<T>(path);
}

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

export type { AnalyticsExerciseDetailData, AnalyticsOverviewData };

export function fetchHomeOverview(
  today: string,
  month: string,
  cachedRevision?: number,
) {
  return fetchVersioned<HomeOverviewData>(
    buildQueryPath(API_PATHS.home, { today, month }),
    cachedRevision,
  );
}

export function fetchRecordDay(date: string, cachedRevision?: number) {
  return fetchVersioned<RecordDayData>(
    buildQueryPath(API_PATHS.recordDay, { date }),
    cachedRevision,
  );
}

export function fetchExerciseContext(date: string, exerciseId: string) {
  return apiGet<ExercisePreviousData>(
    buildQueryPath(API_PATHS.exerciseContext, {
      date,
      exercise_id: exerciseId,
    }),
  );
}

export function fetchWorkoutCalendar(month: string) {
  return apiGet<WorkoutCalendarData>(
    buildQueryPath(API_PATHS.workoutCalendar, { month }),
  );
}

export function fetchHistoryPage(
  params: Record<string, string | undefined>,
  cachedRevision?: number,
) {
  return fetchVersioned<HistoryPageData>(
    buildQueryPath(API_PATHS.history, params),
    cachedRevision,
  );
}

export function fetchAnalyticsOverview(
  params: { start?: string; end?: string; muscle?: string },
  cachedRevision?: number,
) {
  return fetchVersioned<AnalyticsOverviewData>(
    buildQueryPath(API_PATHS.analyticsOverview, params),
    cachedRevision,
  );
}

export function fetchAnalyticsExerciseDetail(
  exerciseId: string,
  cachedRevision?: number,
) {
  return fetchVersioned<AnalyticsExerciseDetailData>(
    buildQueryPath(API_PATHS.analyticsExerciseDetail, {
      exercise_id: exerciseId,
    }),
    cachedRevision,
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
