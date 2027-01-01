const CACHE_PREFIX = 'workout-static-';
const CACHE_VERSION = /*__SW_CACHE_VERSION__*/ 'v9';
const CACHE = `${CACHE_PREFIX}${CACHE_VERSION}`;
const SHELL_CACHE_KEY = '/';
const RECORD_URL = '/record';
const REST_TIMER_TAG = 'workout-rest-timer';
const REST_TIMER_PUSHED_MESSAGE = { type: 'workout-rest-timer-pushed' };
const REST_TIMER_NOTIFICATION = {
  title: '休憩終了',
  options: {
    body: '次のセットを始めましょう！',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: REST_TIMER_TAG,
    renotify: true,
    requireInteraction: true,
    vibrate: [250, 120, 250, 120, 400],
    data: { url: RECORD_URL },
  },
};
const PRECACHE_URLS = /*__SW_PRECACHE_URLS__*/ [
  SHELL_CACHE_KEY,
  '/icon-192.png',
];
const GET_METHOD = 'GET';
const NAVIGATE_MODE = 'navigate';
const HTTP_STATUS_OK = 200;
const CONTENT_TYPE_HEADER = 'content-type';
const CACHE_CONTROL_HEADER = 'cache-control';
const CONTENT_TYPE_SEPARATOR = ';';
const HTML_CONTENT_TYPE = 'text/html';
const NO_STORE_PATTERN = /\bno-store\b/i;

const SHELL_PATHS = new Set([
  '/',
  '/record',
  '/record/exercises',
  '/history',
  '/analysis',
  '/settings',
  '/exercises',
  '/templates',
]);
const PUBLIC_ASSETS = new Map([
  ['/manifest.webmanifest', 'application/manifest+json'],
  ['/icon.svg', 'image/svg+xml'],
  ['/icon-192.png', 'image/png'],
  ['/icon-512.png', 'image/png'],
  ['/apple-touch-icon.png', 'image/png'],
]);
const BUILD_ASSET = /^\/assets\/[A-Za-z0-9_-]+\.(js|css|wasm)$/;
const BUILD_TYPES = {
  js: 'application/javascript',
  css: 'text/css',
  wasm: 'application/wasm',
};

function isCacheable(result, expectedType) {
  const contentType = result.headers
    .get(CONTENT_TYPE_HEADER)
    ?.split(CONTENT_TYPE_SEPARATOR)[0];

  return (
    result.status === HTTP_STATUS_OK &&
    !result.redirected &&
    contentType === expectedType &&
    !NO_STORE_PATTERN.test(result.headers.get(CACHE_CONTROL_HEADER) ?? '')
  );
}

class NetworkFetchError extends Error {
  constructor(cause) {
    super('Network fetch failed', { cause });
    this.name = 'NetworkFetchError';
  }
}

async function fetchAndCache(
  cache,
  request,
  cacheKey,
  expectedType,
  preloadResponse,
) {
  let result;

  try {
    const preloaded = preloadResponse ? await preloadResponse : undefined;

    result = preloaded ?? (await fetch(request));
  } catch (error) {
    if (error instanceof TypeError) {
      throw new NetworkFetchError(error);
    }

    throw error;
  }

  if (isCacheable(result, expectedType)) {
    await cache.put(cacheKey, result.clone());
  }

  return result;
}

function isExpectedNetworkFailure(error) {
  return error instanceof NetworkFetchError;
}

function logSwUnexpectedError(context, error) {
  if (typeof console === 'undefined') {
    return;
  }

  const name = error instanceof Error ? error.name || 'Error' : typeof error;

  console.error(`[workout-log/sw] ${context} (${name})`);
}

async function fetchNetworkWithFallback(
  cache,
  request,
  cacheKey,
  expectedType,
) {
  try {
    return await fetchAndCache(cache, request, cacheKey, expectedType);
  } catch (error) {
    if (!isExpectedNetworkFailure(error)) {
      logSwUnexpectedError(
        'ネットワーク取得またはキャッシュ保存に失敗しました',
        error,
      );
    }

    return Response.error();
  }
}

/** 配信種別ごとのキャッシュ戦略。ハッシュ付きアセットはCache-First、シェル等はSWR。 */
const FETCH_STRATEGIES = {
  cacheFirst: (event, { request, cacheKey, expectedType }) => {
    const response = caches
      .open(CACHE)
      .then(async (cache) => {
        const cached = await cache.match(cacheKey);

        if (cached) {
          return cached;
        }

        return fetchNetworkWithFallback(cache, request, cacheKey, expectedType);
      })
      .catch((error) => {
        logSwUnexpectedError('Cache-First処理に失敗しました', error);

        return Response.error();
      });

    event.waitUntil(response);
    event.respondWith(response);
  },
  staleWhileRevalidate: (event, { request, cacheKey, expectedType }) => {
    const cachePromise = caches.open(CACHE);
    const network = cachePromise.then((cache) =>
      fetchAndCache(
        cache,
        request,
        cacheKey,
        expectedType,
        request.mode === NAVIGATE_MODE ? event.preloadResponse : undefined,
      ),
    );
    const response = cachePromise
      .then(async (cache) => {
        const cached = await cache.match(cacheKey);

        if (cached) {
          return cached;
        }

        try {
          return await network;
        } catch (error) {
          if (!isExpectedNetworkFailure(error)) {
            logSwUnexpectedError('ネットワーク応答の取得に失敗しました', error);
          }

          return Response.error();
        }
      })
      .catch((error) => {
        logSwUnexpectedError('Stale-While-Revalidate処理に失敗しました', error);

        return Response.error();
      });

    event.waitUntil(
      network.catch((error) => {
        if (!isExpectedNetworkFailure(error)) {
          logSwUnexpectedError(
            'キャッシュのバックグラウンド更新に失敗しました',
            error,
          );
        }
      }),
    );
    event.respondWith(response);
  },
};

function resolveFetchRoute(request) {
  const { origin, pathname, search } = new URL(request.url);

  if (request.method !== GET_METHOD || origin !== self.location.origin) {
    return null;
  }

  if (request.mode === NAVIGATE_MODE && SHELL_PATHS.has(pathname)) {
    return {
      strategy: 'staleWhileRevalidate',
      request,
      cacheKey: SHELL_CACHE_KEY,
      expectedType: HTML_CONTENT_TYPE,
    };
  }

  if (search) {
    return null;
  }

  const publicType = PUBLIC_ASSETS.get(pathname);

  if (publicType) {
    return {
      strategy: 'staleWhileRevalidate',
      request,
      cacheKey: request,
      expectedType: publicType,
    };
  }

  const buildType = BUILD_TYPES[BUILD_ASSET.exec(pathname)?.[1]];

  if (buildType) {
    return {
      strategy: 'cacheFirst',
      request,
      cacheKey: request,
      expectedType: buildType,
    };
  }

  return null;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
              .map((key) => caches.delete(key)),
          ),
        ),
      self.registration.navigationPreload?.enable?.(),
    ]).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const route = resolveFetchRoute(event.request);

  if (!route) {
    return;
  }

  FETCH_STRATEGIES[route.strategy](event, route);
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(
        REST_TIMER_NOTIFICATION.title,
        REST_TIMER_NOTIFICATION.options,
      ),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          for (const client of clients) {
            client.postMessage?.(REST_TIMER_PUSHED_MESSAGE);
          }
        }),
    ]),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification?.close?.();
  const targetPath = event.notification?.data?.url || RECORD_URL;

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clients) => {
        for (const client of clients) {
          if ('focus' in client) {
            return client.focus();
          }
        }

        return self.clients.openWindow?.(targetPath);
      }),
  );
});
