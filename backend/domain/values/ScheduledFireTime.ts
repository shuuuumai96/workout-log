import { validationError } from '../../errors.js';
import { PushSchedulePolicy } from '../policies/PushSchedulePolicy.js';

/**
 * 休憩タイマー通知の発火予定時刻（UNIX エポック ms）を表す不変な値オブジェクト。
 */
export class ScheduledFireTime {
  readonly valueMs: number;

  private constructor(valueMs: number) {
    this.valueMs = valueMs;
  }

  /** 新規予約時の許容範囲（過去猶予・未来上限）を検証して生成する。 */
  static forSchedule(
    fireAtMs: number,
    nowMs = Date.now(),
    policy = PushSchedulePolicy.DEFAULT,
  ): ScheduledFireTime {
    if (!policy.isWithinScheduleWindow(fireAtMs, nowMs)) {
      throw validationError('通知予定時刻が範囲外です');
    }

    return new ScheduledFireTime(fireAtMs);
  }

  /** 永続化済みタイマーを復元する。起動時猶予を超えた失効データや異常値は `null` を返す。 */
  static restorePending(
    fireAtMs: number,
    nowMs = Date.now(),
    policy = PushSchedulePolicy.DEFAULT,
  ): ScheduledFireTime | null {
    if (
      !Number.isFinite(fireAtMs) ||
      policy.isStaleOnStartup(fireAtMs, nowMs)
    ) {
      return null;
    }

    return new ScheduledFireTime(fireAtMs);
  }

  delayMsFrom(nowMs = Date.now()): number {
    return Math.max(0, this.valueMs - nowMs);
  }
}
