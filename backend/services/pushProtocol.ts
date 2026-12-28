import {
  createPrivateKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';

const DEFAULT_VAPID_SUBJECT = 'mailto:noreply@example.com';
const VAPID_EXPIRATION_SECONDS = 12 * 3600;
const UNCOMPRESSED_POINT_PREFIX = 0x04;

export type VapidKeys = {
  publicKey: string;
  privateKey: KeyObject;
};

export class PushDeliveryError extends Error {
  constructor(readonly status: number) {
    super(`Push delivery failed with status ${status}`);
    this.name = 'PushDeliveryError';
  }
}

function encodeJsonBase64Url(value: Record<string, unknown>) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function keysFromJwk(jwk: JsonWebKey): VapidKeys {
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

export function generateVapidKeyPair(): { jwk: JsonWebKey; keys: VapidKeys } {
  const { privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = privateKey.export({ format: 'jwk' });

  return { jwk, keys: keysFromJwk(jwk) };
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

export function buildSafeErrorLogMeta(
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
