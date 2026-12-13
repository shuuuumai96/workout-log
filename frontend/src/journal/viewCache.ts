import type {
  HistoryPageData,
  HomeOverviewData,
  RecordDayData,
} from '../../../shared/schemas';
import {
  fetchAnalyticsExerciseDetail,
  fetchAnalyticsOverview,
  fetchAnalyticsSummary,
  fetchHistoryPage,
  fetchHomeOverview,
  fetchRecordDay,
  type AnalyticsExerciseDetailData,
  type AnalyticsOverviewData,
  type AnalyticsSummaryRow,
} from './journalPersistence';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';

const HOME_STORAGE_KEY = 'workout-log-home:v2';
const HISTORY_STORAGE_KEY = 'workout-log-history:v2';
const RECORD_DAY_STORAGE_KEY = 'workout-log-record-day:v2';
const MAX_HOME_ENTRIES = 12;
const MAX_HISTORY_ENTRIES = 16;
const MAX_ANALYTICS_ENTRIES = 16;
const DEFAULT_HISTORY_LIMIT = '40';

type CacheEntry<T> = {
  revision: number;
  data: T;
};

const homeMemory = new Map<string, CacheEntry<HomeOverviewData>>();
const homeInflight = new Map<string, Promise<HomeOverviewData>>();

const historyMemory = new Map<string, CacheEntry<HistoryPageData>>();
const historyInflight = new Map<string, Promise<HistoryPageData>>();

const analyticsMemory = new Map<string, CacheEntry<AnalyticsSummaryRow[]>>();
const analyticsInflight = new Map<string, Promise<AnalyticsSummaryRow[]>>();

const overviewMemory = new Map<string, CacheEntry<AnalyticsOverviewData>>();
const overviewInflight = new Map<string, Promise<AnalyticsOverviewData>>();

const exerciseDetailMemory = new Map<
  string,
  CacheEntry<AnalyticsExerciseDetailData>
>();
const exerciseDetailInflight = new Map<
  string,
  Promise<AnalyticsExerciseDetailData>
>();

const recordDayPreloads = new Map<string, Promise<RecordDayData | undefined>>();

function setBounded<K, V>(map: Map<K, V>, key: K, value: V, limit: number) {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;

    if (oldest === undefined) {
      break;
    }

    map.delete(oldest);
  }
}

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function removeStorageKey(key: string, label: string) {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    logClassifiedError(
      `${label}の削除に失敗しました`,
      error,
      isStorageConstraintError,
    );
  }
}

function readStoredValidated<T>(
  key: string,
  label: string,
  isValid: (value: unknown) => value is T,
): T | undefined {
  if (typeof localStorage === 'undefined') {
    return undefined;
  }

  let raw: string | null;

  try {
    raw = localStorage.getItem(key);
  } catch (error) {
    logClassifiedError(
      `${label}の読み出しに失敗しました`,
      error,
      isStorageConstraintError,
    );

    return undefined;
  }

  if (!raw) {
    return undefined;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    if (error instanceof SyntaxError) {
      logRecoverable(`${label}が破損していたため破棄します`, error);
      removeStorageKey(key, label);

      return undefined;
    }

    throw error;
  }

  if (!isValid(parsed)) {
    logRecoverable(`${label}の形式が一致しないため破棄します`, { key });
    removeStorageKey(key, label);

    return undefined;
  }

  return parsed;
}

function writeStorageJson(key: string, value: unknown, label: string) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  const serialized = JSON.stringify(value);

  try {
    localStorage.setItem(key, serialized);
  } catch (error) {
    logClassifiedError(
      `${label}の保存に失敗しました`,
      error,
      isStorageConstraintError,
    );
  }
}

function isHomeOverviewData(value: unknown): value is HomeOverviewData {
  if (!isRecord(value)) {
    return false;
  }

  return (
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

type StoredHomeEntry = {
  today: string;
  month: string;
  data: HomeOverviewData;
};

function isStoredHomeEntry(value: unknown): value is StoredHomeEntry {
  return (
    isRecord(value) &&
    typeof value.today === 'string' &&
    typeof value.month === 'string' &&
    isHomeOverviewData(value.data)
  );
}

function readStoredHome(
  today: string,
  month: string,
): CacheEntry<HomeOverviewData> | undefined {
  const parsed = readStoredValidated(
    HOME_STORAGE_KEY,
    'ホームキャッシュ',
    isStoredHomeEntry,
  );

  if (parsed && parsed.today === today && parsed.month === month) {
    return { revision: parsed.data.revision, data: parsed.data };
  }

  return undefined;
}

let cancelHomeWrite: (() => void) | undefined;
let cancelHistoryWrite: (() => void) | undefined;
let cancelRecordDayWrite: (() => void) | undefined;
let pendingRecordDayWrite: RecordDayData | undefined;

function isRecordDayData(value: unknown): value is RecordDayData {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNonNegativeInt(value.revision) &&
    typeof value.date === 'string' &&
    (value.workout === null || isRecord(value.workout)) &&
    Array.isArray(value.workout_exercises) &&
    Array.isArray(value.sets) &&
    Array.isArray(value.previous) &&
    isRecord(value.lastUsed)
  );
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

function writeStoredHome(today: string, month: string, data: HomeOverviewData) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  cancelHomeWrite?.();
  cancelHomeWrite = scheduleIdleTask(() => {
    cancelHomeWrite = undefined;
    writeStorageJson(
      HOME_STORAGE_KEY,
      { today, month, data },
      'ホームキャッシュ',
    );
  });
}

function isHistoryPageData(value: unknown): value is HistoryPageData {
  if (!isRecord(value)) {
    return false;
  }

  return (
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

function readStoredHistory(): CacheEntry<HistoryPageData> | undefined {
  const parsed = readStoredValidated(
    HISTORY_STORAGE_KEY,
    '履歴キャッシュ',
    isHistoryPageData,
  );

  return parsed ? { revision: parsed.revision, data: parsed } : undefined;
}

function writeStoredHistory(data: HistoryPageData) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  cancelHistoryWrite?.();
  cancelHistoryWrite = scheduleIdleTask(() => {
    cancelHistoryWrite = undefined;
    writeStorageJson(HISTORY_STORAGE_KEY, data, '履歴キャッシュ');
  });
}

export function getCachedHomeOverview(
  today: string,
  month: string,
): CacheEntry<HomeOverviewData> | undefined {
  const key = homeCacheKey(today, month);
  const inMemory = homeMemory.get(key);

  if (inMemory) {
    return inMemory;
  }

  if (month === today.slice(0, 7)) {
    const stored = readStoredHome(today, month);

    if (stored) {
      setBounded(homeMemory, key, stored, MAX_HOME_ENTRIES);

      return stored;
    }
  }

  return undefined;
}

export function loadHomeOverviewCached(
  today: string,
  month: string,
  expectedRevision?: number,
): Promise<HomeOverviewData> {
  const key = homeCacheKey(today, month);
  const cached = getCachedHomeOverview(today, month);

  if (
    cached &&
    expectedRevision !== undefined &&
    expectedRevision > 0 &&
    cached.revision === expectedRevision
  ) {
    return Promise.resolve(cached.data);
  }

  const existing = homeInflight.get(key);

  if (existing) {
    return existing;
  }

  const request = fetchHomeOverview(today, month, cached?.revision)
    .then((result) => {
      const resolved = result ?? cached!.data;

      setBounded(
        homeMemory,
        key,
        { revision: resolved.revision, data: resolved },
        MAX_HOME_ENTRIES,
      );
      if (month === today.slice(0, 7)) {
        writeStoredHome(today, month, resolved);
      }

      return resolved;
    })
    .finally(() => {
      homeInflight.delete(key);
    });

  homeInflight.set(key, request);

  return request;
}

export function getCachedHistoryPage(
  params: Record<string, string | undefined>,
): CacheEntry<HistoryPageData> | undefined {
  const key = historyCacheKey(params);
  const inMemory = historyMemory.get(key);

  if (inMemory) {
    return inMemory;
  }

  if (isDefaultHistoryParams(params)) {
    const stored = readStoredHistory();

    if (stored) {
      setBounded(historyMemory, key, stored, MAX_HISTORY_ENTRIES);

      return stored;
    }
  }

  return undefined;
}

export function loadHistoryPageCached(
  params: Record<string, string | undefined>,
  expectedRevision?: number,
): Promise<HistoryPageData> {
  const key = historyCacheKey(params);
  const cached = getCachedHistoryPage(params);

  if (
    cached &&
    expectedRevision !== undefined &&
    expectedRevision > 0 &&
    cached.revision === expectedRevision
  ) {
    return Promise.resolve(cached.data);
  }

  const existing = historyInflight.get(key);

  if (existing) {
    return existing;
  }

  const request = fetchHistoryPage(params, cached?.revision)
    .then((result) => {
      const resolved = result ?? cached!.data;

      setBounded(
        historyMemory,
        key,
        { revision: resolved.revision, data: resolved },
        MAX_HISTORY_ENTRIES,
      );
      if (isDefaultHistoryParams(params)) {
        writeStoredHistory(resolved);
      }

      return resolved;
    })
    .finally(() => {
      historyInflight.delete(key);
    });

  historyInflight.set(key, request);

  return request;
}

export function getCachedAnalyticsSummary(
  params: Record<string, string | undefined>,
): CacheEntry<AnalyticsSummaryRow[]> | undefined {
  return analyticsMemory.get(historyCacheKey(params));
}

export function loadAnalyticsSummaryCached(
  params: Record<string, string | undefined>,
  expectedRevision: number,
): Promise<AnalyticsSummaryRow[]> {
  const key = historyCacheKey(params);
  const cached = analyticsMemory.get(key);

  if (cached && expectedRevision > 0 && cached.revision === expectedRevision) {
    return Promise.resolve(cached.data);
  }

  const existing = analyticsInflight.get(key);

  if (existing) {
    return existing;
  }

  const request = fetchAnalyticsSummary(params, cached?.revision)
    .then((result) => {
      const resolved = result ?? cached!.data;

      setBounded(
        analyticsMemory,
        key,
        { revision: expectedRevision, data: resolved },
        MAX_ANALYTICS_ENTRIES,
      );

      return resolved;
    })
    .finally(() => {
      analyticsInflight.delete(key);
    });

  analyticsInflight.set(key, request);

  return request;
}

export function getCachedAnalyticsOverview(params: {
  start?: string;
  end?: string;
  muscle?: string;
}): CacheEntry<AnalyticsOverviewData> | undefined {
  return overviewMemory.get(historyCacheKey(params));
}

export function loadAnalyticsOverviewCached(
  params: { start?: string; end?: string; muscle?: string },
  expectedRevision: number,
): Promise<AnalyticsOverviewData> {
  const key = historyCacheKey(params);
  const cached = overviewMemory.get(key);

  if (cached && expectedRevision > 0 && cached.revision === expectedRevision) {
    return Promise.resolve(cached.data);
  }

  const existing = overviewInflight.get(key);

  if (existing) {
    return existing;
  }

  const request = fetchAnalyticsOverview(params, cached?.revision)
    .then((result) => {
      const resolved = result ?? cached!.data;

      setBounded(
        overviewMemory,
        key,
        { revision: resolved.revision, data: resolved },
        MAX_ANALYTICS_ENTRIES,
      );

      return resolved;
    })
    .finally(() => {
      overviewInflight.delete(key);
    });

  overviewInflight.set(key, request);

  return request;
}

export function getCachedAnalyticsExerciseDetail(
  exerciseId: string,
): CacheEntry<AnalyticsExerciseDetailData> | undefined {
  return exerciseDetailMemory.get(exerciseId);
}

export function loadAnalyticsExerciseDetailCached(
  exerciseId: string,
  expectedRevision: number,
): Promise<AnalyticsExerciseDetailData> {
  const cached = exerciseDetailMemory.get(exerciseId);

  if (cached && expectedRevision > 0 && cached.revision === expectedRevision) {
    return Promise.resolve(cached.data);
  }

  const existing = exerciseDetailInflight.get(exerciseId);

  if (existing) {
    return existing;
  }

  const request = fetchAnalyticsExerciseDetail(exerciseId, cached?.revision)
    .then((result) => {
      const resolved = result ?? cached!.data;

      setBounded(
        exerciseDetailMemory,
        exerciseId,
        { revision: resolved.revision, data: resolved },
        MAX_ANALYTICS_ENTRIES,
      );

      return resolved;
    })
    .finally(() => {
      exerciseDetailInflight.delete(exerciseId);
    });

  exerciseDetailInflight.set(exerciseId, request);

  return request;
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

export function preloadInitialRoute(
  pathname: string,
  search: string,
  today: string,
) {
  if (pathname === '/') {
    void loadHomeOverviewCached(today, today.slice(0, 7)).catch((error) => {
      logClassifiedError(
        '初期ルートのホーム概要プリロードに失敗しました',
        error,
        isExpectedRequestError,
      );
    });
  } else if (pathname === '/record' || pathname === '/record/exercises') {
    const param = new URLSearchParams(search).get('date');
    const date = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : today;

    preloadRecordDay(date);
  } else if (pathname === '/history') {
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
  }
}

export function clearViewCaches() {
  cancelHomeWrite?.();
  cancelHomeWrite = undefined;
  cancelHistoryWrite?.();
  cancelHistoryWrite = undefined;
  cancelRecordDayWrite?.();
  cancelRecordDayWrite = undefined;
  pendingRecordDayWrite = undefined;
  homeMemory.clear();
  historyMemory.clear();
  analyticsMemory.clear();
  overviewMemory.clear();
  exerciseDetailMemory.clear();
  recordDayPreloads.clear();
  if (typeof localStorage === 'undefined') {
    return;
  }

  removeStorageKey(HOME_STORAGE_KEY, 'ホームキャッシュ');
  removeStorageKey(HISTORY_STORAGE_KEY, '履歴キャッシュ');
  removeStorageKey(RECORD_DAY_STORAGE_KEY, '日別記録キャッシュ');
}

export function scheduleIdleTask(task: () => void, timeoutMs = 1500) {
  if (
    typeof requestIdleCallback === 'function' &&
    typeof cancelIdleCallback === 'function'
  ) {
    const handle = requestIdleCallback(() => task(), { timeout: timeoutMs });

    return () => cancelIdleCallback(handle);
  }

  const handle = globalThis.setTimeout(task, 120);

  return () => globalThis.clearTimeout(handle);
}
