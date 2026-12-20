import { useEffect, useRef, useState } from 'react';
import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import { REST_SECONDS } from '../../../../shared/setFields';
import {
  isExpectedRuntimeConstraintError,
  isStorageConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  cancelServerTimerPush,
  dismissTimerNotifications,
  ensurePushSubscriptionEndpoint,
  playTimerCompletionFeedback,
  scheduleServerTimerPush,
  showTimerNotification,
  SW_PUSHED_MESSAGE_TYPE,
  unlockTimerAudio,
} from './timerAlert';

const MS_PER_SECOND = 1000;
const REST_DURATION_STORAGE_KEY = 'workout-log-rest-seconds:v1';
const EXERCISE_REST_STORAGE_KEY = 'workout-log-exercise-rest:v1';
const REST_AUTO_START_STORAGE_KEY = 'workout-log-rest-auto-start:v1';
const FINISHED_HOLD_MS = 4_000;
const FALLBACK_NOTIFICATION_GRACE_MS = 5 * 60_000;
const PUSH_FALLBACK_DELAY_MS = 1_500;
const VISIBILITY_CHANGE_EVENT = 'visibilitychange';
const MESSAGE_EVENT = 'message';
const VISIBLE_VISIBILITY_STATE = 'visible';

function clampDuration(value: number) {
  return Math.max(
    REST_SECONDS.minimum,
    Math.min(REST_SECONDS.maximum, Math.round(value)),
  );
}

function readStoredDuration() {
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

function writeStoredDuration(seconds: number) {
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

function readStoredExerciseRest(exerciseId?: string): number | undefined {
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

function writeStoredExerciseRest(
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

function readStoredAutoStart() {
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

function writeStoredAutoStart(enabled: boolean) {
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

type PermissionCapability = NotificationPermission | 'insecure' | 'unsupported';

const PERMISSION_LABEL: Record<PermissionCapability, string> = {
  default: '終了通知は未設定です。有効にすると画面を閉じていても通知します。',
  denied:
    '通知がブロックされています。ブラウザのサイト設定で許可してください。',
  granted: '終了通知は有効です。',
  insecure: '通知にはHTTPSでの接続が必要です。',
  unsupported: 'このブラウザでは通知を利用できません。',
};

function notificationPermission(): PermissionCapability {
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

type Timer =
  | { phase: 'idle'; remaining: number }
  | { phase: 'running'; remaining: number; startedAt: number; end: number }
  | { phase: 'finished'; remaining: 0; finishedAt: number };

const idle = (remaining: number): Timer => ({ phase: 'idle', remaining });

const secondsUntil = (end: number) =>
  Math.max(0, Math.ceil((end - Date.now()) / MS_PER_SECOND));

export type AutoStartTrigger = {
  id: number;
  seconds: number;
};

export function useRestTimer(options?: {
  exerciseId?: string;
  exerciseRestSeconds?: number;
  autoStartTrigger?: AutoStartTrigger | null;
}) {
  const exerciseId = options?.exerciseId;
  const effectiveExerciseRest =
    readStoredExerciseRest(exerciseId) ?? options?.exerciseRestSeconds;
  const autoStartTrigger = options?.autoStartTrigger;
  const [duration, setDuration] = useState(() =>
    effectiveExerciseRest !== undefined
      ? clampDuration(effectiveExerciseRest)
      : readStoredDuration(),
  );
  const [timer, setTimer] = useState<Timer>(() =>
    idle(
      effectiveExerciseRest !== undefined
        ? clampDuration(effectiveExerciseRest)
        : readStoredDuration(),
    ),
  );
  const [autoStart, setAutoStartState] = useState(readStoredAutoStart);
  const [permissionState, setPermissionState] = useState<PermissionCapability>(
    notificationPermission,
  );
  const [notificationStatus, setNotificationStatus] = useState<string>(
    () => PERMISSION_LABEL[notificationPermission()],
  );
  const durationRef = useRef(duration);
  const exerciseIdRef = useRef(exerciseId);
  const autoStartRef = useRef(autoStart);
  const lastAutoStartIdRef = useRef(autoStartTrigger?.id ?? 0);
  const notifiedEndRef = useRef<number | null>(null);
  const pushArmedEndRef = useRef<number | null>(null);
  const swPushedAtRef = useRef<number | null>(null);
  const fallbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  function clearFallbackTimeout() {
    if (fallbackTimeoutRef.current !== undefined) {
      clearTimeout(fallbackTimeoutRef.current);
      fallbackTimeoutRef.current = undefined;
    }
  }

  durationRef.current = duration;
  exerciseIdRef.current = exerciseId;
  autoStartRef.current = autoStart;
  const end = timer.phase === 'running' ? timer.end : null;
  const finishedAt = timer.phase === 'finished' ? timer.finishedAt : null;

  useEffect(() => {
    if (effectiveExerciseRest === undefined) {
      return;
    }

    const next = clampDuration(effectiveExerciseRest);
    const previousDuration = durationRef.current;

    if (next === previousDuration) {
      return;
    }

    setDuration(next);
    setTimer((current) =>
      current.phase === 'idle' && current.remaining === previousDuration
        ? idle(next)
        : current,
    );
  }, [effectiveExerciseRest]);

  useEffect(() => {
    if (
      !autoStartTrigger ||
      autoStartTrigger.id <= lastAutoStartIdRef.current
    ) {
      return;
    }

    lastAutoStartIdRef.current = autoStartTrigger.id;
    if (!autoStartRef.current) {
      return;
    }

    const targetSeconds = clampDuration(autoStartTrigger.seconds);

    clearFallbackTimeout();
    unlockTimerAudio();
    void dismissTimerNotifications();
    setDuration(targetSeconds);
    const now = Date.now();
    const targetEnd = now + targetSeconds * MS_PER_SECOND;

    setTimer({
      phase: 'running',
      remaining: targetSeconds,
      startedAt: now,
      end: targetEnd,
    });
    if (notificationPermission() === 'granted') {
      void scheduleServerTimerPush(targetEnd).then((scheduled) => {
        if (scheduled) {
          pushArmedEndRef.current = targetEnd;
        } else if (pushArmedEndRef.current === targetEnd) {
          pushArmedEndRef.current = null;
        }
      });
    }
  }, [autoStartTrigger]);

  function setAutoStart(enabled: boolean) {
    setAutoStartState(enabled);
    writeStoredAutoStart(enabled);
  }

  function syncPushForRunningTimer(targetEnd: number) {
    if (notificationPermission() !== 'granted') {
      pushArmedEndRef.current = null;

      return;
    }

    void scheduleServerTimerPush(targetEnd).then((scheduled) => {
      if (scheduled) {
        pushArmedEndRef.current = targetEnd;
      } else if (pushArmedEndRef.current === targetEnd) {
        pushArmedEndRef.current = null;
      }
    });
  }

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const onServiceWorkerMessage = (event: MessageEvent) => {
      if (
        event.data &&
        typeof event.data === 'object' &&
        (event.data as { type?: string }).type === SW_PUSHED_MESSAGE_TYPE
      ) {
        swPushedAtRef.current = Date.now();
        clearFallbackTimeout();
      }
    };

    navigator.serviceWorker.addEventListener?.(
      MESSAGE_EVENT,
      onServiceWorkerMessage,
    );

    return () => {
      clearFallbackTimeout();
      navigator.serviceWorker.removeEventListener?.(
        MESSAGE_EVENT,
        onServiceWorkerMessage,
      );
    };
  }, []);

  async function enableNotifications() {
    const current = notificationPermission();

    setPermissionState(current);
    setNotificationStatus(PERMISSION_LABEL[current]);
    if (current === 'insecure' || current === 'unsupported') {
      return;
    }

    try {
      const permission = await Notification.requestPermission();
      const updated = notificationPermission();

      setPermissionState(updated);
      setNotificationStatus(PERMISSION_LABEL[updated]);
      if (permission !== 'granted') {
        return;
      }

      const pushEndpoint = await ensurePushSubscriptionEndpoint();

      if (timer.phase === 'running') {
        syncPushForRunningTimer(timer.end);
      }

      await showTimerNotification('test');
      setNotificationStatus(
        pushEndpoint
          ? 'テスト通知を送信しました。他のアプリを開いていても休憩終了を通知します。'
          : 'テスト通知を送信しました。届かない場合はOSの通知設定を確認してください。',
      );
    } catch (error) {
      logClassifiedError(
        'テスト通知の表示に失敗しました',
        error,
        isExpectedRuntimeConstraintError,
      );
      setNotificationStatus(
        '通知を表示できませんでした。ブラウザとOSの通知設定を確認してください。',
      );
    }
  }

  useEffect(() => {
    if (end === null) {
      return;
    }

    let timeout: ReturnType<typeof setTimeout> | undefined;

    const notifyCompletion = (completedEnd: number, now: number) => {
      if (notifiedEndRef.current === completedEnd) {
        return;
      }

      notifiedEndRef.current = completedEnd;
      if (document.visibilityState === VISIBLE_VISIBILITY_STATE) {
        playTimerCompletionFeedback();
      }

      const lateMs = now - completedEnd;

      if (
        lateMs > FALLBACK_NOTIFICATION_GRACE_MS ||
        notificationPermission() !== 'granted'
      ) {
        return;
      }

      const sendClientNotification = () => {
        fallbackTimeoutRef.current = undefined;
        if (
          swPushedAtRef.current !== null &&
          Math.abs(swPushedAtRef.current - completedEnd) < 10_000
        ) {
          return;
        }

        void showTimerNotification('end').catch((error) => {
          logClassifiedError(
            '終了通知の表示に失敗しました',
            error,
            isExpectedRuntimeConstraintError,
          );
          setNotificationStatus(
            '終了通知を表示できませんでした。通知設定を確認してください。',
          );
        });
      };

      clearFallbackTimeout();
      const remainingFallbackMs = PUSH_FALLBACK_DELAY_MS - lateMs;

      if (pushArmedEndRef.current === completedEnd && remainingFallbackMs > 0) {
        fallbackTimeoutRef.current = setTimeout(
          sendClientNotification,
          remainingFallbackMs,
        );
      } else {
        sendClientNotification();
      }
    };

    const tick = () => {
      const now = Date.now();
      const milliseconds = Math.max(0, end - now);
      const remaining = Math.ceil(milliseconds / MS_PER_SECOND);

      if (remaining > 0) {
        setTimer((current) => {
          if (
            current.phase !== 'running' ||
            current.end !== end ||
            current.remaining === remaining
          ) {
            return current;
          }

          return { ...current, remaining };
        });
        const nextSecond = milliseconds - (remaining - 1) * MS_PER_SECOND;

        timeout = setTimeout(tick, nextSecond);

        return;
      }

      notifyCompletion(end, now);
      const holdAlreadyElapsed = now - end >= FINISHED_HOLD_MS;

      setTimer((current) => {
        if (current.phase !== 'running' || current.end !== end) {
          return current;
        }

        return holdAlreadyElapsed
          ? idle(durationRef.current)
          : { phase: 'finished', remaining: 0, finishedAt: end };
      });
    };

    const refreshOnVisible = () => {
      setPermissionState(notificationPermission());
      if (document.visibilityState === VISIBLE_VISIBILITY_STATE) {
        clearTimeout(timeout);
        tick();
      }
    };

    document.addEventListener(VISIBILITY_CHANGE_EVENT, refreshOnVisible);
    tick();

    return () => {
      clearTimeout(timeout);
      document.removeEventListener(VISIBILITY_CHANGE_EVENT, refreshOnVisible);
    };
  }, [end]);

  useEffect(() => {
    if (finishedAt === null) {
      return;
    }

    const remainingHold = Math.max(
      0,
      FINISHED_HOLD_MS - (Date.now() - finishedAt),
    );
    const handle = setTimeout(() => {
      setTimer((current) =>
        current.phase === 'finished' ? idle(durationRef.current) : current,
      );
    }, remainingHold);

    return () => clearTimeout(handle);
  }, [finishedAt]);

  function startFrom(remainingSeconds: number) {
    clearFallbackTimeout();
    unlockTimerAudio();
    void dismissTimerNotifications();
    const now = Date.now();
    const targetEnd = now + remainingSeconds * MS_PER_SECOND;
    const startedAt = targetEnd - duration * MS_PER_SECOND;

    setTimer({
      phase: 'running',
      remaining: remainingSeconds,
      startedAt,
      end: targetEnd,
    });
    syncPushForRunningTimer(targetEnd);
  }

  function toggle() {
    const strategies: Record<Timer['phase'], () => void> = {
      running: () => {
        if (timer.phase !== 'running') {
          return;
        }

        const pausedRemaining = secondsUntil(timer.end);

        pushArmedEndRef.current = null;
        void cancelServerTimerPush();
        setTimer(idle(pausedRemaining || duration));
      },
      idle: () => startFrom(timer.remaining || duration),
      finished: () => startFrom(duration),
    };

    strategies[timer.phase]();
  }

  function reset() {
    clearFallbackTimeout();
    pushArmedEndRef.current = null;
    void cancelServerTimerPush();
    void dismissTimerNotifications();
    setTimer(idle(duration));
  }

  function adjustRemaining(deltaSeconds: number) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds === 0) {
      return;
    }

    const strategies: Record<Timer['phase'], () => void> = {
      running: () => {
        if (timer.phase !== 'running') {
          return;
        }

        const now = Date.now();
        const nextRemaining = clampDuration(
          secondsUntil(timer.end) + deltaSeconds,
        );
        const nextEnd = now + nextRemaining * MS_PER_SECOND;

        setTimer({
          phase: 'running',
          remaining: nextRemaining,
          startedAt: timer.startedAt,
          end: nextEnd,
        });
        syncPushForRunningTimer(nextEnd);
      },
      idle: () => setTimer(idle(clampDuration(timer.remaining + deltaSeconds))),
      finished: () => setTimer(idle(clampDuration(duration + deltaSeconds))),
    };

    strategies[timer.phase]();
  }

  function changeDuration(value: number) {
    if (!Number.isFinite(value)) {
      return;
    }

    const next = clampDuration(value);

    setDuration(next);
    writeStoredDuration(next);
    writeStoredExerciseRest(exerciseIdRef.current, next);
    setTimer((current) => {
      if (current.phase !== 'running') {
        return idle(next);
      }

      const now = Date.now();
      const nextEnd = current.startedAt + next * MS_PER_SECOND;

      if (nextEnd <= now) {
        pushArmedEndRef.current = null;
        void cancelServerTimerPush();

        return idle(next);
      }

      syncPushForRunningTimer(nextEnd);

      return {
        phase: 'running',
        remaining: Math.ceil((nextEnd - now) / MS_PER_SECOND),
        startedAt: current.startedAt,
        end: nextEnd,
      };
    });
  }

  return {
    duration,
    remaining: timer.remaining,
    running: timer.phase === 'running',
    finished: timer.phase === 'finished',
    autoStart,
    setAutoStart,
    notificationsEnabled: permissionState === 'granted',
    toggle,
    reset,
    adjustRemaining,
    changeDuration,
    notificationStatus,
    enableNotifications,
  };
}
