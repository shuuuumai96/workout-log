import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../backend/app.js';
import { Store } from '../backend/db/store.js';
import { PushEndpoint } from '../backend/domain/values/PushEndpoint.js';
import { ScheduledFireTime } from '../backend/domain/values/ScheduledFireTime.js';
import {
  PushDeliveryError,
  PushTimerService,
  type PushTimerLogger,
} from '../backend/services/pushTimer.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';

const VALID_FCM_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/subscription-1';
const VALID_APNS_ENDPOINT =
  'https://web.push.apple.com/QGlkc2FfcHVzaF90b2tlbl8x';

test('VAPID公開鍵を永続化し、予約時刻に署名付きWeb Pushを送信・キャンセルできる', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'workout-push-'));
  const dbPath = join(dir, 'test.db');
  const deliveries: Array<{
    endpoint: string;
    headers: Record<string, string>;
  }> = [];
  const dispatch = async (
    endpoint: string,
    headers: Record<string, string>,
  ) => {
    deliveries.push({ endpoint, headers });
  };

  try {
    const firstApp = await createApp(dbPath, '', dispatch);
    let publicKey = '';

    try {
      const keyRes = await firstApp.inject('/api/v1/push/vapid-public-key');

      assert.equal(keyRes.statusCode, HTTP_STATUS.OK);
      publicKey = keyRes.json().publicKey;
      const rawKey = Buffer.from(publicKey, 'base64url');

      assert.equal(rawKey.byteLength, 65);
      assert.equal(rawKey[0], 0x04);

      const stateBefore = await firstApp.inject('/api/v1/bootstrap');

      assert.equal(stateBefore.json().revision, 0);
    } finally {
      await firstApp.close();
    }

    const secondApp = await createApp(dbPath, '', dispatch);

    try {
      const secondKeyRes = await secondApp.inject(
        '/api/v1/push/vapid-public-key',
      );

      assert.equal(secondKeyRes.json().publicKey, publicKey);

      const cancelSchedule = await secondApp.inject({
        method: 'PUT',
        url: '/api/v1/push/timer',
        payload: {
          endpoint: VALID_APNS_ENDPOINT,
          fireAtMs: Date.now() + 5000,
        },
      });

      assert.equal(cancelSchedule.statusCode, HTTP_STATUS.OK);
      const cancelRes = await secondApp.inject({
        method: 'POST',
        url: '/api/v1/push/timer/cancel',
        payload: { endpoint: VALID_APNS_ENDPOINT },
      });

      assert.equal(cancelRes.statusCode, HTTP_STATUS.OK);

      const fireSchedule = await secondApp.inject({
        method: 'PUT',
        url: '/api/v1/push/timer',
        payload: {
          endpoint: VALID_FCM_ENDPOINT,
          fireAtMs: Date.now() + 30,
        },
      });

      assert.equal(fireSchedule.statusCode, HTTP_STATUS.OK);
      await new Promise((resolve) => setTimeout(resolve, 140));

      assert.equal(deliveries.length, 1);
      assert.equal(deliveries[0].endpoint, VALID_FCM_ENDPOINT);
      assert.equal(deliveries[0].headers.Urgency, 'high');
      assert.equal(deliveries[0].headers.TTL, '120');

      const authMatch = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(
        deliveries[0].headers.Authorization,
      );

      assert.ok(authMatch);
      assert.equal(authMatch[4], publicKey);

      const rawKey = Buffer.from(publicKey, 'base64url');
      const verifyKey = createPublicKey({
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: rawKey.subarray(1, 33).toString('base64url'),
          y: rawKey.subarray(33, 65).toString('base64url'),
        },
        format: 'jwk',
      });
      const verified = verify(
        'sha256',
        Buffer.from(`${authMatch[1]}.${authMatch[2]}`, 'utf8'),
        { key: verifyKey, dsaEncoding: 'ieee-p1363' },
        Buffer.from(authMatch[3], 'base64url'),
      );

      assert.equal(verified, true);
      const claims = JSON.parse(
        Buffer.from(authMatch[2], 'base64url').toString('utf8'),
      ) as { aud: string; sub: string; exp: number };

      assert.equal(claims.aud, 'https://fcm.googleapis.com');
      assert.doesNotMatch(claims.sub, /localhost/);
      assert.equal(
        (await secondApp.inject('/api/v1/bootstrap')).json().revision,
        0,
      );
    } finally {
      await secondApp.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Web Push予約で不正なURL（SSRF対象）や範囲外の時刻を拒否する', async () => {
  const app = await createApp(':memory:', '');

  try {
    for (const endpoint of [
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://127.0.0.1/push',
      'https://localhost/push',
      'https://169.254.169.254/latest/meta-data',
      'https://workout.example.ts.net/push',
      'https://fcm.googleapis.com:8443/fcm/send/abc',
      'https://user:pass@fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com/',
      'https://www.google.com/url?q=http://127.0.0.1',
      'https://script.google.com/macros/s/abc/exec',
      'https://storage.googleapis.com/bucket/object',
      'https://evil.fcm.googleapis.com/fcm/send/abc',
    ]) {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/push/timer',
        payload: { endpoint, fireAtMs: Date.now() + 10_000 },
      });

      assert.equal(response.statusCode, HTTP_STATUS.BAD_REQUEST, endpoint);
    }

    for (const endpoint of [
      VALID_FCM_ENDPOINT,
      'https://android.googleapis.com/gcm/send/subscription-1',
      VALID_APNS_ENDPOINT,
      'https://updates.push.services.mozilla.com/wpush/v2/subscription-1',
      'https://wns2-pn1p.notify.windows.com/w/?token=subscription-1',
    ]) {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/push/timer',
        payload: { endpoint, fireAtMs: Date.now() + 60_000 },
      });

      assert.equal(response.statusCode, HTTP_STATUS.OK, endpoint);
    }

    for (const fireAtMs of [
      Date.now() - 60_000,
      Date.now() + 48 * 3600 * 1000,
    ]) {
      const response = await app.inject({
        method: 'PUT',
        url: '/api/v1/push/timer',
        payload: { endpoint: VALID_FCM_ENDPOINT, fireAtMs },
      });

      assert.equal(response.statusCode, HTTP_STATUS.BAD_REQUEST);
    }
  } finally {
    await app.close();
  }
});

test('PushTimerServiceは機微情報を漏らさず安全な障害調査メタ情報だけをログ出力する', async () => {
  const store = new Store(':memory:');
  const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
  const logger: PushTimerLogger = {
    warn: (obj, msg) => warnings.push({ obj, msg }),
  };
  const secretJwkFragment = 'SECRET_PRIVATE_KEY_D_VALUE';
  const secretTokenPath = 'secret-subscription-token-xyz';
  const endpointWithSecret = `https://fcm.googleapis.com/fcm/send/${secretTokenPath}`;

  try {
    // 破損VAPID鍵（秘密鍵断片を含む）と不正エンドポイント予約を仕込む
    store.upsertMeta('vapid_jwk', `{"d":"${secretJwkFragment}"`);
    store.upsertPushTimer('https://127.0.0.1/secret-path', Date.now() + 30_000);

    let attempt = 0;
    const service = new PushTimerService(
      store,
      async () => {
        attempt += 1;
        if (attempt === 1) {
          const cause = Object.assign(new Error('connect ECONNREFUSED'), {
            code: 'ECONNREFUSED',
          });

          throw new TypeError(`fetch failed for ${endpointWithSecret}`, {
            cause,
          });
        }

        throw new PushDeliveryError(410);
      },
      logger,
    );

    try {
      service.schedule(
        new PushEndpoint(endpointWithSecret),
        ScheduledFireTime.forSchedule(Date.now() + 10),
      );
      await new Promise((resolve) => setTimeout(resolve, 80));

      service.schedule(
        new PushEndpoint(endpointWithSecret),
        ScheduledFireTime.forSchedule(Date.now() + 10),
      );
      await new Promise((resolve) => setTimeout(resolve, 80));

      assert.equal(warnings.length, 4);
      const serialized = JSON.stringify(warnings);

      assert.doesNotMatch(serialized, new RegExp(secretJwkFragment));
      assert.doesNotMatch(serialized, new RegExp(secretTokenPath));
      assert.doesNotMatch(serialized, /secret-path/);

      assert.equal(warnings[0].obj.errorName, 'SyntaxError');
      assert.equal(warnings[1].obj.endpointOrigin, 'https://127.0.0.1');
      assert.equal(
        warnings[2].obj.endpointOrigin,
        'https://fcm.googleapis.com',
      );
      assert.equal(warnings[2].obj.causeCode, 'ECONNREFUSED');
      assert.equal(warnings[3].obj.status, 410);
    } finally {
      service.close();
    }
  } finally {
    store.close();
  }
});

test('既定のWeb Push送信はリダイレクト追従を拒否しタイムアウト付きでfetchする', async () => {
  const store = new Store(':memory:');
  const warnings: Array<{ obj: Record<string, unknown>; msg: string }> = [];
  const logger: PushTimerLogger = {
    warn: (obj, msg) => warnings.push({ obj, msg }),
  };
  const observed: Array<{ url: string; init?: RequestInit }> = [];
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    observed.push({ url: String(input), init });

    return new Response(null, { status: 201 });
  }) as typeof fetch;

  try {
    const service = new PushTimerService(store, undefined, logger);

    try {
      service.schedule(
        new PushEndpoint(VALID_FCM_ENDPOINT),
        ScheduledFireTime.forSchedule(Date.now() + 10),
      );
      await new Promise((resolve) => setTimeout(resolve, 80));

      assert.equal(observed.length, 1);
      assert.equal(observed[0].url, VALID_FCM_ENDPOINT);
      assert.equal(observed[0].init?.redirect, 'error');
      assert.ok(observed[0].init?.signal instanceof AbortSignal);
      assert.equal(warnings.length, 0);
    } finally {
      service.close();
    }
  } finally {
    globalThis.fetch = originalFetch;
    store.close();
  }
});
