import { ApiError, NetworkError } from './apiErrors';

const LOG_PREFIX = '[workout-log]';
const STORAGE_ERROR_NAMES = new Set([
  'QuotaExceededError',
  'SecurityError',
  'InvalidAccessError',
  'NS_ERROR_DOM_QUOTA_REACHED',
]);
const RUNTIME_CONSTRAINT_ERROR_NAMES = new Set([
  'NotAllowedError',
  'NotSupportedError',
  'InvalidStateError',
  'AbortError',
  'SecurityError',
]);

function isDevEnvironment(): boolean {
  return Boolean(import.meta.env?.DEV);
}

function errorTypeName(error: unknown): string {
  if (error instanceof Error) {
    return error.name || 'Error';
  }

  return typeof error;
}

export function isStorageConstraintError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return STORAGE_ERROR_NAMES.has(error.name);
  }

  if (error instanceof Error) {
    return (
      STORAGE_ERROR_NAMES.has(error.name) ||
      STORAGE_ERROR_NAMES.has(error.message)
    );
  }

  return false;
}

export function isExpectedRequestError(error: unknown): boolean {
  return (
    error instanceof NetworkError ||
    error instanceof ApiError ||
    (error instanceof DOMException && error.name === 'AbortError')
  );
}

export function isExpectedRuntimeConstraintError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return RUNTIME_CONSTRAINT_ERROR_NAMES.has(error.name);
  }

  return (
    error instanceof Error && RUNTIME_CONSTRAINT_ERROR_NAMES.has(error.name)
  );
}

/**
 * 想定内の環境制約・キャッシュ破損破棄・オフライン等の回復可能な失敗を記録する。
 * 開発時のみ詳細を出し、本番ではノイズを避けて無音にする。
 */
export function logRecoverable(context: string, error: unknown): void {
  if (isDevEnvironment()) {
    console.warn(`${LOG_PREFIX} ${context}`, error);
  }
}

/**
 * 想定外の失敗を記録する。
 * 開発時は詳細を出し、本番ではユーザーデータを含まない発生箇所とエラー種別のみを残す。
 */
export function logUnexpectedError(context: string, error: unknown): void {
  if (isDevEnvironment()) {
    console.error(`${LOG_PREFIX} ${context}`, error);

    return;
  }

  console.error(`${LOG_PREFIX} ${context} (${errorTypeName(error)})`);
}

export function logClassifiedError(
  context: string,
  error: unknown,
  isExpected: (error: unknown) => boolean,
): void {
  if (isExpected(error)) {
    logRecoverable(context, error);
  } else {
    logUnexpectedError(context, error);
  }
}
