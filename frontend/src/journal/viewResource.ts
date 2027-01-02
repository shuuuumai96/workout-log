import { consumePreparsedStorageJson } from '../lib/earlyFetch';
import {
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';

export type CacheEntry<Data> = {
  revision: number;
  data: Data;
};

export type PersistentStorageConfig<Params, Data, Stored = Data> = {
  key: string;
  label: string;
  shouldPersist: (params: Params) => boolean;
  isValid: (value: unknown) => value is Stored;
  match: (stored: Stored, params: Params) => Data | undefined;
  serialize: (params: Params, data: Data) => Stored;
};

export type ViewResourceConfig<Params, Data, Stored = Data> = {
  maxEntries: number;
  cacheKey: (params: Params) => string;
  getRevision: (data: Data) => number;
  fetch: (params: Params, cachedRevision?: number) => Promise<Data | undefined>;
  storage?: PersistentStorageConfig<Params, Data, Stored>;
};

export type ViewResource<Params, Data> = {
  cacheKey: (params: Params) => string;
  getCached: (params: Params) => CacheEntry<Data> | undefined;
  load: (params: Params, expectedRevision?: number) => Promise<Data>;
  clear: () => void;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** ブラウザのアイドル時間（未対応環境ではタイマー）に低優先度処理を予約する。 */
export function scheduleIdleTask(
  task: () => void,
  timeoutMs = 1500,
  fallbackDelayMs = 120,
) {
  if (
    typeof requestIdleCallback === 'function' &&
    typeof cancelIdleCallback === 'function'
  ) {
    const handle = requestIdleCallback(() => task(), { timeout: timeoutMs });

    return () => cancelIdleCallback(handle);
  }

  const handle = globalThis.setTimeout(task, fallbackDelayMs);

  return () => globalThis.clearTimeout(handle);
}

export function removeStorageKey(key: string, label: string) {
  if (typeof localStorage === 'undefined') {
    return;
  }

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

export function readStoredValidated<T>(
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

  const preparsed = consumePreparsedStorageJson(key, raw);
  let parsed: unknown;

  if (preparsed.hit) {
    parsed = preparsed.value;
  } else {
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
  }

  if (!isValid(parsed)) {
    logRecoverable(`${label}の形式が一致しないため破棄します`, { key });
    removeStorageKey(key, label);

    return undefined;
  }

  return parsed;
}

export function writeStorageJson(key: string, value: unknown, label: string) {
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

export type DeferredStorageSlot<T> = {
  read: () => T | undefined;
  readPersisted: () => T | undefined;
  write: (value: T) => void;
  writeNow: (value: T) => void;
  flush: () => void;
  clear: () => void;
};

/**
 * 構造検証・生文字列キャッシュ・アイドル遅延書込を束ねる単一 `localStorage` スロットを生成する。
 * `bootstrapCache` と `recordDay` キャッシュで同じ遅延書込・破損破棄・容量超過退避ロジックを共有する。
 */
export function createDeferredStorageSlot<T>(options: {
  key: string;
  label: string;
  isValid: (value: unknown) => value is T;
  timeoutMs?: number;
  fallbackDelayMs?: number;
  evictOnWriteError?: boolean;
}): DeferredStorageSlot<T> {
  let pending: T | undefined;
  let cancelScheduled: (() => void) | undefined;
  let cachedRaw: string | undefined;
  let cachedParsed: T | undefined;

  function resetMemory() {
    cachedRaw = undefined;
    cachedParsed = undefined;
  }

  function readPersisted(): T | undefined {
    if (typeof localStorage === 'undefined') {
      return undefined;
    }

    let raw: string | null;

    try {
      raw = localStorage.getItem(options.key);
    } catch (error) {
      resetMemory();
      logClassifiedError(
        `${options.label}の読み出しに失敗しました`,
        error,
        isStorageConstraintError,
      );

      return undefined;
    }

    if (!raw) {
      resetMemory();

      return undefined;
    }

    if (raw === cachedRaw) {
      return cachedParsed;
    }

    const parsed = readStoredValidated(
      options.key,
      options.label,
      options.isValid,
    );

    if (parsed === undefined) {
      resetMemory();

      return undefined;
    }

    cachedRaw = raw;
    cachedParsed = parsed;

    return parsed;
  }

  function clear() {
    pending = undefined;
    cancelScheduled?.();
    cancelScheduled = undefined;
    resetMemory();
    removeStorageKey(options.key, options.label);
  }

  function writeNow(value: T) {
    pending = undefined;
    cancelScheduled?.();
    cancelScheduled = undefined;
    if (typeof localStorage === 'undefined') {
      return;
    }

    const raw = JSON.stringify(value);

    try {
      localStorage.setItem(options.key, raw);
      cachedRaw = raw;
      cachedParsed = value;
    } catch (error) {
      if (options.evictOnWriteError) {
        logClassifiedError(
          `${options.label}の保存に失敗したため退避します`,
          error,
          isStorageConstraintError,
        );
        clear();
      } else {
        logClassifiedError(
          `${options.label}の保存に失敗しました`,
          error,
          isStorageConstraintError,
        );
      }
    }
  }

  function flush() {
    cancelScheduled?.();
    cancelScheduled = undefined;
    if (pending === undefined) {
      return;
    }

    const value = pending;

    pending = undefined;
    writeNow(value);
  }

  function write(value: T) {
    if (typeof localStorage === 'undefined') {
      return;
    }

    pending = value;
    cancelScheduled?.();
    cancelScheduled = scheduleIdleTask(
      flush,
      options.timeoutMs,
      options.fallbackDelayMs,
    );
  }

  return {
    read: () => (pending !== undefined ? pending : readPersisted()),
    readPersisted,
    write,
    writeNow,
    flush,
    clear,
  };
}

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

/**
 * リビジョン一致判定・LRUメモリキャッシュ・進行中リクエストの重複排除・
 * 任意のlocalStorage遅延永続化を束ねる汎用読み取りキャッシュを生成する。
 */
export function createViewResource<Params, Data, Stored = Data>(
  config: ViewResourceConfig<Params, Data, Stored>,
): ViewResource<Params, Data> {
  const memory = new Map<string, CacheEntry<Data>>();
  const inflight = new Map<string, Promise<Data>>();
  let generation = 0;
  const persistence = config.storage
    ? createDeferredStorageSlot<Stored>({
        key: config.storage.key,
        label: config.storage.label,
        isValid: config.storage.isValid,
      })
    : undefined;

  function schedulePersist(params: Params, data: Data) {
    const { storage } = config;

    if (!storage || !persistence || !storage.shouldPersist(params)) {
      return;
    }

    persistence.write(storage.serialize(params, data));
  }

  function getCached(params: Params): CacheEntry<Data> | undefined {
    const key = config.cacheKey(params);
    const inMemory = memory.get(key);

    if (inMemory) {
      return inMemory;
    }

    const { storage } = config;

    if (!storage || !persistence || !storage.shouldPersist(params)) {
      return undefined;
    }

    const stored = persistence.readPersisted();

    if (stored === undefined) {
      return undefined;
    }

    const matched = storage.match(stored, params);

    if (matched === undefined) {
      return undefined;
    }

    const entry: CacheEntry<Data> = {
      revision: config.getRevision(matched),
      data: matched,
    };

    setBounded(memory, key, entry, config.maxEntries);

    return entry;
  }

  function load(params: Params, expectedRevision?: number): Promise<Data> {
    const key = config.cacheKey(params);
    const cached = getCached(params);

    if (
      cached &&
      expectedRevision !== undefined &&
      expectedRevision > 0 &&
      cached.revision >= expectedRevision
    ) {
      return Promise.resolve(cached.data);
    }

    const existing = inflight.get(key);

    if (existing) {
      return existing;
    }

    const requestGeneration = generation;
    const request = config
      .fetch(params, cached?.revision)
      .then((result) => {
        const resolved = result ?? cached!.data;

        // clear() 実行前に開始した古いリクエストの解決結果がメモリ・localStorage へ書き戻るのを防ぐ
        if (requestGeneration !== generation) {
          return resolved;
        }

        setBounded(
          memory,
          key,
          { revision: config.getRevision(resolved), data: resolved },
          config.maxEntries,
        );
        schedulePersist(params, resolved);

        return resolved;
      })
      .finally(() => {
        if (inflight.get(key) === request) {
          inflight.delete(key);
        }
      });

    inflight.set(key, request);

    return request;
  }

  function clear() {
    generation += 1;
    inflight.clear();
    memory.clear();
    persistence?.clear();
  }

  return { cacheKey: config.cacheKey, getCached, load, clear };
}
