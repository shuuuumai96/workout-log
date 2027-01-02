import { API_PATHS, apiPath } from '../../../shared/apiPaths';
import { localDate, shiftDate } from '../../../shared/domain';

export const CACHE_STORAGE_KEYS = {
  bootstrap: 'workout-log-bootstrap:v2',
  home: 'workout-log-home:v2',
  history: 'workout-log-history:v2',
  recordDay: 'workout-log-record-day:v2',
  analyticsOverview: 'workout-log-analytics-overview:v2',
} as const;

export const DRAFT_STORAGE_PREFIX = 'workout-log-draft:';

export const DEFAULT_HISTORY_LIMIT = '20';

export const DEFAULT_ANALYSIS_PERIOD_DAYS = 90;

const ETAG_QUOTE = '"';
const IF_NONE_MATCH_HEADER = 'If-None-Match';
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type EarlyFetchTarget = {
  path: string;
  etag?: string;
};

type PendingEarlyFetch = {
  etag?: string;
  promise: Promise<Response>;
};

type PreparsedStorageEntry = {
  raw: string;
  value: unknown;
};

type RouteTargetResolver = (search: string, today: string) => EarlyFetchTarget;

const pendingEarlyFetches = new Map<string, PendingEarlyFetch>();
const preparsedStorageCache = new Map<string, PreparsedStorageEntry>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toEtag(revision: unknown, minimum: number): string | undefined {
  if (
    typeof revision !== 'number' ||
    !Number.isInteger(revision) ||
    revision < minimum
  ) {
    return undefined;
  }

  return `${ETAG_QUOTE}${revision}${ETAG_QUOTE}`;
}

function readStoredJson(key: string): unknown {
  if (typeof localStorage === 'undefined') {
    return undefined;
  }

  try {
    const raw = localStorage.getItem(key);

    if (!raw) {
      preparsedStorageCache.delete(key);

      return undefined;
    }

    const cached = preparsedStorageCache.get(key);

    if (cached && cached.raw === raw) {
      return cached.value;
    }

    const parsed: unknown = JSON.parse(raw);

    preparsedStorageCache.set(key, { raw, value: parsed });

    return parsed;
  } catch {
    preparsedStorageCache.delete(key);

    return undefined;
  }
}

/**
 * 初期先読み時に解析済みの localStorage JSON が同じ生文字列で残っていれば 1 回だけ再利用する。
 * 起動直後のキャッシュ読込で同じ大きな JSON を二重に `JSON.parse` するコストを避ける。
 */
export function consumePreparsedStorageJson(
  key: string,
  raw: string,
): { hit: true; value: unknown } | { hit: false } {
  const cached = preparsedStorageCache.get(key);

  if (!cached) {
    return { hit: false };
  }

  preparsedStorageCache.delete(key);

  return cached.raw === raw
    ? { hit: true, value: cached.value }
    : { hit: false };
}

/** YYYY-MM-DD形式かつ実在する日付であればそのまま返し、不正値はnullを返す。 */
export function parseValidIsoDate(value: string | null): string | null {
  if (!value || !ISO_DATE_PATTERN.test(value)) {
    return null;
  }

  const parsed = new Date(`${value}T12:00:00Z`);

  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    return null;
  }

  return value;
}

/** ホーム概要の既定クエリ条件（当日と当月）を算出する。 */
export function defaultHomeParams(today: string) {
  return {
    today,
    month: today.slice(0, 7),
  };
}

/** 履歴一覧の既定クエリ条件（全件・初期件数上限）を返す。 */
export function defaultHistoryParams() {
  return {
    completion: 'all',
    limit: DEFAULT_HISTORY_LIMIT,
  };
}

/**
 * 履歴一覧のクエリ条件が既定状態と一致するか判定する。
 * `params` の全キーを正規比較するため、`q`（メモ検索）や将来の絞り込みキーが加わっても
 * キャッシュ永続化条件から漏れず、通常履歴キャッシュの上書きを防ぐ。
 */
export function isDefaultHistoryParams(
  params: Record<string, string | undefined>,
): boolean {
  const defaults: Record<string, string> = defaultHistoryParams();

  for (const [key, value] of Object.entries(params)) {
    if (!value) {
      continue;
    }

    if (!Object.hasOwn(defaults, key) || defaults[key] !== value) {
      return false;
    }
  }

  return true;
}

/** 分析概要の既定表示期間（直近3か月）を算出する。 */
export function defaultAnalysisRange(today: string) {
  return {
    start: shiftDate(today, -(DEFAULT_ANALYSIS_PERIOD_DAYS - 1)),
    end: today,
  };
}

/** 分析概要のクエリ条件が既定期間（部位フィルタなし）と一致するか判定する。 */
export function isDefaultAnalyticsOverviewParams(
  params: { start?: string; end?: string; muscle?: string },
  today: string,
): boolean {
  const defaultRange = defaultAnalysisRange(today);

  return (
    !params.muscle &&
    params.start === defaultRange.start &&
    params.end === defaultRange.end
  );
}

/** クエリパラメータ付きの相対APIパスを組み立てる。 */
export function buildApiQueryPath(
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

function resolveBootstrapTarget(): EarlyFetchTarget {
  const stored = readStoredJson(CACHE_STORAGE_KEYS.bootstrap);
  const etag = isRecord(stored) ? toEtag(stored.revision, 0) : undefined;

  return { path: API_PATHS.bootstrap, etag };
}

function readDataRevisionEtag(
  stored: unknown,
  matches: (record: Record<string, unknown>) => boolean,
): string | undefined {
  if (!isRecord(stored) || !matches(stored) || !isRecord(stored.data)) {
    return undefined;
  }

  return toEtag(stored.data.revision, 1);
}

const resolveHomeTarget: RouteTargetResolver = (_search, today) => {
  const params = defaultHomeParams(today);
  const stored = readStoredJson(CACHE_STORAGE_KEYS.home);

  return {
    path: buildApiQueryPath(API_PATHS.home, params),
    etag: readDataRevisionEtag(
      stored,
      (record) =>
        record.today === params.today && record.month === params.month,
    ),
  };
};

const resolveRecordTarget: RouteTargetResolver = (search, today) => {
  const date =
    parseValidIsoDate(new URLSearchParams(search).get('date')) ?? today;
  const stored = readStoredJson(CACHE_STORAGE_KEYS.recordDay);
  const etag =
    isRecord(stored) && stored.date === date
      ? toEtag(stored.revision, 1)
      : undefined;

  return {
    path: buildApiQueryPath(API_PATHS.recordDay, { date }),
    etag,
  };
};

const resolveAnalyticsTarget: RouteTargetResolver = (_search, today) => {
  const range = defaultAnalysisRange(today);
  const stored = readStoredJson(CACHE_STORAGE_KEYS.analyticsOverview);

  return {
    path: buildApiQueryPath(API_PATHS.analyticsOverview, range),
    etag: readDataRevisionEtag(
      stored,
      (record) =>
        record.start === range.start &&
        record.end === range.end &&
        !record.muscle,
    ),
  };
};

const resolveHistoryListTarget: RouteTargetResolver = () => {
  const stored = readStoredJson(CACHE_STORAGE_KEYS.history);
  const etag = isRecord(stored) ? toEtag(stored.revision, 1) : undefined;

  return {
    path: buildApiQueryPath(API_PATHS.history, defaultHistoryParams()),
    etag,
  };
};

const EARLY_ROUTE_RESOLVERS: Record<string, RouteTargetResolver> = {
  '/': resolveHomeTarget,
  '/record': resolveRecordTarget,
  '/record/exercises': resolveRecordTarget,
  '/history': resolveHistoryListTarget,
  '/analysis': resolveAnalyticsTarget,
};

/** 初期URLに対応する先行取得対象（APIパスとキャッシュ済みETag）を解決する。 */
export function resolveInitialEarlyTargets(
  pathname: string,
  search: string,
  today: string,
): EarlyFetchTarget[] {
  const bootstrapTarget = resolveBootstrapTarget();

  if (!Object.hasOwn(EARLY_ROUTE_RESOLVERS, pathname)) {
    return [bootstrapTarget];
  }

  return [bootstrapTarget, EARLY_ROUTE_RESOLVERS[pathname](search, today)];
}

/** 初期HTML読み込み段階でbootstrapと初期ルートAPIのfetchを並列開始する。 */
export function startEarlyFetches(
  pathname: string,
  search: string,
  today = localDate(),
  fetcher: typeof fetch = fetch,
) {
  for (const { path, etag } of resolveInitialEarlyTargets(
    pathname,
    search,
    today,
  )) {
    if (pendingEarlyFetches.has(path)) {
      continue;
    }

    const promise = fetcher(
      apiPath(path),
      etag ? { headers: { [IF_NONE_MATCH_HEADER]: etag } } : undefined,
    );

    // 消費前にネットワーク失敗しても未処理rejectionにならないよう抑止する
    void promise.catch(() => undefined);
    pendingEarlyFetches.set(path, { etag, promise });
  }
}

/** 先行開始済みのfetchが条件一致すれば消費して返す。 */
export function consumeEarlyFetch(
  path: string,
  etag?: string,
): Promise<Response> | undefined {
  const entry = pendingEarlyFetches.get(path);

  if (!entry) {
    return undefined;
  }

  pendingEarlyFetches.delete(path);

  return entry.etag === etag ? entry.promise : undefined;
}

/** テスト用に先行fetchレジストリを初期化する。 */
export function resetEarlyFetches() {
  pendingEarlyFetches.clear();
  preparsedStorageCache.clear();
}
