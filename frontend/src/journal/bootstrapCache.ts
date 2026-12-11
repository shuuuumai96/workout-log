import type { BootstrapData } from '../../../shared/schemas';
import {
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';

export const BOOTSTRAP_CACHE_KEY = 'workout-log-bootstrap:v2';
const IDLE_WRITE_TIMEOUT_MS = 1000;
const FALLBACK_DEFER_DELAY_MS = 32;

export type BootstrapCache = {
  read(): BootstrapData | undefined;
  write(bootstrap: BootstrapData): void;
  flush?(): void;
};

type IdleScheduler = {
  schedule(callback: () => void): number;
  cancel(handle: number): void;
};

const IDLE_SCHEDULER: IdleScheduler =
  typeof requestIdleCallback === 'function' &&
  typeof cancelIdleCallback === 'function'
    ? {
        schedule: (callback) =>
          requestIdleCallback(callback, { timeout: IDLE_WRITE_TIMEOUT_MS }),
        cancel: (handle) => cancelIdleCallback(handle),
      }
    : {
        schedule: (callback) =>
          globalThis.setTimeout(
            callback,
            FALLBACK_DEFER_DELAY_MS,
          ) as unknown as number,
        cancel: (handle) =>
          globalThis.clearTimeout(
            handle as unknown as ReturnType<typeof setTimeout>,
          ),
      };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isBootstrapData(value: unknown): value is BootstrapData {
  return (
    isRecord(value) &&
    typeof value.revision === 'number' &&
    Number.isInteger(value.revision) &&
    value.revision >= 0 &&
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
  let scheduled: number | undefined;

  function flush() {
    if (scheduled !== undefined) {
      IDLE_SCHEDULER.cancel(scheduled);
      scheduled = undefined;
    }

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
      if (scheduled !== undefined) {
        IDLE_SCHEDULER.cancel(scheduled);
      }

      scheduled = IDLE_SCHEDULER.schedule(flush);
    },
    flush,
  };
}
