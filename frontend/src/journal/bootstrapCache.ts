import type { BootstrapData } from '../../../shared/schemas';
import { CACHE_STORAGE_KEYS } from '../lib/earlyFetch';
import {
  createDeferredStorageSlot,
  isNonNegativeInt,
  isRecord,
} from './viewResource';

export const BOOTSTRAP_CACHE_KEY = CACHE_STORAGE_KEYS.bootstrap;
const BOOTSTRAP_CACHE_LABEL = 'bootstrapキャッシュ';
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

const bootstrapSlot = createDeferredStorageSlot<BootstrapData>({
  key: BOOTSTRAP_CACHE_KEY,
  label: BOOTSTRAP_CACHE_LABEL,
  isValid: isBootstrapData,
  timeoutMs: IDLE_WRITE_TIMEOUT_MS,
  fallbackDelayMs: FALLBACK_DEFER_DELAY_MS,
  evictOnWriteError: true,
});

export function evictBootstrapCache() {
  bootstrapSlot.clear();
}

export const localStorageBootstrapCache: BootstrapCache = {
  read: bootstrapSlot.readPersisted,
  write: bootstrapSlot.writeNow,
  flush: () => undefined,
};

export const deferredBootstrapCache: BootstrapCache = {
  read: bootstrapSlot.read,
  write: bootstrapSlot.write,
  flush: bootstrapSlot.flush,
};
