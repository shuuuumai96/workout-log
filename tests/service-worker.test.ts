import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createApp } from '../backend/app.js';

type RequestDetails = {
  url: string;
  mode?: string;
  method: string;
};

type WorkerEvent = {
  request?: RequestDetails;
  preloadResponse?: Promise<Response | undefined>;
  notification?: { close: () => void; data?: { url?: string } };
  respondWith?: (response: Promise<Response>) => void;
  waitUntil: (completion: Promise<unknown>) => void;
};

test('PWAはAPIの別名をキャッシュせず、更新時にアプリの旧キャッシュだけを削除する', async () => {
  const app = await createApp(':memory:');
  const origin = 'https://workout.example';
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const cacheNames = new Set(['workout-static-v3', 'another-app']);
  const cached = new Map<string, Response>();
  const shownNotifications: Array<{ title: string; options: unknown }> = [];
  const clientMessages: unknown[] = [];
  let focusedCount = 0;
  let openedUrl: string | undefined;
  let windowClients: Array<{
    focus: () => Promise<void>;
    postMessage: (msg: unknown) => void;
  }> = [
    {
      focus: async () => {
        focusedCount += 1;
      },
      postMessage: (msg) => {
        clientMessages.push(msg);
      },
    },
  ];
  let online = true;
  const cacheKey = (request: string | RequestDetails) =>
    typeof request === 'string' ? request : request.url;

  runInNewContext(
    readFileSync(new URL('../frontend/public/sw.js', import.meta.url), 'utf8'),
    {
      URL,
      Response,
      TypeError,
      console: { warn: () => undefined, error: () => undefined },
      self: {
        location: { origin },
        registration: {
          showNotification: async (title: string, options: unknown) => {
            shownNotifications.push({ title, options });
          },
        },
        clients: {
          claim: async () => undefined,
          matchAll: async () => windowClients,
          openWindow: async (url: string) => {
            openedUrl = url;
          },
        },
        addEventListener: (
          type: string,
          listener: (event: WorkerEvent) => void,
        ) => listeners.set(type, listener),
      },
      caches: {
        keys: async () => [...cacheNames],
        delete: async (name: string) => cacheNames.delete(name),
        open: async (name: string) => {
          cacheNames.add(name);

          return {
            match: async (request: string | RequestDetails) =>
              cached.get(cacheKey(request))?.clone(),
            put: async (request: string | RequestDetails, response: Response) =>
              cached.set(cacheKey(request), response),
          };
        },
      },
      fetch: async ({ url }: RequestDetails) => {
        if (!online) {
          throw new Error('offline');
        }

        const { pathname } = new URL(url);

        if (pathname === '/record') {
          return new Response('<!doctype html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        }

        if (pathname === '/assets/private.js') {
          return new Response('private', {
            headers: {
              'content-type': 'application/javascript',
              'cache-control': 'no-store',
            },
          });
        }

        if (pathname === '/assets/index-abc123.js') {
          return new Response('console.log(1)', {
            headers: {
              'content-type': 'application/javascript',
              'cache-control': 'public, max-age=31536000, immutable',
            },
          });
        }

        const reply = await app.inject(pathname);

        return new Response(reply.body, {
          status: reply.statusCode,
          headers: { 'content-type': String(reply.headers['content-type']) },
        });
      },
    },
  );

  async function dispatchFetch(path: string, mode?: string) {
    let response: Promise<Response> | undefined;
    let completion: Promise<unknown> | undefined;

    listeners.get('fetch')?.({
      request: { url: origin + path, method: 'GET', mode },
      respondWith: (value) => {
        response = value;
      },
      waitUntil: (value) => {
        completion = value;
      },
    });
    await completion;

    return response;
  }

  try {
    let activated: Promise<unknown> | undefined;

    listeners.get('activate')?.({
      waitUntil: (value) => {
        activated = value;
      },
    });
    await activated;
    assert.deepEqual([...cacheNames], ['another-app']);

    for (const path of [
      '/api/v1/bootstrap',
      '/%61pi/v1/bootstrap',
      '/a%70i/v1/export/backup.json',
    ]) {
      const reply = await app.inject(path);

      assert.equal(reply.statusCode, 200);
      assert.equal(await dispatchFetch(path, 'navigate'), undefined);
    }

    assert.equal(cached.size, 0);
    assert.equal(await dispatchFetch('/unlisted', 'navigate'), undefined);
    assert.equal((await dispatchFetch('/assets/private.js'))?.status, 200);
    assert.equal(cached.size, 0);
    assert.equal((await dispatchFetch('/assets/index-abc123.js'))?.status, 200);
    assert.equal(cached.has(`${origin}/assets/index-abc123.js`), true);
    online = false;
    assert.equal((await dispatchFetch('/assets/index-abc123.js'))?.status, 200);
    online = true;
    assert.equal(
      (await dispatchFetch('/record?date=2026-01-01', 'navigate'))?.status,
      200,
    );
    assert.equal(cached.has('/'), true);

    online = false;
    assert.equal((await dispatchFetch('/settings', 'navigate'))?.status, 200);
    assert.equal((await dispatchFetch('/templates', 'navigate'))?.status, 200);
    assert.equal(
      await dispatchFetch('/%61pi/v1/bootstrap', 'navigate'),
      undefined,
    );

    const missingAsset = await app.inject('/assets/missing-old-chunk.js');

    assert.equal(missingAsset.statusCode, 404);

    let pushed: Promise<unknown> | undefined;

    listeners.get('push')?.({
      waitUntil: (value) => {
        pushed = value;
      },
    });
    await pushed;
    assert.equal(shownNotifications.length, 1);
    assert.equal(shownNotifications[0].title, '休憩終了');
    assert.deepEqual(JSON.parse(JSON.stringify(clientMessages)), [
      { type: 'workout-rest-timer-pushed' },
    ]);

    let closed = false;
    let clicked: Promise<unknown> | undefined;

    listeners.get('notificationclick')?.({
      notification: {
        close: () => {
          closed = true;
        },
        data: { url: '/record' },
      },
      waitUntil: (value) => {
        clicked = value;
      },
    });
    await clicked;
    assert.equal(closed, true);
    assert.equal(focusedCount, 1);

    windowClients = [];
    listeners.get('notificationclick')?.({
      notification: { close: () => undefined, data: { url: '/record' } },
      waitUntil: (value) => {
        clicked = value;
      },
    });
    await clicked;
    assert.equal(openedUrl, '/record');
  } finally {
    await app.close();
  }
});

test('Service Worker は fetch の TypeError は無音にし、cache.put の TypeError はエラーログへ出力する', async () => {
  const origin = 'https://workout.example';
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const errors: string[] = [];
  let fetchMode: 'network-type-error' | 'ok' = 'network-type-error';
  let throwOnCachePut = false;

  runInNewContext(
    readFileSync(new URL('../frontend/public/sw.js', import.meta.url), 'utf8'),
    {
      URL,
      Response,
      TypeError,
      console: {
        warn: () => undefined,
        error: (message: string) => errors.push(message),
      },
      self: {
        location: { origin },
        registration: { showNotification: async () => undefined },
        clients: {
          claim: async () => undefined,
          matchAll: async () => [],
          openWindow: async () => undefined,
        },
        addEventListener: (
          type: string,
          listener: (event: WorkerEvent) => void,
        ) => listeners.set(type, listener),
      },
      caches: {
        keys: async () => [],
        delete: async () => true,
        open: async () => ({
          match: async () => undefined,
          put: async () => {
            if (throwOnCachePut) {
              throw new TypeError('internal cache bug');
            }
          },
        }),
      },
      fetch: async () => {
        if (fetchMode === 'network-type-error') {
          throw new TypeError('Failed to fetch');
        }

        return new Response('console.log(1)', {
          headers: { 'content-type': 'application/javascript' },
        });
      },
    },
  );

  async function dispatch(path: string) {
    let completion: Promise<unknown> | undefined;

    listeners.get('fetch')?.({
      request: { url: origin + path, method: 'GET' },
      respondWith: () => undefined,
      waitUntil: (value) => {
        completion = value;
      },
    });
    await completion;
  }

  // 1. fetch の TypeError（ネットワーク障害）は想定内として無音
  fetchMode = 'network-type-error';
  throwOnCachePut = false;
  await dispatch('/assets/index-neterr.js');
  assert.equal(errors.length, 0);

  // 2. cache.put 内の TypeError（SW 内部バグ）は握りつぶさず console.error へ記録する
  fetchMode = 'ok';
  throwOnCachePut = true;
  await dispatch('/assets/index-cachebug.js');
  assert.equal(errors.length, 1);
});

test('Service Worker は activate 時に Navigation Preload を有効化し、ナビゲーション応答へ優先利用する', async () => {
  const origin = 'https://workout.example';
  const listeners = new Map<string, (event: WorkerEvent) => void>();
  const cached = new Map<string, Response>();
  let preloadEnabled = false;
  let fetchCalls = 0;

  runInNewContext(
    readFileSync(new URL('../frontend/public/sw.js', import.meta.url), 'utf8'),
    {
      URL,
      Response,
      TypeError,
      console: { warn: () => undefined, error: () => undefined },
      self: {
        location: { origin },
        registration: {
          navigationPreload: {
            enable: async () => {
              preloadEnabled = true;
            },
          },
          showNotification: async () => undefined,
        },
        clients: {
          claim: async () => undefined,
          matchAll: async () => [],
          openWindow: async () => undefined,
        },
        addEventListener: (
          type: string,
          listener: (event: WorkerEvent) => void,
        ) => listeners.set(type, listener),
      },
      caches: {
        keys: async () => [],
        delete: async () => true,
        open: async () => ({
          match: async (key: string | RequestDetails) =>
            cached.get(typeof key === 'string' ? key : key.url)?.clone(),
          put: async (key: string | RequestDetails, response: Response) => {
            cached.set(typeof key === 'string' ? key : key.url, response);
          },
        }),
      },
      fetch: async () => {
        fetchCalls += 1;

        return new Response('<!doctype html>fallback', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
  );

  let activated: Promise<unknown> | undefined;

  listeners.get('activate')?.({
    waitUntil: (value) => {
      activated = value;
    },
  });
  await activated;
  assert.equal(preloadEnabled, true);

  let response: Promise<Response> | undefined;
  let completion: Promise<unknown> | undefined;

  listeners.get('fetch')?.({
    request: { url: `${origin}/record`, method: 'GET', mode: 'navigate' },
    preloadResponse: Promise.resolve(
      new Response('<!doctype html>preloaded', {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    ),
    respondWith: (value) => {
      response = value;
    },
    waitUntil: (value) => {
      completion = value;
    },
  });
  await completion;

  assert.equal(fetchCalls, 0);
  assert.equal(await (await response)?.text(), '<!doctype html>preloaded');
  assert.equal(cached.has('/'), true);
});
