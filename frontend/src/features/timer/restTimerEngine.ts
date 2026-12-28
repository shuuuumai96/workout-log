import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import { REST_SECONDS } from '../../../../shared/setFields';

export const MS_PER_SECOND = 1000;

export const FINISHED_HOLD_MS = 4_000;

export const FALLBACK_NOTIFICATION_GRACE_MS = 5 * 60_000;

export const PUSH_FALLBACK_DELAY_MS = 1_500;

export const SW_PUSH_DEDUP_WINDOW_MS = 10_000;

export type TimerPhase =
  | { phase: 'idle'; remaining: number }
  | { phase: 'running'; remaining: number; startedAt: number; end: number }
  | { phase: 'finished'; remaining: 0; finishedAt: number };

export type RestTimerState = {
  duration: number;
  timer: TimerPhase;
};

export type CompletionNotificationDecision =
  | { action: 'skip' }
  | { action: 'send_now' }
  | { action: 'delay'; delayMs: number };

/** 異常値（NaN/Infinity/負数/上限超過）を安全な休憩秒数範囲へ正規化する。 */
export function sanitizeDuration(
  value: number,
  fallback = DEFAULT_REST_SECONDS,
): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(
    REST_SECONDS.minimum,
    Math.min(REST_SECONDS.maximum, Math.round(value)),
  );
}

/**
 * 種目別休憩秒数の優先順位を単一箇所で定義する。
 * サーバー・ローカルDBと同期される journal 側の `link.rest_seconds` を正本として優先し、
 * 未指定時のみ端末内 `localStorage` → 既定秒数へフォールバックする。
 */
export function resolveEffectiveRestDuration({
  journalRestSeconds,
  storedExerciseRest,
  defaultDuration,
}: {
  journalRestSeconds?: number;
  storedExerciseRest?: number;
  defaultDuration: number;
}): number {
  if (
    journalRestSeconds !== undefined &&
    Number.isFinite(journalRestSeconds) &&
    journalRestSeconds >= REST_SECONDS.minimum
  ) {
    return sanitizeDuration(journalRestSeconds, defaultDuration);
  }

  if (
    storedExerciseRest !== undefined &&
    Number.isFinite(storedExerciseRest) &&
    storedExerciseRest >= REST_SECONDS.minimum
  ) {
    return sanitizeDuration(storedExerciseRest, defaultDuration);
  }

  return sanitizeDuration(defaultDuration);
}

export function createRestTimerState(initialDuration: number): RestTimerState {
  const duration = sanitizeDuration(initialDuration);

  return {
    duration,
    timer: { phase: 'idle', remaining: duration },
  };
}

export function secondsUntilEnd(end: number, nowMs: number): number {
  return Math.max(0, Math.ceil((end - nowMs) / MS_PER_SECOND));
}

export function syncExerciseDuration(
  state: RestTimerState,
  nextDuration: number,
): RestTimerState {
  const next = sanitizeDuration(nextDuration, state.duration);

  if (next === state.duration) {
    return state;
  }

  const timer: TimerPhase =
    state.timer.phase === 'idle' && state.timer.remaining === state.duration
      ? { phase: 'idle', remaining: next }
      : state.timer;

  return { duration: next, timer };
}

export function startRestTimer(
  state: RestTimerState,
  nowMs: number,
  overrideSeconds?: number,
): { state: RestTimerState; targetEnd: number } {
  const duration =
    overrideSeconds !== undefined
      ? sanitizeDuration(overrideSeconds, state.duration)
      : state.duration;
  const remainingSeconds =
    overrideSeconds !== undefined
      ? duration
      : state.timer.phase === 'idle' && state.timer.remaining > 0
        ? state.timer.remaining
        : duration;
  const targetEnd = nowMs + remainingSeconds * MS_PER_SECOND;
  const startedAt = targetEnd - duration * MS_PER_SECOND;

  return {
    state: {
      duration,
      timer: {
        phase: 'running',
        remaining: remainingSeconds,
        startedAt,
        end: targetEnd,
      },
    },
    targetEnd,
  };
}

export function toggleRestTimer(
  state: RestTimerState,
  nowMs: number,
):
  | { state: RestTimerState; effect: 'paused' }
  | { state: RestTimerState; effect: 'started'; targetEnd: number } {
  if (state.timer.phase === 'running') {
    const pausedRemaining = secondsUntilEnd(state.timer.end, nowMs);

    return {
      state: {
        duration: state.duration,
        timer: {
          phase: 'idle',
          remaining: pausedRemaining || state.duration,
        },
      },
      effect: 'paused',
    };
  }

  const started = startRestTimer(state, nowMs);

  return {
    state: started.state,
    effect: 'started',
    targetEnd: started.targetEnd,
  };
}

export function resetRestTimer(state: RestTimerState): RestTimerState {
  return {
    duration: state.duration,
    timer: { phase: 'idle', remaining: state.duration },
  };
}

export function adjustRestRemaining(
  state: RestTimerState,
  deltaSeconds: number,
  nowMs: number,
): { state: RestTimerState; rescheduledEnd?: number } {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds === 0) {
    return { state };
  }

  if (state.timer.phase === 'running') {
    const nextRemaining = sanitizeDuration(
      secondsUntilEnd(state.timer.end, nowMs) + deltaSeconds,
      state.duration,
    );
    const nextEnd = nowMs + nextRemaining * MS_PER_SECOND;

    return {
      state: {
        duration: state.duration,
        timer: {
          phase: 'running',
          remaining: nextRemaining,
          startedAt: state.timer.startedAt,
          end: nextEnd,
        },
      },
      rescheduledEnd: nextEnd,
    };
  }

  const base =
    state.timer.phase === 'idle' ? state.timer.remaining : state.duration;
  const nextRemaining = sanitizeDuration(base + deltaSeconds, state.duration);

  return {
    state: {
      duration: state.duration,
      timer: { phase: 'idle', remaining: nextRemaining },
    },
  };
}

export function changeRestDuration(
  state: RestTimerState,
  nextSeconds: number,
  nowMs: number,
): {
  state: RestTimerState;
  effect: 'none' | 'cancelled' | 'rescheduled';
  nextEnd?: number;
} {
  if (!Number.isFinite(nextSeconds)) {
    return { state, effect: 'none' };
  }

  const next = sanitizeDuration(nextSeconds, state.duration);

  if (state.timer.phase !== 'running') {
    return {
      state: { duration: next, timer: { phase: 'idle', remaining: next } },
      effect: 'none',
    };
  }

  const nextEnd = state.timer.startedAt + next * MS_PER_SECOND;

  if (nextEnd <= nowMs) {
    return {
      state: { duration: next, timer: { phase: 'idle', remaining: next } },
      effect: 'cancelled',
    };
  }

  return {
    state: {
      duration: next,
      timer: {
        phase: 'running',
        remaining: Math.ceil((nextEnd - nowMs) / MS_PER_SECOND),
        startedAt: state.timer.startedAt,
        end: nextEnd,
      },
    },
    effect: 'rescheduled',
    nextEnd,
  };
}

export function tickRestTimer(
  state: RestTimerState,
  nowMs: number,
): {
  state: RestTimerState;
  nextTickDelayMs?: number;
  completedEnd?: number;
} {
  if (state.timer.phase !== 'running') {
    return { state };
  }

  const { end } = state.timer;
  const milliseconds = Math.max(0, end - nowMs);
  const remaining = Math.ceil(milliseconds / MS_PER_SECOND);

  if (remaining > 0) {
    const nextTickDelayMs = milliseconds - (remaining - 1) * MS_PER_SECOND;
    const nextState =
      state.timer.remaining === remaining
        ? state
        : {
            duration: state.duration,
            timer: { ...state.timer, remaining },
          };

    return { state: nextState, nextTickDelayMs };
  }

  const holdAlreadyElapsed = nowMs - end >= FINISHED_HOLD_MS;

  return {
    state: {
      duration: state.duration,
      timer: holdAlreadyElapsed
        ? { phase: 'idle', remaining: state.duration }
        : { phase: 'finished', remaining: 0, finishedAt: end },
    },
    completedEnd: end,
  };
}

export function finishHoldRemainingMs(
  state: RestTimerState,
  nowMs: number,
): number | null {
  if (state.timer.phase !== 'finished') {
    return null;
  }

  return Math.max(0, FINISHED_HOLD_MS - (nowMs - state.timer.finishedAt));
}

export function completeFinishHold(state: RestTimerState): RestTimerState {
  if (state.timer.phase !== 'finished') {
    return state;
  }

  return {
    duration: state.duration,
    timer: { phase: 'idle', remaining: state.duration },
  };
}

export function shouldSuppressFallbackAfterSwPush(
  completedEnd: number,
  swPushedAt: number | null,
): boolean {
  return (
    swPushedAt !== null &&
    Math.abs(swPushedAt - completedEnd) < SW_PUSH_DEDUP_WINDOW_MS
  );
}

/**
 * タイマー終了時のクライアント側フォールバック通知可否と遅延時間を判定する純粋ポリシー。
 * - 終了から 5 分を超過したスリープ復帰時は通知しない。
 * - SW Push 予約済みの場合は 1.5 秒の猶予を設けて二重通知を抑止する。
 */
export function decideCompletionNotification({
  completedEnd,
  nowMs,
  permissionGranted,
  pushArmedEnd,
  swPushedAt,
}: {
  completedEnd: number;
  nowMs: number;
  permissionGranted: boolean;
  pushArmedEnd: number | null;
  swPushedAt: number | null;
}): CompletionNotificationDecision {
  const lateMs = nowMs - completedEnd;

  if (!permissionGranted || lateMs > FALLBACK_NOTIFICATION_GRACE_MS) {
    return { action: 'skip' };
  }

  if (shouldSuppressFallbackAfterSwPush(completedEnd, swPushedAt)) {
    return { action: 'skip' };
  }

  const remainingFallbackMs = PUSH_FALLBACK_DELAY_MS - lateMs;

  if (pushArmedEnd === completedEnd && remainingFallbackMs > 0) {
    return { action: 'delay', delayMs: remainingFallbackMs };
  }

  return { action: 'send_now' };
}
