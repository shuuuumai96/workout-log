import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  checkNativeNotificationPermission,
  isNativeApp,
  requestNativeNotificationPermission,
  triggerHaptic,
} from '../../lib/nativeBridge';
import {
  adjustRestRemaining,
  changeRestDuration,
  completeFinishHold,
  createRestTimerState,
  decideCompletionNotification,
  finishHoldRemainingMs,
  resetRestTimer,
  resolveEffectiveRestDuration,
  shouldSuppressFallbackAfterSwPush,
  startRestTimer,
  syncExerciseDuration,
  tickRestTimer,
  toggleRestTimer,
  type RestTimerState,
} from './restTimerEngine';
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
import {
  notificationPermission,
  PERMISSION_LABEL,
  readStoredAutoStart,
  readStoredDuration,
  readStoredExerciseRest,
  writeStoredAutoStart,
  writeStoredDuration,
  writeStoredExerciseRest,
  type PermissionCapability,
} from './timerPreferences';

const VISIBILITY_CHANGE_EVENT = 'visibilitychange';
const MESSAGE_EVENT = 'message';
const VISIBLE_VISIBILITY_STATE = 'visible';

const NATIVE_PERMISSION_LABEL: Record<PermissionCapability, string> = {
  ...PERMISSION_LABEL,
  denied:
    '通知が許可されていません。Androidのアプリ設定から通知を有効にしてください。',
};

function initialPermissionState(): PermissionCapability {
  return isNativeApp() ? 'default' : notificationPermission();
}

function labelForPermission(permission: PermissionCapability): string {
  return (isNativeApp() ? NATIVE_PERMISSION_LABEL : PERMISSION_LABEL)[
    permission
  ];
}

export type AutoStartTrigger = {
  id: number;
  seconds: number;
};

/**
 * 種目別の休憩タイマーを管理するフック。
 * 純粋な状態遷移・スリープ復帰の差分計算・二重通知抑止ポリシーは `restTimerEngine` へ委譲し、
 * このフックはブラウザ／ネイティブ通知アダプターとタイマー駆動の接続のみを担当する。
 */
export function useRestTimer(options?: {
  exerciseId?: string;
  exerciseRestSeconds?: number;
  autoStartTrigger?: AutoStartTrigger | null;
}) {
  const exerciseId = options?.exerciseId;
  const effectiveDuration = resolveEffectiveRestDuration({
    journalRestSeconds: options?.exerciseRestSeconds,
    storedExerciseRest: readStoredExerciseRest(exerciseId),
    defaultDuration: readStoredDuration(),
  });
  const autoStartTrigger = options?.autoStartTrigger;
  const [state, setState] = useState<RestTimerState>(() =>
    createRestTimerState(effectiveDuration),
  );
  const [autoStart, setAutoStartState] = useState(readStoredAutoStart);
  const [permissionState, setPermissionState] = useState<PermissionCapability>(
    initialPermissionState,
  );
  const [notificationStatus, setNotificationStatus] = useState<string>(() =>
    labelForPermission(initialPermissionState()),
  );
  const stateRef = useRef(state);
  const exerciseIdRef = useRef(exerciseId);
  const autoStartRef = useRef(autoStart);
  const permissionStateRef = useRef(permissionState);
  const lastAutoStartIdRef = useRef(autoStartTrigger?.id ?? 0);
  const notifiedEndRef = useRef<number | null>(null);
  const pushArmedEndRef = useRef<number | null>(null);
  const swPushedAtRef = useRef<number | null>(null);
  const fallbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  stateRef.current = state;
  exerciseIdRef.current = exerciseId;
  autoStartRef.current = autoStart;
  permissionStateRef.current = permissionState;

  const { duration, timer } = state;
  const end = timer.phase === 'running' ? timer.end : null;
  const finishedAt = timer.phase === 'finished' ? timer.finishedAt : null;

  const clearFallbackTimeout = useCallback(() => {
    if (fallbackTimeoutRef.current !== undefined) {
      clearTimeout(fallbackTimeoutRef.current);
      fallbackTimeoutRef.current = undefined;
    }
  }, []);

  const syncPushForRunningTimer = useCallback((targetEnd: number) => {
    if (!isNativeApp() && notificationPermission() !== 'granted') {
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
  }, []);

  useEffect(() => {
    setState((current) => syncExerciseDuration(current, effectiveDuration));
  }, [effectiveDuration]);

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

    clearFallbackTimeout();
    unlockTimerAudio();
    void dismissTimerNotifications();
    const started = startRestTimer(
      stateRef.current,
      Date.now(),
      autoStartTrigger.seconds,
    );

    setState(started.state);
    syncPushForRunningTimer(started.targetEnd);
  }, [autoStartTrigger, clearFallbackTimeout, syncPushForRunningTimer]);

  function setAutoStart(enabled: boolean) {
    setAutoStartState(enabled);
    writeStoredAutoStart(enabled);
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
  }, [clearFallbackTimeout]);

  useEffect(() => {
    if (!isNativeApp()) {
      return;
    }

    let active = true;
    const syncNativePermission = () => {
      void checkNativeNotificationPermission().then((next) => {
        if (!active || permissionStateRef.current === next) {
          return;
        }

        setPermissionState(next);
        setNotificationStatus(labelForPermission(next));
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === VISIBLE_VISIBILITY_STATE) {
        syncNativePermission();
      }
    };

    syncNativePermission();
    document.addEventListener(VISIBILITY_CHANGE_EVENT, handleVisibilityChange);

    return () => {
      active = false;
      document.removeEventListener(
        VISIBILITY_CHANGE_EVENT,
        handleVisibilityChange,
      );
    };
  }, []);

  async function enableNotifications() {
    if (isNativeApp()) {
      const granted = await requestNativeNotificationPermission();

      setPermissionState(granted ? 'granted' : 'denied');
      if (!granted) {
        setNotificationStatus(NATIVE_PERMISSION_LABEL.denied);

        return;
      }

      if (stateRef.current.timer.phase === 'running') {
        syncPushForRunningTimer(stateRef.current.timer.end);
      }

      const sent = await showTimerNotification('test');

      setNotificationStatus(
        sent
          ? 'テスト通知を送信しました。オフラインやスリープ中でも休憩終了をお知らせします。'
          : 'テスト通知を表示できませんでした。Androidのアプリ設定から通知を確認してください。',
      );

      return;
    }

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

      if (stateRef.current.timer.phase === 'running') {
        syncPushForRunningTimer(stateRef.current.timer.end);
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

    const notifyCompletion = (completedEnd: number, nowMs: number) => {
      if (notifiedEndRef.current === completedEnd) {
        return;
      }

      notifiedEndRef.current = completedEnd;
      if (document.visibilityState === VISIBLE_VISIBILITY_STATE) {
        playTimerCompletionFeedback();
      }

      const decision = decideCompletionNotification({
        completedEnd,
        nowMs,
        permissionGranted: notificationPermission() === 'granted',
        pushArmedEnd: pushArmedEndRef.current,
        swPushedAt: swPushedAtRef.current,
      });

      if (decision.action === 'skip') {
        return;
      }

      const sendClientNotification = () => {
        fallbackTimeoutRef.current = undefined;
        if (
          shouldSuppressFallbackAfterSwPush(completedEnd, swPushedAtRef.current)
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
      if (decision.action === 'delay') {
        fallbackTimeoutRef.current = setTimeout(
          sendClientNotification,
          decision.delayMs,
        );
      } else {
        sendClientNotification();
      }
    };

    const tick = () => {
      const nowMs = Date.now();
      const stepped = tickRestTimer(stateRef.current, nowMs);

      if (stepped.state !== stateRef.current) {
        setState(stepped.state);
      }

      if (stepped.nextTickDelayMs !== undefined) {
        timeout = setTimeout(tick, stepped.nextTickDelayMs);

        return;
      }

      if (stepped.completedEnd !== undefined) {
        notifyCompletion(stepped.completedEnd, nowMs);
      }
    };

    const refreshOnVisible = () => {
      if (!isNativeApp()) {
        setPermissionState(notificationPermission());
      }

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
  }, [end, clearFallbackTimeout]);

  useEffect(() => {
    if (finishedAt === null) {
      return;
    }

    const remainingHold = finishHoldRemainingMs(stateRef.current, Date.now());

    if (remainingHold === null) {
      return;
    }

    const handle = setTimeout(() => {
      setState((current) => completeFinishHold(current));
    }, remainingHold);

    return () => clearTimeout(handle);
  }, [finishedAt]);

  function toggle() {
    triggerHaptic('light');
    const result = toggleRestTimer(stateRef.current, Date.now());

    if (result.effect === 'started') {
      clearFallbackTimeout();
      unlockTimerAudio();
      void dismissTimerNotifications();
      syncPushForRunningTimer(result.targetEnd);
    } else {
      pushArmedEndRef.current = null;
      void cancelServerTimerPush();
    }

    setState(result.state);
  }

  function reset() {
    triggerHaptic('light');
    clearFallbackTimeout();
    pushArmedEndRef.current = null;
    void cancelServerTimerPush();
    void dismissTimerNotifications();
    setState((current) => resetRestTimer(current));
  }

  function adjustRemaining(deltaSeconds: number) {
    const result = adjustRestRemaining(
      stateRef.current,
      deltaSeconds,
      Date.now(),
    );

    if (result.state === stateRef.current) {
      return;
    }

    triggerHaptic('selection');
    setState(result.state);
    if (result.rescheduledEnd !== undefined) {
      syncPushForRunningTimer(result.rescheduledEnd);
    }
  }

  function changeDuration(value: number) {
    const result = changeRestDuration(stateRef.current, value, Date.now());

    if (result.state === stateRef.current && result.effect === 'none') {
      return;
    }

    writeStoredDuration(result.state.duration);
    writeStoredExerciseRest(exerciseIdRef.current, result.state.duration);

    if (result.effect === 'cancelled') {
      pushArmedEndRef.current = null;
      void cancelServerTimerPush();
    } else if (
      result.effect === 'rescheduled' &&
      result.nextEnd !== undefined
    ) {
      syncPushForRunningTimer(result.nextEnd);
    }

    setState(result.state);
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
