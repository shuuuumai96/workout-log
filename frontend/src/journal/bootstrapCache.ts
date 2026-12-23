import type { BootstrapData } from '../../../shared/schemas';
import { CACHE_STORAGE_KEYS } from '../lib/earlyFetch';
import {
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';
import { isNonNegativeInt, isRecord, scheduleIdleTask } from './viewResource';

export const BOOTSTRAP_CACHE_KEY = CACHE_STORAGE_KEYS.bootstrap;
const IDLE_WRITE_TIMEOUT_MS = 1000;
const FALLBACK_DEFER_DELAY_MS = 32;

export type BootstrapCache = {
  read(): BootstrapData | undefined;
  write(bootstrap: BootstrapData): void;
  flush?(): void;
};

function isBootstrapData(value: unknown): value is BootstrapData {
  return (
    isRecord(value) &&
    isNonNegativeInt(value.revision) &&
    Array.isArray(value.exercises) &&
    Array.isArray(value.workout_templates) &&
    Array.isArray(value.template_exercises) &&
    isRecord(value.settings)
  );
}

let cachedRaw: string | undefined;
let cachedParsed: BootstrapData | undefined;

export function evictBootstrapCache() {
  cachedRaw = undefined;
  cachedParsed = undefined;

  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.removeItem(BOOTSTRAP_CACHE_KEY);
  } catch (error) {
    logClassifiedError(
      'bootstrapキャッシュの削除に失敗しました',
      error,
      isStorageConstraintError,
    );
  }
}

export const localStorageBootstrapCache: BootstrapCache = {
  read() {
    if (typeof localStorage === 'undefined') {
      return undefined;
    }

    let raw: string | null;

    try {
      raw = localStorage.getItem(BOOTSTRAP_CACHE_KEY);
    } catch (error) {
      cachedRaw = undefined;
      cachedParsed = undefined;
      logClassifiedError(
        'bootstrapキャッシュの読み出しに失敗しました',
        error,
        isStorageConstraintError,
      );

      return undefined;
    }

    if (!raw) {
      cachedRaw = undefined;
      cachedParsed = undefined;

      return undefined;
    }

    if (raw === cachedRaw) {
      return cachedParsed;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      if (error instanceof SyntaxError) {
        logRecoverable(
          'bootstrapキャッシュが破損していたため破棄します',
          error,
        );
        evictBootstrapCache();

        return undefined;
      }

      throw error;
    }

    if (!isBootstrapData(parsed)) {
      logRecoverable('bootstrapキャッシュの形式が一致しないため破棄します', {
        key: BOOTSTRAP_CACHE_KEY,
      });
      evictBootstrapCache();

      return undefined;
    }

    cachedRaw = raw;
    cachedParsed = parsed;

    return cachedParsed;
  },
  write(bootstrap) {
    if (typeof localStorage === 'undefined') {
      return;
    }

    const raw = JSON.stringify(bootstrap);

    try {
      localStorage.setItem(BOOTSTRAP_CACHE_KEY, raw);
      cachedRaw = raw;
      cachedParsed = bootstrap;
    } catch (error) {
      logClassifiedError(
        'bootstrapキャッシュの保存に失敗したため退避します',
        error,
        isStorageConstraintError,
      );
      evictBootstrapCache();
    }
  },
  flush: () => undefined,
};

export function createDeferredBootstrapCache(
  base: BootstrapCache,
): BootstrapCache {
  let pending: BootstrapData | undefined;
  let cancelScheduled: (() => void) | undefined;

  function flush() {
    cancelScheduled?.();
    cancelScheduled = undefined;

    if (!pending) {
      return;
    }

    const data = pending;

    pending = undefined;
    base.write(data);
  }

  return {
    read: () => pending ?? base.read(),
    write(bootstrap) {
      pending = bootstrap;
      cancelScheduled?.();
      cancelScheduled = scheduleIdleTask(
        flush,
        IDLE_WRITE_TIMEOUT_MS,
        FALLBACK_DEFER_DELAY_MS,
      );
    },
    flush,
  };
}
