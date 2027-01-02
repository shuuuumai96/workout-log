import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../backend/app.js';
import { resolveHealthcheckHosts } from '../backend/healthcheck.js';
import { matchesEtag, selectEncoding } from '../backend/routes/index.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { emptyState } from '../shared/state.js';

const BOOTSTRAP_URL = '/api/v1/bootstrap';
const SERVE_HOST = 'workout.example.ts.net:8443';
const SERVE_ORIGIN = `https://${SERVE_HOST}`;

test('指定した接続先とローカル接続を受け付け、任意の Host と Funnel を拒否する', async () => {
  const app = await createApp(':memory:', SERVE_ORIGIN);

  try {
    for (const host of [
      'localhost:5173',
      '127.0.0.1:3000',
      '[::1]:3000',
      SERVE_HOST,
    ]) {
      const result = await app.inject({
        url: BOOTSTRAP_URL,
        headers: { host },
      });

      assert.equal(result.statusCode, HTTP_STATUS.OK, host);
    }

    for (const headers of [
      { host: 'outside.example:3000', 'x-forwarded-host': SERVE_HOST },
      { host: 'workout.example.ts.net:443' },
      { host: SERVE_HOST, 'tailscale-funnel-request': '?1' },
      { host: SERVE_HOST, 'tailscale-funnel-request': '?1, ?1' },
      { host: SERVE_HOST, 'tailscale-funnel-request': '1' },
      { host: SERVE_HOST, 'tailscale-funnel-request': '' },
    ]) {
      const result = await app.inject({ url: BOOTSTRAP_URL, headers });

      assert.equal(result.statusCode, HTTP_STATUS.FORBIDDEN);
      assert.equal(result.json().error.code, 'FORBIDDEN');
    }
  } finally {
    await app.close();
  }
});

test('別オリジンの書き込みを拒否し、同一オリジンと HTTP クライアントの保存を受け付ける', async () => {
  const app = await createApp(':memory:', SERVE_ORIGIN);

  try {
    let revision = 0;
    const write = (headers: Record<string, string | undefined>) =>
      app.inject({
        method: 'POST',
        url: '/%61pi/v1/mutations',
        headers,
        payload: {
          mutation_id: crypto.randomUUID(),
          before: emptyState(),
          after: emptyState(),
        },
      });

    for (const headers of [
      { host: SERVE_HOST, origin: 'https://outside.example' },
      {
        host: SERVE_HOST,
        origin: `http://${SERVE_HOST}`,
        'x-forwarded-proto': 'http',
      },
      { host: SERVE_HOST, origin: 'null' },
      { host: SERVE_HOST, 'sec-fetch-site': 'cross-site' },
      { host: SERVE_HOST, 'sec-fetch-site': 'same-site' },
    ]) {
      const rejected = await write(headers);

      assert.equal(rejected.statusCode, HTTP_STATUS.FORBIDDEN);
      assert.equal(rejected.headers['cache-control'], 'no-store');
    }

    assert.equal((await app.inject(BOOTSTRAP_URL)).json().revision, revision);
    for (const headers of [
      {
        host: SERVE_HOST,
        origin: SERVE_ORIGIN,
        'sec-fetch-site': 'same-origin',
      },
      { host: 'localhost:5173', origin: 'http://localhost:5173' },
      { host: '127.0.0.1:3000' },
    ]) {
      const accepted = await write(headers);

      assert.equal(accepted.statusCode, HTTP_STATUS.OK);
      assert.equal(accepted.json().revision, ++revision);
    }
  } finally {
    await app.close();
  }
});

test('初期マスターと各エクスポートはエンコードされた API パスでもキャッシュを禁止する', async () => {
  const app = await createApp(':memory:', '');

  try {
    for (const url of [
      BOOTSTRAP_URL,
      '/%61pi/v1/bootstrap',
      '/api/v1/export/backup.json',
      '/api/v1/export/analysis.json',
    ]) {
      const result = await app.inject(url);

      assert.equal(result.statusCode, HTTP_STATUS.OK, url);
      assert.equal(result.headers['cache-control'], 'no-store', url);
      assert.equal(result.headers['x-content-type-options'], 'nosniff', url);
      assert.equal(result.headers['x-frame-options'], 'DENY', url);
      assert.match(
        String(result.headers['content-security-policy']),
        /default-src 'self'/,
      );
      assert.match(
        String(result.headers['content-security-policy']),
        /script-src 'self'/,
      );
      assert.match(
        String(result.headers['content-security-policy']),
        /frame-ancestors 'none'/,
      );
      assert.match(
        String(result.headers['content-security-policy']),
        /base-uri 'none'/,
      );
      assert.match(
        String(result.headers['content-security-policy']),
        /object-src 'none'/,
      );
    }

    const encodedMissingApi = await app.inject('/%61pi/v1/nonexistent');

    assert.equal(encodedMissingApi.statusCode, HTTP_STATUS.NOT_FOUND);
    assert.equal(encodedMissingApi.headers['cache-control'], 'no-store');
    assert.equal(encodedMissingApi.json().error.code, 'NOT_FOUND');
  } finally {
    await app.close();
  }
});

test('dist が未生成の環境でも API の 404 は共通エラー形式とキャッシュ禁止ヘッダーを返す', async () => {
  const missingDistDir = join(
    tmpdir(),
    `workout-log-missing-dist-${crypto.randomUUID()}`,
  );
  const app = await createApp(':memory:', '', undefined, {
    distDir: missingDistDir,
  });

  try {
    for (const url of ['/api/v1/nonexistent', '/%61pi/v1/nonexistent']) {
      const missingApi = await app.inject(url);

      assert.equal(missingApi.statusCode, HTTP_STATUS.NOT_FOUND, url);
      assert.equal(missingApi.headers['cache-control'], 'no-store', url);
      assert.equal(missingApi.json().error.code, 'NOT_FOUND', url);
    }

    const missingPage = await app.inject('/nonexistent-route');

    assert.equal(missingPage.statusCode, HTTP_STATUS.NOT_FOUND);
  } finally {
    await app.close();
  }
});

test('パスやワイルドカードを含む許可オリジンの設定で起動を拒否する', async () => {
  for (const value of [
    '*.ts.net',
    'https://workout.example/path',
    'https://user@workout.example',
    'https://workout.example:65536',
  ]) {
    await assert.rejects(
      createApp(':memory:', value),
      /WORKOUT_ALLOWED_ORIGINS/,
    );
  }
});

test('必須モードでは WORKOUT_ALLOWED_ORIGINS が空の起動を拒否し、設定済みなら許可する', async () => {
  for (const emptyValue of ['', '   ', ' , ']) {
    await assert.rejects(
      createApp(':memory:', emptyValue, undefined, {
        requireAllowedOrigins: true,
      }),
      /WORKOUT_ALLOWED_ORIGINS/,
    );
  }

  const prevRequire = process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS;

  process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS = 'true';

  try {
    await assert.rejects(createApp(':memory:', ''), /WORKOUT_ALLOWED_ORIGINS/);

    const app = await createApp(':memory:', SERVE_ORIGIN);

    try {
      const ok = await app.inject({
        url: '/api/v1/health',
        headers: { host: SERVE_HOST },
      });

      assert.equal(ok.statusCode, HTTP_STATUS.OK);
    } finally {
      await app.close();
    }
  } finally {
    if (prevRequire === undefined) {
      delete process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS;
    } else {
      process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS = prevRequire;
    }
  }
});

test('ヘルスチェック対象 Host は許可オリジン設定時その Host 群を使い、未設定時はローカルへフォールバックする', () => {
  assert.deepEqual(resolveHealthcheckHosts('', 3000, false), [
    '127.0.0.1:3000',
  ]);
  assert.deepEqual(
    resolveHealthcheckHosts(
      'https://workout.example.com, https://workout.example.ts.net:8443',
      3000,
      true,
    ),
    ['workout.example.com', 'workout.example.ts.net:8443'],
  );
  assert.throws(
    () => resolveHealthcheckHosts('', 3000, true),
    /WORKOUT_ALLOWED_ORIGINS/,
  );
});

test('HTTPコンテンツネゴシエーションはq=0拒否とIf-None-MatchワイルドカードをRFC通りに判定する', () => {
  assert.equal(selectEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(selectEncoding('br;q=0, gzip;q=0'), undefined);
  assert.equal(selectEncoding('br, gzip;q=0.5'), 'br');
  assert.equal(matchesEtag('*', '"123"'), true);
  assert.equal(matchesEtag('W/"123"', '"123"'), true);
  assert.equal(matchesEtag('"999"', '"123"'), false);
});
