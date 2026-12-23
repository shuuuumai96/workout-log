import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import { REST_SECONDS } from '../../../../shared/setFields';
import { isStorageConstraintError, logClassifiedError } from '../../lib/logger';

const REST_DURATION_STORAGE_KEY = 'workout-log-rest-seconds:v1';
const EXERCISE_REST_STORAGE_KEY = 'workout-log-exercise-rest:v1';
const REST_AUTO_START_STORAGE_KEY = 'workout-log-rest-auto-start:v1';

export type PermissionCapability =
  NotificationPermission | 'insecure' | 'unsupported';

export const PERMISSION_LABEL: Record<PermissionCapability, string> = {
  default: '終了通知は未設定です。有効にすると画面を閉じていても通知します。',
  denied:
    '通知がブロックされています。ブラウザのサイト設定で許可してください。',
  granted: '終了通知は有効です。',
  insecure: '通知にはHTTPSでの接続が必要です。',
  unsupported: 'このブラウザでは通知を利用できません。',
};

export function clampDuration(value: number) {
  return Math.max(
    REST_SECONDS.minimum,
    Math.min(REST_SECONDS.maximum, Math.round(value)),
  );
}

export function readStoredDuration() {
  if (typeof localStorage === 'undefined') {
    return DEFAULT_REST_SECONDS;
  }

  let raw: string | null;

  try {
    raw = localStorage.getItem(REST_DURATION_STORAGE_KEY);
  } catch (error) {
    logClassifiedError(
      '休憩時間設定の読み込みに失敗しました',
      error,
      isStorageConstraintError,
    );

    return DEFAULT_REST_SECONDS;
  }

  const parsed = raw ? Number(raw) : Number.NaN;

  return Number.isInteger(parsed) &&
    parsed >= REST_SECONDS.minimum &&
    parsed <= REST_SECONDS.maximum
    ? parsed
    : DEFAULT_REST_SECONDS;
}

export function writeStoredDuration(seconds: number) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.setItem(REST_DURATION_STORAGE_KEY, String(seconds));
  } catch (error) {
    logClassifiedError(
      '休憩時間設定の保存に失敗しました',
      error,
      isStorageConstraintError,
    );
  }
}

export function readStoredExerciseRest(
  exerciseId?: string,
): number | undefined {
  if (!exerciseId || typeof localStorage === 'undefined') {
    return undefined;
  }

  try {
    const raw = localStorage.getItem(EXERCISE_REST_STORAGE_KEY);

    if (!raw) {
      return undefined;
    }

    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }

    const value = (parsed as Record<string, unknown>)[exerciseId];

    return typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= REST_SECONDS.minimum &&
      value <= REST_SECONDS.maximum
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

export function writeStoredExerciseRest(
  exerciseId: string | undefined,
  seconds: number,
) {
  if (!exerciseId || typeof localStorage === 'undefined') {
    return;
  }

  try {
    const raw = localStorage.getItem(EXERCISE_REST_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const map =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, number>)
        : {};

    map[exerciseId] = seconds;
    localStorage.setItem(EXERCISE_REST_STORAGE_KEY, JSON.stringify(map));
  } catch (error) {
    logClassifiedError(
      '種目別休憩時間設定の保存に失敗しました',
      error,
      isStorageConstraintError,
    );
  }
}

export function readStoredAutoStart() {
  if (typeof localStorage === 'undefined') {
    return false;
  }

  try {
    return localStorage.getItem(REST_AUTO_START_STORAGE_KEY) === '1';
  } catch (error) {
    logClassifiedError(
      'タイマー自動開始設定の読み込みに失敗しました',
      error,
      isStorageConstraintError,
    );

    return false;
  }
}

export function writeStoredAutoStart(enabled: boolean) {
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.setItem(REST_AUTO_START_STORAGE_KEY, enabled ? '1' : '0');
  } catch (error) {
    logClassifiedError(
      'タイマー自動開始設定の保存に失敗しました',
      error,
      isStorageConstraintError,
    );
  }
}

export function notificationPermission(): PermissionCapability {
  if (typeof window === 'undefined') {
    return 'unsupported';
  }

  const capability = !window.isSecureContext
    ? 'insecure'
    : !('Notification' in window)
      ? 'unsupported'
      : undefined;

  return capability ?? Notification.permission;
}
