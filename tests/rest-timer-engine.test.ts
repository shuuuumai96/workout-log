import { describe, expect, test } from 'bun:test';
import { DEFAULT_REST_SECONDS } from '../shared/domain';
import { REST_SECONDS } from '../shared/setFields';
import {
  adjustRestRemaining,
  changeRestDuration,
  completeFinishHold,
  createRestTimerState,
  decideCompletionNotification,
  FALLBACK_NOTIFICATION_GRACE_MS,
  FINISHED_HOLD_MS,
  finishHoldRemainingMs,
  MS_PER_SECOND,
  PUSH_FALLBACK_DELAY_MS,
  resetRestTimer,
  resolveEffectiveRestDuration,
  sanitizeDuration,
  startRestTimer,
  syncExerciseDuration,
  tickRestTimer,
  toggleRestTimer,
} from '../frontend/src/features/timer/restTimerEngine';

describe('restTimerEngine（データ破壊駆動・時計注入・二重通知抑止）', () => {
  test('異常値（NaN/Infinity/負数/上限超過）を安全な範囲へ正規化する', () => {
    expect(sanitizeDuration(Number.NaN)).toBe(DEFAULT_REST_SECONDS);
    expect(sanitizeDuration(Number.POSITIVE_INFINITY)).toBe(
      DEFAULT_REST_SECONDS,
    );
    expect(sanitizeDuration(-999)).toBe(REST_SECONDS.minimum);
    expect(sanitizeDuration(99_999)).toBe(REST_SECONDS.maximum);
    expect(sanitizeDuration(89.6)).toBe(90);
  });

  test('種目別休憩秒数は同期正本（journal）を古い localStorage より優先する', () => {
    expect(
      resolveEffectiveRestDuration({
        journalRestSeconds: 120,
        storedExerciseRest: 60,
        defaultDuration: 180,
      }),
    ).toBe(120);

    expect(
      resolveEffectiveRestDuration({
        journalRestSeconds: undefined,
        storedExerciseRest: 90,
        defaultDuration: 180,
      }),
    ).toBe(90);

    expect(
      resolveEffectiveRestDuration({
        journalRestSeconds: Number.NaN,
        storedExerciseRest: undefined,
        defaultDuration: 180,
      }),
    ).toBe(180);
  });

  test('開始・一時停止・再開・リセット・残秒調整が注入時計で正確に遷移する', () => {
    const t0 = 1_000_000;
    const initial = createRestTimerState(180);

    const started = toggleRestTimer(initial, t0);

    expect(started.effect).toBe('started');
    expect(started.state.timer.phase).toBe('running');
    if (started.effect === 'started') {
      expect(started.targetEnd).toBe(t0 + 180 * MS_PER_SECOND);
    }

    // 45.2秒後に一時停止 → 切り上げで 135秒残り
    const paused = toggleRestTimer(started.state, t0 + 45_200);

    expect(paused.effect).toBe('paused');
    expect(paused.state.timer).toEqual({ phase: 'idle', remaining: 135 });

    // 残秒を -15秒、異常値(NaN/0)は無視
    expect(adjustRestRemaining(paused.state, Number.NaN, t0).state).toBe(
      paused.state,
    );
    expect(adjustRestRemaining(paused.state, 0, t0).state).toBe(paused.state);
    const adjusted = adjustRestRemaining(paused.state, -15, t0);

    expect(adjusted.state.timer).toEqual({ phase: 'idle', remaining: 120 });

    // 再開時は一時停止した 120秒から開始
    const resumed = toggleRestTimer(adjusted.state, t0 + 60_000);

    expect(resumed.effect).toBe('started');
    if (resumed.effect === 'started') {
      expect(resumed.targetEnd).toBe(t0 + 60_000 + 120 * MS_PER_SECOND);
    }

    // リセットで元の duration へ戻る
    const reset = resetRestTimer(resumed.state);

    expect(reset.timer).toEqual({ phase: 'idle', remaining: 180 });
  });

  test('スリープ復帰で終了時刻を跨いだ場合、4秒以内は finished・4秒超過は idle へ遷移する', () => {
    const t0 = 2_000_000;
    const { state: running, targetEnd } = startRestTimer(
      createRestTimerState(60),
      t0,
    );

    // 途中ティック
    const mid = tickRestTimer(running, t0 + 10_400);

    expect(mid.state.timer.remaining).toBe(50);
    expect(mid.nextTickDelayMs).toBe(600);
    expect(mid.completedEnd).toBeUndefined();

    // 終了から 1秒後に復帰 → finished 保持に入り、残り保持時間は 3000ms
    const justEnded = tickRestTimer(running, targetEnd + 1_000);

    expect(justEnded.completedEnd).toBe(targetEnd);
    expect(justEnded.state.timer).toEqual({
      phase: 'finished',
      remaining: 0,
      finishedAt: targetEnd,
    });
    expect(finishHoldRemainingMs(justEnded.state, targetEnd + 1_000)).toBe(
      FINISHED_HOLD_MS - 1_000,
    );
    expect(completeFinishHold(justEnded.state).timer).toEqual({
      phase: 'idle',
      remaining: 60,
    });

    // 終了から 10秒後にスリープ復帰 → finished を飛ばして idle へ戻る
    const wokeLate = tickRestTimer(running, targetEnd + 10_000);

    expect(wokeLate.completedEnd).toBe(targetEnd);
    expect(wokeLate.state.timer).toEqual({ phase: 'idle', remaining: 60 });
  });

  test('実行中の duration 短縮で既に終了時刻を過ぎた場合はキャンセルして idle へ戻す', () => {
    const t0 = 3_000_000;
    const { state: running } = startRestTimer(createRestTimerState(180), t0);

    // 100秒経過後に duration を 60秒へ短縮 → 既に超過なので cancelled
    const shortenedPast = changeRestDuration(running, 60, t0 + 100_000);

    expect(shortenedPast.effect).toBe('cancelled');
    expect(shortenedPast.state.duration).toBe(60);
    expect(shortenedPast.state.timer).toEqual({ phase: 'idle', remaining: 60 });

    // 10秒経過後に 120秒へ変更 → rescheduled
    const shortenedFuture = changeRestDuration(running, 120, t0 + 10_000);

    expect(shortenedFuture.effect).toBe('rescheduled');
    expect(shortenedFuture.nextEnd).toBe(t0 + 120_000);
    expect(shortenedFuture.state.timer.remaining).toBe(110);

    // 待機中の種目切替は未開始時のみ remaining を追従させる
    const idleSync = syncExerciseDuration(createRestTimerState(180), 90);

    expect(idleSync.timer).toEqual({ phase: 'idle', remaining: 90 });
  });

  test('終了通知ポリシーは SW Push 重複・5分猶予超過・未許可を正確に抑止する', () => {
    const end = 5_000_000;

    // 未許可は skip
    expect(
      decideCompletionNotification({
        completedEnd: end,
        nowMs: end,
        permissionGranted: false,
        pushArmedEnd: null,
        swPushedAt: null,
      }),
    ).toEqual({ action: 'skip' });

    // 5分超過のスリープ復帰は skip
    expect(
      decideCompletionNotification({
        completedEnd: end,
        nowMs: end + FALLBACK_NOTIFICATION_GRACE_MS + 1,
        permissionGranted: true,
        pushArmedEnd: null,
        swPushedAt: null,
      }),
    ).toEqual({ action: 'skip' });

    // SW Push 受信済み（10秒以内）は二重通知防止で skip
    expect(
      decideCompletionNotification({
        completedEnd: end,
        nowMs: end + 500,
        permissionGranted: true,
        pushArmedEnd: end,
        swPushedAt: end + 200,
      }),
    ).toEqual({ action: 'skip' });

    // SW Push 予約中でまだ未着なら残り猶予時間だけ遅延
    expect(
      decideCompletionNotification({
        completedEnd: end,
        nowMs: end + 300,
        permissionGranted: true,
        pushArmedEnd: end,
        swPushedAt: null,
      }),
    ).toEqual({ action: 'delay', delayMs: PUSH_FALLBACK_DELAY_MS - 300 });

    // Push 未予約なら即時通知
    expect(
      decideCompletionNotification({
        completedEnd: end,
        nowMs: end + 100,
        permissionGranted: true,
        pushArmedEnd: null,
        swPushedAt: null,
      }),
    ).toEqual({ action: 'send_now' });
  });
});
