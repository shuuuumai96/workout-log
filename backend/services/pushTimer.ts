import { PushSchedulePolicy } from '../domain/policies/PushSchedulePolicy.js';
import type { PushTimerRepository } from '../domain/repositories.js';
import { PushEndpoint } from '../domain/values/PushEndpoint.js';
import { ScheduledFireTime } from '../domain/values/ScheduledFireTime.js';
import {
  PushDeliveryError,
  buildSafeErrorLogMeta,
  buildVapidAuthorization,
  generateVapidKeyPair,
  keysFromJwk,
  type VapidKeys,
} from './pushProtocol.js';

export { PushDeliveryError, buildVapidAuthorization };

const VAPID_META_KEY = 'vapid_jwk';
const PUSH_TTL_SECONDS = '120';
const PUSH_URGENCY = 'high';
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
    private readonly policy: PushSchedulePolicy = PushSchedulePolicy.DEFAULT,
  ) {
    this.keys = loadOrCreateVapidKeys(repository, logger);
    this.restorePendingTimers();
  }

  publicKey(): string {
    return this.keys.publicKey;
  }

  schedule(endpoint: PushEndpoint, fireTime: ScheduledFireTime): void {
    this.clearHandle(endpoint.value);
    this.repository.upsertPushTimer(endpoint.value, fireTime.valueMs);
    this.pruneExcessTimers();
    this.armTimer(endpoint, fireTime);
  }

  cancel(endpoint: PushEndpoint): void {
    this.clearHandle(endpoint.value);
    this.repository.deletePushTimer(endpoint.value);
  }

  close(): void {
    for (const handle of this.timers.values()) {
      clearTimeout(handle);
    }

    this.timers.clear();
  }

  private clearHandle(endpointValue: string) {
    const existing = this.timers.get(endpointValue);

    if (existing !== undefined) {
      clearTimeout(existing);
      this.timers.delete(endpointValue);
    }
  }

  private pruneExcessTimers() {
    const rows = this.repository.listPushTimers();
    const targets = this.policy.overflowEndpoints(
      rows.map((row) => row.endpoint),
    );

    if (targets.length === 0) {
      return;
    }

    for (const endpoint of targets) {
      this.clearHandle(endpoint);
    }

    this.repository.deletePushTimers(targets);
  }

  private restorePendingTimers() {
    const now = Date.now();
    const rows = this.repository.listPushTimers();

    for (const row of rows) {
      const fireTime = ScheduledFireTime.restorePending(
        row.fire_at_ms,
        now,
        this.policy,
      );

      if (!fireTime) {
        this.repository.deletePushTimer(row.endpoint);
        continue;
      }

      try {
        const endpoint = new PushEndpoint(row.endpoint, this.policy);

        this.armTimer(endpoint, fireTime);
      } catch (err) {
        this.logger.warn(
          {
            endpointOrigin: PushEndpoint.safeOriginOf(row.endpoint),
            ...buildSafeErrorLogMeta(err),
          },
          '不正なPushタイマー予約を削除しました',
        );
        this.repository.deletePushTimer(row.endpoint);
      }
    }
  }

  private armTimer(endpoint: PushEndpoint, fireTime: ScheduledFireTime) {
    const delay = fireTime.delayMsFrom();
    const handle = setTimeout(() => {
      this.timers.delete(endpoint.value);
      this.repository.deletePushTimer(endpoint.value);
      void this.sendPush(endpoint);
    }, delay);

    handle.unref?.();
    this.timers.set(endpoint.value, handle);
  }

  private async sendPush(endpoint: PushEndpoint) {
    try {
      const authorization = buildVapidAuthorization(endpoint.origin, this.keys);

      await this.dispatch(endpoint.value, {
        Authorization: authorization,
        TTL: PUSH_TTL_SECONDS,
        Urgency: PUSH_URGENCY,
      });
    } catch (err) {
      this.logger.warn(
        {
          endpointOrigin: endpoint.origin,
          ...buildSafeErrorLogMeta(err, { includeStackFrames: true }),
        },
        '休憩タイマーのWeb Push送信に失敗しました',
      );
    }
  }
}
