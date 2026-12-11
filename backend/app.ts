import { API_PATHS, apiPath } from '../shared/apiPaths.js';
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import staticFiles from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from './db/store.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { APPLICATION_VERSION } from './version.js';
import { registerErrorHandler } from './errorHandler.js';
import { registerRequestSecurity } from './requestSecurity.js';
import { registerViewRoutes } from './routes/views.js';
import { registerResourceRoutes } from './routes/resources.js';
import { registerAnalyticsRoutes } from './routes/analytics.js';
import { registerPushRoutes } from './routes/push.js';
import { registerTransferRoutes } from './routes/transfer.js';
import {
  deduplicateOpenApiObject,
  registerOpenApiSchemas,
} from './openapiComponents.js';
import { PushTimerService, type PushDispatcher } from './services/pushTimer.js';

const NOT_FOUND = HTTP_STATUS.NOT_FOUND;
const REQUEST_TIMEOUT_MS = 120_000;
const CONNECTION_TIMEOUT_MS = 30_000;
const HEADERS_TIMEOUT_MS = 15_000;
const IMMUTABLE_MAX_AGE_SECONDS = 31_536_000;
const STATIC_MAX_AGE_SECONDS = 86_400;
const CACHE_CONTROL_HEADER = 'Cache-Control';
const API_PATH_PREFIX = '/api/';
const ASSETS_PATH_SEGMENT = '/assets/';
const INDEX_HTML_FILE = 'index.html';
const NOT_FOUND_ERROR_CODE = 'NOT_FOUND';
const NOT_FOUND_ERROR_MESSAGE = 'APIがありません';
const REVALIDATE_FILES = new Set([INDEX_HTML_FILE, 'sw.js']);

const STATIC_CACHE_CONTROL = {
  immutable: `public, max-age=${IMMUTABLE_MAX_AGE_SECONDS}, immutable`,
  revalidate: 'no-cache',
  standard: `public, max-age=${STATIC_MAX_AGE_SECONDS}`,
} as const;

type StaticCachePolicy = keyof typeof STATIC_CACHE_CONTROL;

function resolveStaticCachePolicy(filePath: string): StaticCachePolicy {
  const normalized = filePath.replaceAll('\\', '/');
  const basename = normalized.slice(normalized.lastIndexOf('/') + 1);

  if (normalized.includes(ASSETS_PATH_SEGMENT)) {
    return 'immutable';
  }

  return REVALIDATE_FILES.has(basename) ? 'revalidate' : 'standard';
}

const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.authorization',
  '*.Authorization',
  '*.endpoint',
  '*.privateKey',
  '*.jwk',
  '*.d',
];

export async function createApp(
  path = process.env.DATABASE_PATH || 'data/workout.db',
  allowedOrigins = process.env.WORKOUT_ALLOWED_ORIGINS || '',
  pushDispatcher?: PushDispatcher,
) {
  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
    logger:
      process.env.NODE_ENV !== 'test'
        ? { redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' } }
        : false,
    bodyLimit: 10 * 1024 * 1024,
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
  });

  app.server.headersTimeout = HEADERS_TIMEOUT_MS;
  registerErrorHandler(app);
  registerRequestSecurity(app, allowedOrigins);
  const store = new Store(path);
  const pushTimers = new PushTimerService(store, pushDispatcher, app.log);

  app.addHook('onClose', async () => {
    pushTimers.close();
    store.close();
  });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Workout Log API', version: APPLICATION_VERSION },
    },
    refResolver: {
      buildLocalReference(json) {
        return String(json.$id);
      },
    },
    transformObject(documentObject) {
      if ('openapiObject' in documentObject) {
        return deduplicateOpenApiObject(documentObject.openapiObject);
      }

      return documentObject.swaggerObject;
    },
  });
  registerOpenApiSchemas(app);
  registerViewRoutes(app, store);
  registerResourceRoutes(app, store);
  registerAnalyticsRoutes(app, store);
  registerTransferRoutes(app, store);
  registerPushRoutes(app, pushTimers);
  app.get(apiPath(API_PATHS.openapi), async () => app.swagger());
  if (existsSync(resolve('dist/index.html'))) {
    await app.register(staticFiles, {
      root: resolve('dist'),
      preCompressed: true,
      setHeaders: (reply, filePath) => {
        reply.header(
          CACHE_CONTROL_HEADER,
          STATIC_CACHE_CONTROL[resolveStaticCachePolicy(filePath)],
        );
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith(API_PATH_PREFIX)) {
        return reply.code(NOT_FOUND).send({
          error: {
            code: NOT_FOUND_ERROR_CODE,
            message: NOT_FOUND_ERROR_MESSAGE,
            details: [],
          },
        });
      }

      if (req.url.startsWith(ASSETS_PATH_SEGMENT)) {
        return reply.code(NOT_FOUND).send();
      }

      return reply.sendFile(INDEX_HTML_FILE);
    });
  }

  await app.ready();

  return app;
}
