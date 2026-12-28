const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
] as const;

const DEFAULT_MAX_ACTIVE_TIMERS = 32;
const DEFAULT_PAST_GRACE_MS = 5_000;
const DEFAULT_STALE_STARTUP_GRACE_MS = 60_000;
const DEFAULT_MAX_FUTURE_MS = 24 * 3600 * 1000 + 60_000;

/**
 * Web Push 休憩タイマー予約の許可条件・保持上限・失効基準をカプセル化するポリシー。
 */
export class PushSchedulePolicy {
  static readonly DEFAULT = new PushSchedulePolicy();

  readonly maxActiveTimers: number;

  readonly pastGraceMs: number;

  readonly staleStartupGraceMs: number;

  readonly maxFutureMs: number;

  constructor(
    options: {
      maxActiveTimers?: number;
      pastGraceMs?: number;
      staleStartupGraceMs?: number;
      maxFutureMs?: number;
    } = {},
  ) {
    this.maxActiveTimers = options.maxActiveTimers ?? DEFAULT_MAX_ACTIVE_TIMERS;
    this.pastGraceMs = options.pastGraceMs ?? DEFAULT_PAST_GRACE_MS;
    this.staleStartupGraceMs =
      options.staleStartupGraceMs ?? DEFAULT_STALE_STARTUP_GRACE_MS;
    this.maxFutureMs = options.maxFutureMs ?? DEFAULT_MAX_FUTURE_MS;
  }

  isAllowedHost(hostname: string): boolean {
    const lower = hostname.toLowerCase();

    return (
      ALLOWED_PUSH_EXACT_HOSTS.has(lower) ||
      ALLOWED_PUSH_HOST_SUFFIXES.some(
        (suffix) => lower === suffix.slice(1) || lower.endsWith(suffix),
      )
    );
  }

  isWithinScheduleWindow(fireAtMs: number, nowMs: number): boolean {
    return (
      Number.isInteger(fireAtMs) &&
      fireAtMs >= nowMs - this.pastGraceMs &&
      fireAtMs <= nowMs + this.maxFutureMs
    );
  }

  isStaleOnStartup(fireAtMs: number, nowMs: number): boolean {
    return fireAtMs < nowMs - this.staleStartupGraceMs;
  }

  /** 保持上限を超過した古い予約エンドポイントを先頭から抽出する。 */
  overflowEndpoints(sortedEndpoints: readonly string[]): string[] {
    const overflow = sortedEndpoints.length - this.maxActiveTimers;

    return overflow > 0 ? sortedEndpoints.slice(0, overflow) : [];
  }
}
