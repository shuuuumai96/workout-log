import { localDate } from '../../../shared/domain';
import type {
  HistoryPageData,
  HomeOverviewData,
  RecordDayData,
} from '../../../shared/schemas';
import {
  fetchAnalyticsExerciseDetail,
  fetchAnalyticsOverview,
  fetchHistoryPage,
  fetchHomeOverview,
  fetchRecordDay,
  type AnalyticsExerciseDetailData,
  type AnalyticsOverviewData,
} from './journalPersistence';
import {
  CACHE_STORAGE_KEYS,
  DEFAULT_HISTORY_LIMIT,
  defaultAnalysisRange,
  parseValidIsoDate,
} from '../lib/earlyFetch';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import {
  createViewResource,
  isNonNegativeInt,
  isRecord,
  readStoredValidated,
  removeStorageKey,
  scheduleIdleTask,
  writeStorageJson,
} from './viewResource';

export { scheduleIdleTask } from './viewResource';

const HOME_STORAGE_KEY = CACHE_STORAGE_KEYS.home;
const HISTORY_STORAGE_KEY = CACHE_STORAGE_KEYS.history;
const RECORD_DAY_STORAGE_KEY = CACHE_STORAGE_KEYS.recordDay;
const ANALYTICS_OVERVIEW_STORAGE_KEY = CACHE_STORAGE_KEYS.analyticsOverview;
const MAX_HOME_ENTRIES = 12;
const MAX_HISTORY_ENTRIES = 16;
const MAX_ANALYTICS_ENTRIES = 16;

type HomeOverviewParams = {
  today: string;
  month: string;
};

type StoredHomeEntry = {
  today: string;
  month: string;
  data: HomeOverviewData;
};

type AnalyticsOverviewParams = {
  start?: string;
  end?: string;
  muscle?: string;
};

type StoredAnalyticsOverviewEntry = {
  start: string;
  end: string;
  muscle: string;
  data: AnalyticsOverviewData;
};

/**
 * ホーム・履歴・分析・日別記録の読み取りキャッシュ群。
 * リビジョン照合により自端末／他端末で更新が進んだ古いエントリを自動で無効化し、
 * デフォルト条件（初期表示で最も頻繁に開く画面）だけを `localStorage` に永続化して再訪時の即描画を実現する。
 */
export function homeCacheKey(today: string, month: string) {
  return `${today}:${month}`;
}

export function historyCacheKey(params: Record<string, string | undefined>) {
  const entries = Object.entries(params)
    .filter(([, value]) => Boolean(value))
    .sort(([a], [b]) => a.localeCompare(b));

  return new URLSearchParams(entries as [string, string][]).toString();
}

function isDefaultHistoryParams(params: Record<string, string | undefined>) {
  return (
    !params.start &&
    !params.end &&
    !params.exercise_id &&
    !params.muscle &&
    (!params.completion || params.completion === 'all') &&
    !params.cursor &&
    !params.until_date &&
    (params.limit === DEFAULT_HISTORY_LIMIT || !params.limit)
  );
}

function isDefaultAnalyticsOverviewParams(params: AnalyticsOverviewParams) {
  const defaultRange = defaultAnalysisRange(localDate());

  return (
    !params.muscle &&
    params.start === defaultRange.start &&
    params.end === defaultRange.end
  );
}

function isHomeOverviewData(value: unknown): value is HomeOverviewData {
  return (
    isRecord(value) &&
    isNonNegativeInt(value.revision) &&
    isNonNegativeInt(value.completedDaysCount) &&
    isNonNegativeInt(value.currentMonthDaysCount) &&
    isNonNegativeInt(value.displayedMonthDaysCount) &&
    Array.isArray(value.monthSummaries) &&
    Array.isArray(value.recent) &&
    (value.today === null || isRecord(value.today)) &&
    typeof value.volume === 'number' &&
    Number.isFinite(value.volume) &&
    value.volume >= 0 &&
    isNonNegativeInt(value.cardioSeconds) &&
    Array.isArray(value.week) &&
    Array.isArray(value.totals)
  );
}

function isStoredHomeEntry(value: unknown): value is StoredHomeEntry {
  return (
    isRecord(value) &&
    typeof value.today === 'string' &&
    typeof value.month === 'string' &&
    isHomeOverviewData(value.data)
  );
}

function isHistoryPageData(value: unknown): value is HistoryPageData {
  return (
    isRecord(value) &&
    isNonNegativeInt(value.revision) &&
    isNonNegativeInt(value.totalRecordedDays) &&
    Array.isArray(value.dates) &&
    (value.nextCursor === null || typeof value.nextCursor === 'string') &&
    Array.isArray(value.workouts) &&
    Array.isArray(value.workout_exercises) &&
    Array.isArray(value.sets) &&
    isRecord(value.previousByLink)
  );
}

function isAnalyticsOverviewData(
  value: unknown,
): value is AnalyticsOverviewData {
  return (
    isRecord(value) &&
    isNonNegativeInt(value.revision) &&
    Array.isArray(value.daily) &&
    Array.isArray(value.muscles) &&
    Array.isArray(value.exercises) &&
    Array.isArray(value.active_exercises)
  );
}

function isStoredAnalyticsOverviewEntry(
  value: unknown,
): value is StoredAnalyticsOverviewEntry {
  return (
    isRecord(value) &&
    typeof value.start === 'string' &&
    typeof value.end === 'string' &&
    typeof value.muscle === 'string' &&
    isAnalyticsOverviewData(value.data)
  );
}

function isRecordDayData(value: unknown): value is RecordDayData {
  return (
    isRecord(value) &&
    isNonNegativeInt(value.revision) &&
    typeof value.date === 'string' &&
    (value.workout === null || isRecord(value.workout)) &&
    Array.isArray(value.workout_exercises) &&
    Array.isArray(value.sets) &&
    Array.isArray(value.previous) &&
    isRecord(value.lastUsed)
  );
}

const homeOverviewResource = createViewResource<
  HomeOverviewParams,
  HomeOverviewData,
  StoredHomeEntry
>({
  maxEntries: MAX_HOME_ENTRIES,
  cacheKey: ({ today, month }) => homeCacheKey(today, month),
  getRevision: (data) => data.revision,
  fetch: ({ today, month }, cachedRevision) =>
    fetchHomeOverview(today, month, cachedRevision),
  storage: {
    key: HOME_STORAGE_KEY,
    label: 'ホームキャッシュ',
    shouldPersist: ({ today, month }) => month === today.slice(0, 7),
    isValid: isStoredHomeEntry,
    match: (stored, { today, month }) =>
      stored.today === today && stored.month === month
        ? stored.data
        : undefined,
    serialize: ({ today, month }, data) => ({ today, month, data }),
  },
});

const historyPageResource = createViewResource<
  Record<string, string | undefined>,
  HistoryPageData
>({
  maxEntries: MAX_HISTORY_ENTRIES,
  cacheKey: historyCacheKey,
  getRevision: (data) => data.revision,
  fetch: (params, cachedRevision) => fetchHistoryPage(params, cachedRevision),
  storage: {
    key: HISTORY_STORAGE_KEY,
    label: '履歴キャッシュ',
    shouldPersist: isDefaultHistoryParams,
    isValid: isHistoryPageData,
    match: (stored) => stored,
    serialize: (_params, data) => data,
  },
});

const analyticsOverviewResource = createViewResource<
  AnalyticsOverviewParams,
  AnalyticsOverviewData,
  StoredAnalyticsOverviewEntry
>({
  maxEntries: MAX_ANALYTICS_ENTRIES,
  cacheKey: historyCacheKey,
  getRevision: (data) => data.revision,
  fetch: (params, cachedRevision) =>
    fetchAnalyticsOverview(params, cachedRevision),
  storage: {
    key: ANALYTICS_OVERVIEW_STORAGE_KEY,
    label: '分析概要キャッシュ',
    shouldPersist: isDefaultAnalyticsOverviewParams,
    isValid: isStoredAnalyticsOverviewEntry,
    match: (stored, params) =>
      stored.start === (params.start ?? '') &&
      stored.end === (params.end ?? '') &&
      stored.muscle === (params.muscle ?? '')
        ? stored.data
        : undefined,
    serialize: (params, data) => ({
      start: params.start ?? '',
      end: params.end ?? '',
      muscle: params.muscle ?? '',
      data,
    }),
  },
});

const analyticsExerciseDetailResource = createViewResource<
  string,
  AnalyticsExerciseDetailData
>({
  maxEntries: MAX_ANALYTICS_ENTRIES,
  cacheKey: (exerciseId) => exerciseId,
  getRevision: (data) => data.revision,
  fetch: (exerciseId, cachedRevision) =>
    fetchAnalyticsExerciseDetail(exerciseId, cachedRevision),
});

const recordDayPreloads = new Map<string, Promise<RecordDayData | undefined>>();
let cancelRecordDayWrite: (() => void) | undefined;
let pendingRecordDayWrite: RecordDayData | undefined;

export function getCachedHomeOverview(today: string, month: string) {
  return homeOverviewResource.getCached({ today, month });
}

export function loadHomeOverviewCached(
  today: string,
  month: string,
  expectedRevision?: number,
) {
  return homeOverviewResource.load({ today, month }, expectedRevision);
}

export function getCachedHistoryPage(
  params: Record<string, string | undefined>,
) {
  return historyPageResource.getCached(params);
}

export function loadHistoryPageCached(
  params: Record<string, string | undefined>,
  expectedRevision?: number,
) {
  return historyPageResource.load(params, expectedRevision);
}

export function getCachedAnalyticsOverview(params: AnalyticsOverviewParams) {
  return analyticsOverviewResource.getCached(params);
}

export function loadAnalyticsOverviewCached(
  params: AnalyticsOverviewParams,
  expectedRevision?: number,
) {
  return analyticsOverviewResource.load(params, expectedRevision);
}

export function getCachedAnalyticsExerciseDetail(exerciseId: string) {
  return analyticsExerciseDetailResource.getCached(exerciseId);
}

export function loadAnalyticsExerciseDetailCached(
  exerciseId: string,
  expectedRevision: number,
) {
  return analyticsExerciseDetailResource.load(exerciseId, expectedRevision);
}

export function getCachedRecordDay(date: string): RecordDayData | undefined {
  if (pendingRecordDayWrite?.date === date) {
    return pendingRecordDayWrite;
  }

  const parsed = readStoredValidated(
    RECORD_DAY_STORAGE_KEY,
    '日別記録キャッシュ',
    isRecordDayData,
  );

  return parsed && parsed.date === date ? parsed : undefined;
}

export function flushRecordDayCache() {
  cancelRecordDayWrite?.();
  cancelRecordDayWrite = undefined;
  if (!pendingRecordDayWrite || typeof localStorage === 'undefined') {
    pendingRecordDayWrite = undefined;

    return;
  }

  const data = pendingRecordDayWrite;

  pendingRecordDayWrite = undefined;
  writeStorageJson(RECORD_DAY_STORAGE_KEY, data, '日別記録キャッシュ');
}

export function writeCachedRecordDay(data: RecordDayData) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  pendingRecordDayWrite = data;
  cancelRecordDayWrite?.();
  cancelRecordDayWrite = scheduleIdleTask(flushRecordDayCache);
}

export function preloadRecordDay(date: string) {
  if (recordDayPreloads.has(date)) {
    return;
  }

  const cached = getCachedRecordDay(date);
  const promise = fetchRecordDay(date, cached?.revision);

  promise.catch((error) => {
    logClassifiedError(
      '日別記録のプリロードに失敗しました',
      error,
      isExpectedRequestError,
    );
  });
  recordDayPreloads.set(date, promise);
}

export function consumePreloadedRecordDay(
  date: string,
): Promise<RecordDayData | undefined> | undefined {
  const preloaded = recordDayPreloads.get(date);

  if (preloaded) {
    recordDayPreloads.delete(date);
  }

  return preloaded;
}

type RoutePreloader = (search: string, today: string) => void;

const preloadRecordRoute: RoutePreloader = (search, today) => {
  const date =
    parseValidIsoDate(new URLSearchParams(search).get('date')) ?? today;

  preloadRecordDay(date);
};

const HISTORY_TAB_PRELOADERS: Record<
  'analysis' | 'history',
  (today: string) => void
> = {
  analysis: (today) => {
    void loadAnalyticsOverviewCached(defaultAnalysisRange(today)).catch(
      (error) => {
        logClassifiedError(
          '初期ルートの分析概要プリロードに失敗しました',
          error,
          isExpectedRequestError,
        );
      },
    );
  },
  history: () => {
    void loadHistoryPageCached({
      completion: 'all',
      limit: DEFAULT_HISTORY_LIMIT,
    }).catch((error) => {
      logClassifiedError(
        '初期ルートの履歴一覧プリロードに失敗しました',
        error,
        isExpectedRequestError,
      );
    });
  },
};

const ROUTE_PRELOADERS: Record<string, RoutePreloader> = {
  '/': (_search, today) => {
    void loadHomeOverviewCached(today, today.slice(0, 7)).catch((error) => {
      logClassifiedError(
        '初期ルートのホーム概要プリロードに失敗しました',
        error,
        isExpectedRequestError,
      );
    });
  },
  '/record': preloadRecordRoute,
  '/record/exercises': preloadRecordRoute,
  '/history': (search, today) => {
    const tab =
      new URLSearchParams(search).get('tab') === 'analysis'
        ? 'analysis'
        : 'history';

    HISTORY_TAB_PRELOADERS[tab](today);
  },
};

export function preloadInitialRoute(
  pathname: string,
  search: string,
  today: string,
) {
  if (Object.hasOwn(ROUTE_PRELOADERS, pathname)) {
    ROUTE_PRELOADERS[pathname](search, today);
  }
}

export function clearViewCaches() {
  cancelRecordDayWrite?.();
  cancelRecordDayWrite = undefined;
  pendingRecordDayWrite = undefined;
  homeOverviewResource.clear();
  historyPageResource.clear();
  analyticsOverviewResource.clear();
  analyticsExerciseDetailResource.clear();
  recordDayPreloads.clear();
  removeStorageKey(RECORD_DAY_STORAGE_KEY, '日別記録キャッシュ');
}
