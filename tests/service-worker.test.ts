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
