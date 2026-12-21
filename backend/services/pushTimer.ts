import type { PushTimerRepository } from '../domain/repositories.js';
import { validationError } from '../errors.js';
import {
  PushDeliveryError,
  buildSafeErrorLogMeta,
  buildVapidAuthorization,
  generateVapidKeyPair,
  keysFromJwk,
  safeEndpointOrigin,
  validatePushEndpoint,
  type VapidKeys,
} from './pushProtocol.js';

export { PushDeliveryError, buildVapidAuthorization, validatePushEndpoint };

const VAPID_META_KEY = 'vapid_jwk';
const PUSH_TTL_SECONDS = '120';
const PUSH_URGENCY = 'high';
const MAX_ACTIVE_TIMERS = 32;
const PAST_GRACE_MS = 5_000;
const STALE_STARTUP_GRACE_MS = 60_000;
const MAX_FUTURE_MS = 24 * 3600 * 1000 + 60_000;
const PUSH_FETCH_TIMEOUT_MS = 10_000;

export type PushDispatcher = (
  endpoint: string,
  headers: Record<string, string>,
) => Promise<void>;

export type PushTimerLogger = {
  warn(obj: Record<string, unknown>, msg: string): void;
};

const defaultLogger: PushTimerLogger = {
  warn: (obj, msg) => console.warn(msg, obj),
};

function loadOrCreateVapidKeys(
  repository: PushTimerRepository,
  logger: PushTimerLogger,
): VapidKeys {
  const existing = repository.readMeta(VAPID_META_KEY);

  if (existing !== undefined) {
    try {
      return keysFromJwk(JSON.parse(existing) as JsonWebKey);
    } catch (err) {
      logger.warn(
        buildSafeErrorLogMeta(err),
        '保存済みVAPID鍵の読み込みに失敗したため再生成します',
      );
    }
  }

  const { jwk, keys } = generateVapidKeyPair();

  repository.upsertMeta(VAPID_META_KEY, JSON.stringify(jwk));

  return keys;
}

const defaultDispatcher: PushDispatcher = async (endpoint, headers) => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: new Uint8Array(0),
    redirect: 'error',
    signal: AbortSignal.timeout(PUSH_FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new PushDeliveryError(response.status);
  }
};

/** 休憩タイマーのWeb Push予約・復元・発火配信を管理するサービス。 */
export class PushTimerService {
  private readonly keys: VapidKeys;

  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly repository: PushTimerRepository,
    private readonly dispatch: PushDispatcher = defaultDispatcher,
    private readonly logger: PushTimerLogger = defaultLogger,
  ) {
    this.keys = loadOrCreateVapidKeys(repository, logger);
    this.restorePendingTimers();
  }

  publicKey(): string {
    return this.keys.publicKey;
  }

  schedule(endpoint: string, fireAtMs: number): void {
    validatePushEndpoint(endpoint);
    const now = Date.now();

    if (
      !Number.isInteger(fireAtMs) ||
      fireAtMs < now - PAST_GRACE_MS ||
      fireAtMs > now + MAX_FUTURE_MS
    ) {
      throw validationError('通知予定時刻が範囲外です');
    }

    this.clearHandle(endpoint);
    this.repository.upsertPushTimer(endpoint, fireAtMs);
    this.pruneExcessTimers();
    this.armTimer(endpoint, fireAtMs);
  }

  cancel(endpoint: string): void {
    validatePushEndpoint(endpoint);
    this.clearHandle(endpoint);
    this.repository.deletePushTimer(endpoint);
  }

  close(): void {
    for (const handle of this.timers.values()) {
      clearTimeout(handle);
    }

    this.timers.clear();
  }

  private clearHandle(endpoint: string) {
    const existing = this.timers.get(endpoint);

    if (existing !== undefined) {
      clearTimeout(existing);
      this.timers.delete(endpoint);
    }
  }

  private pruneExcessTimers() {
    const rows = this.repository.listPushTimers();
    const overflow = rows.length - MAX_ACTIVE_TIMERS;

    if (overflow <= 0) {
      return;
    }

    const targets = rows.slice(0, overflow).map((row) => row.endpoint);

    for (const endpoint of targets) {
      this.clearHandle(endpoint);
    }

    this.repository.deletePushTimers(targets);
  }

  private restorePendingTimers() {
    const now = Date.now();
    const rows = this.repository.listPushTimers();

    for (const row of rows) {
      const { endpoint, fire_at_ms: fireAtMs } = row;

      if (
        !Number.isFinite(fireAtMs) ||
        fireAtMs < now - STALE_STARTUP_GRACE_MS
      ) {
        this.repository.deletePushTimer(endpoint);
        continue;
      }

      try {
        validatePushEndpoint(endpoint);
        this.armTimer(endpoint, fireAtMs);
      } catch (err) {
        this.logger.warn(
          {
            endpointOrigin: safeEndpointOrigin(endpoint),
            ...buildSafeErrorLogMeta(err),
          },
          '不正なPushタイマー予約を削除しました',
        );
        this.repository.deletePushTimer(endpoint);
      }
    }
  }

  private armTimer(endpoint: string, fireAtMs: number) {
    const delay = Math.max(0, fireAtMs - Date.now());
    const handle = setTimeout(() => {
      this.timers.delete(endpoint);
      this.repository.deletePushTimer(endpoint);
      void this.sendPush(endpoint);
    }, delay);

    handle.unref?.();
    this.timers.set(endpoint, handle);
  }

  private async sendPush(endpoint: string) {
    try {
      const { origin } = validatePushEndpoint(endpoint);
      const authorization = buildVapidAuthorization(origin, this.keys);

      await this.dispatch(endpoint, {
        Authorization: authorization,
        TTL: PUSH_TTL_SECONDS,
        Urgency: PUSH_URGENCY,
      });
    } catch (err) {
      this.logger.warn(
        {
          endpointOrigin: safeEndpointOrigin(endpoint),
          ...buildSafeErrorLogMeta(err, { includeStackFrames: true }),
        },
        '休憩タイマーのWeb Push送信に失敗しました',
      );
    }
  }
}
