import { useEffect, useRef } from 'react';
import {
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../lib/logger';

const IDLE_RELEASE_MS = 20 * 60 * 1000;
const VISIBILITY_CHANGE_EVENT = 'visibilitychange';
const USER_ACTIVITY_EVENTS = ['pointerdown', 'keydown'] as const;

type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
};

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

/** Screen Wake Lock API が利用可能か判定する。 */
export function isScreenWakeLockSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'wakeLock' in navigator &&
    typeof (navigator as NavigatorWithWakeLock).wakeLock?.request === 'function'
  );
}

/**
 * ジム内動線に沿った画面消灯防止フック。
 * - `enabled`（設定ON）かつ `active`（記録画面表示中またはタイマー稼働中）のあいだ画面ロックを抑止する。
 * - 別アプリから復帰（visibilitychange）したら自動で再取得する。
 * - 放置対策として、`idleExemption`（タイマー稼働中）でない状態で20分間無操作なら自動解放し、
 *   次の操作で即座に再取得する。
 */
export function useScreenWakeLock({
  enabled,
  active,
  idleExempt,
}: {
  enabled: boolean;
  active: boolean;
  idleExempt: boolean;
}) {
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const idleReleasedRef = useRef(false);

  useEffect(() => {
    if (!enabled || !active || !isScreenWakeLockSupported()) {
      return;
    }

    let disposed = false;

    const releaseSentinel = async () => {
      const current = sentinelRef.current;

      sentinelRef.current = null;
      if (!current || current.released) {
        return;
      }

      try {
        await current.release();
      } catch {
        // すでにOS側で解放済みの場合は無視する
      }
    };

    const requestSentinel = async () => {
      if (
        disposed ||
        idleReleasedRef.current ||
        document.visibilityState !== 'visible' ||
        (sentinelRef.current && !sentinelRef.current.released)
      ) {
        return;
      }

      const wakeLock = (navigator as NavigatorWithWakeLock).wakeLock;

      if (!wakeLock) {
        return;
      }

      try {
        const sentinel = await wakeLock.request('screen');

        if (disposed) {
          void sentinel.release().catch(() => undefined);

          return;
        }

        sentinelRef.current = sentinel;
        sentinel.addEventListener?.('release', () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
        });
      } catch (error) {
        logClassifiedError(
          '画面消灯防止（Wake Lock）の取得に失敗しました',
          error,
          isExpectedRuntimeConstraintError,
        );
      }
    };

    const clearIdleTimer = () => {
      if (idleTimerRef.current !== null) {
        clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
    };

    const resetIdleTimer = () => {
      clearIdleTimer();
      const wasIdle = idleReleasedRef.current;

      idleReleasedRef.current = false;
      if (wasIdle) {
        void requestSentinel();
      }

      if (idleExempt) {
        return;
      }

      idleTimerRef.current = setTimeout(() => {
        idleReleasedRef.current = true;
        void releaseSentinel();
      }, IDLE_RELEASE_MS);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestSentinel();
      }
    };

    resetIdleTimer();
    void requestSentinel();
    document.addEventListener(VISIBILITY_CHANGE_EVENT, handleVisibilityChange);
    for (const eventName of USER_ACTIVITY_EVENTS) {
      window.addEventListener(eventName, resetIdleTimer, { passive: true });
    }

    return () => {
      disposed = true;
      clearIdleTimer();
      document.removeEventListener(
        VISIBILITY_CHANGE_EVENT,
        handleVisibilityChange,
      );
      for (const eventName of USER_ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, resetIdleTimer);
      }

      void releaseSentinel();
    };
  }, [enabled, active, idleExempt]);
}
