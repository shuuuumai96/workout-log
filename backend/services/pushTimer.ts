import {
  createPrivateKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { validationError } from '../errors.js';

export interface PushTimerRecord {
  endpoint: string;
  fire_at_ms: number;
}

/** Web Push 鍵と予約タイマーの永続化リポジトリ境界。 */
export interface PushTimerRepository {
  readMeta(key: string): string | undefined;
  upsertMeta(key: string, value: string): void;
  listPushTimers(): PushTimerRecord[];
  upsertPushTimer(endpoint: string, fireAtMs: number): void;
  deletePushTimer(endpoint: string): void;
  deletePushTimers(endpoints: string[]): void;
}

export interface PushTimerServicePort {
  publicKey(): string;
  schedule(endpoint: string, fireAtMs: number): void;
  cancel(endpoint: string): void;
  close(): void;
}

const VAPID_META_KEY = 'vapid_jwk';
const DEFAULT_VAPID_SUBJECT = 'mailto:noreply@example.com';
const VAPID_EXPIRATION_SECONDS = 12 * 3600;
const PUSH_TTL_SECONDS = '120';
const PUSH_URGENCY = 'high';
const MAX_ENDPOINT_LENGTH = 2048;
const MAX_ACTIVE_TIMERS = 32;
const PAST_GRACE_MS = 5_000;
const STALE_STARTUP_GRACE_MS = 60_000;
const MAX_FUTURE_MS = 24 * 3600 * 1000 + 60_000;
const UNCOMPRESSED_POINT_PREFIX = 0x04;

const PUSH_FETCH_TIMEOUT_MS = 10_000;
const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
]);
const ALLOWED_PUSH_HOST_SUFFIXES = [
  '.push.apple.com',
  '.push.services.mozilla.com',
  '.notify.windows.com',
];

type VapidKeys = {
  publicKey: string;
  privateKey: KeyObject;
};

export type PushDispatcher = (
  endpoint: string,
  headers: Record<string, string>,
) => Promise<void>;

function isAllowedPushHost(hostname: string) {
  const lower = hostname.toLowerCase();

  return (
    ALLOWED_PUSH_EXACT_HOSTS.has(lower) ||
    ALLOWED_PUSH_HOST_SUFFIXES.some(
      (suffix) => lower === suffix.slice(1) || lower.endsWith(suffix),
    )
  );
}

/** SSRFを防ぐため、標準ブラウザのHTTPS Web Push配信先のみ許可する。 */
export function validatePushEndpoint(endpoint: string) {
  if (!endpoint || endpoint.length > MAX_ENDPOINT_LENGTH) {
    throw validationError('通知の送信先URLが無効です');
  }

  const parsed = URL.parse(endpoint);

  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.pathname.length <= 1 ||
    !isAllowedPushHost(parsed.hostname)
  ) {
    throw validationError('通知の送信先URLが許可されていません');
  }

  return parsed;
}

function encodeJsonBase64Url(value: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function keysFromJwk(jwk: JsonWebKey): VapidKeys {
  if (!jwk.x || !jwk.y || !jwk.d) {
    throw new Error('Invalid VAPID JWK');
  }

  const privateKey = createPrivateKey({ key: jwk, format: 'jwk' });
  const publicBytes = Buffer.concat([
    Buffer.from([UNCOMPRESSED_POINT_PREFIX]),
    Buffer.from(jwk.x, 'base64url'),
    Buffer.from(jwk.y, 'base64url'),
  ]);

  return {
    publicKey: publicBytes.toString('base64url'),
    privateKey,
  };
}

export class PushDeliveryError extends Error {
  constructor(readonly status: number) {
    super(`Push delivery failed with status ${status}`);
    this.name = 'PushDeliveryError';
  }
}

export type PushTimerLogger = {
  warn(obj: Record<string, unknown>, msg: string): void;
};

const defaultLogger: PushTimerLogger = {
  warn: (obj, msg) => console.warn(msg, obj),
};

function safeEndpointOrigin(endpoint: string): string {
  return URL.canParse(endpoint) ? new URL(endpoint).origin : 'invalid-url';
}

function readErrorCode(value: unknown): string | number | undefined {
  if (typeof value !== 'object' || value === null || !('code' in value)) {
    return undefined;
  }

  const code = (value as { code?: unknown }).code;

  return typeof code === 'string' || typeof code === 'number'
    ? code
    : undefined;
}

/** スタック1行目の例外メッセージには秘密鍵断片やURLトークンが混ざり得るためフレーム行だけ残す。 */
function extractStackFrames(error: Error): string | undefined {
  if (!error.stack) {
    return undefined;
  }

  const frames = error.stack
    .split('\n')
    .slice(1)
    .filter((line) => line.trimStart().startsWith('at '));

  return frames.length > 0 ? frames.join('\n') : undefined;
}

function buildSafeErrorLogMeta(
  err: unknown,
  options?: { includeStackFrames?: boolean },
): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    errorName: err instanceof Error ? err.name || 'Error' : typeof err,
  };

  if (err instanceof PushDeliveryError) {
    meta.status = err.status;
  }

  const code = readErrorCode(err);

  if (code !== undefined) {
    meta.code = code;
  }

  if (err instanceof Error && err.cause !== undefined) {
    const causeCode = readErrorCode(err.cause);

    if (causeCode !== undefined) {
      meta.causeCode = causeCode;
    }

    if (err.cause instanceof Error && err.cause.name) {
      meta.causeName = err.cause.name;
    }
  }

  if (options?.includeStackFrames && err instanceof Error) {
    const stackFrames = extractStackFrames(err);

    if (stackFrames) {
      meta.stackFrames = stackFrames;
    }
  }

  return meta;
}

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

  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = privateKey.export({ format: 'jwk' });
  const serialized = JSON.stringify(jwk);

  repository.upsertMeta(VAPID_META_KEY, serialized);

  return keysFromJwk(jwk);
}

export function buildVapidAuthorization(
  origin: string,
  keys: VapidKeys,
  nowMs = Date.now(),
  subject = process.env.VAPID_SUBJECT?.trim() || DEFAULT_VAPID_SUBJECT,
) {
  const header = encodeJsonBase64Url({ typ: 'JWT', alg: 'ES256' });
  const payload = encodeJsonBase64Url({
    aud: origin,
    exp: Math.floor(nowMs / 1000) + VAPID_EXPIRATION_SECONDS,
    sub: subject,
  });
  const signingInput = `${header}.${payload}`;
  const signature = sign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: keys.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');

  return `vapid t=${signingInput}.${signature}, k=${keys.publicKey}`;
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

export class PushTimerService implements PushTimerServicePort {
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

  publicKey() {
    return this.keys.publicKey;
  }

  schedule(endpoint: string, fireAtMs: number) {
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

  cancel(endpoint: string) {
    validatePushEndpoint(endpoint);
    this.clearHandle(endpoint);
    this.repository.deletePushTimer(endpoint);
  }

  close() {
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
