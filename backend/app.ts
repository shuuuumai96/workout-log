import { API_PATHS, apiPath } from '../shared/apiPaths.js';
import Fastify, {
  type FastifySchema,
  type FastifySchemaCompiler,
} from 'fastify';
import type { FastifySerializerCompiler } from 'fastify/types/schema.js';
import swagger from '@fastify/swagger';
import staticFiles from '@fastify/static';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { APPLICATION_VERSION } from './version.js';
import { registerErrorHandler } from './errorHandler.js';
import {
  isTruthyEnvFlag,
  normalizedRequestPath,
  registerRequestSecurity,
} from './requestSecurity.js';
import { matchesEtag, registerRoutes, selectEncoding } from './routes/index.js';
import {
  buildOpenApiComponentSchemas,
  deduplicateOpenApiObject,
} from './openapiComponents.js';
import {
  createBackendServices,
  type PushDispatcher,
} from './services/index.js';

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
const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const ETAG_HEADER = 'ETag';
const LINK_HEADER = 'Link';
const VARY_HEADER = 'Vary';
const CONTENT_ENCODING_HEADER = 'Content-Encoding';

type PreloadedHtmlShell = {
  etag: string;
  identity: Buffer;
  brotli: Buffer;
  gzipped: Buffer;
  preloadLinkHeader: string;
};

/**
 * ビルド済み `dist/index.html` を起動時にメモリへ事前圧縮常駐させ、
 * 全 SPA ルートの HTML 応答からディスク I/O を排除する。
 * 同時に初期クリティカル JS/CSS の HTTP `Link` ヘッダーを生成して先読みを前倒しする。
 */
function loadPreloadedHtmlShell(htmlPath: string): PreloadedHtmlShell {
  const identity = readFileSync(htmlPath);
  const html = identity.toString('utf8');
  const etag = `"${createHash('sha256').update(identity).digest('hex').slice(0, 16)}"`;
  const brotli = brotliCompressSync(identity, {
    params: {
      [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      [constants.BROTLI_PARAM_QUALITY]: 11,
    },
  });
  const gzipped = gzipSync(identity, { level: constants.Z_BEST_COMPRESSION });
  const linkParts: string[] = [];

  for (const match of html.matchAll(
    /<script type="module"[^>]+src="(\/assets\/[^"]+\.js)"/g,
  )) {
    linkParts.push(`<${match[1]}>; rel=modulepreload; crossorigin`);
  }

  for (const match of html.matchAll(
    /<link rel="stylesheet"[^>]+href="(\/assets\/[^"]+\.css)"/g,
  )) {
    linkParts.push(`<${match[1]}>; rel=preload; as=style; crossorigin`);
  }

  return {
    etag,
    identity,
    brotli,
    gzipped,
    preloadLinkHeader: linkParts.join(', '),
  };
}

function sendPreloadedHtmlShell(
  shell: PreloadedHtmlShell,
  acceptEncoding: string | undefined,
  ifNoneMatch: string | undefined,
  reply: import('fastify').FastifyReply,
) {
  reply.header(CACHE_CONTROL_HEADER, STATIC_CACHE_CONTROL.revalidate);
  reply.header(ETAG_HEADER, shell.etag);
  reply.header(VARY_HEADER, 'Accept-Encoding');
  if (shell.preloadLinkHeader) {
    reply.header(LINK_HEADER, shell.preloadLinkHeader);
  }

  if (matchesEtag(ifNoneMatch, shell.etag)) {
    return reply.code(HTTP_STATUS.NOT_MODIFIED).send();
  }

  reply.type(HTML_CONTENT_TYPE);
  const encoding = selectEncoding(acceptEncoding);

  if (encoding === 'br') {
    reply.header(CONTENT_ENCODING_HEADER, 'br');

    return reply.send(shell.brotli);
  }

  if (encoding === 'gzip') {
    reply.header(CONTENT_ENCODING_HEADER, 'gzip');

    return reply.send(shell.gzipped);
  }

  return reply.send(shell.identity);
}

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

const AJV_CUSTOM_OPTIONS = {
  coerceTypes: false,
  removeAdditional: false,
} as const;

type CachedSchemaCompilers = {
  validatorCompiler: FastifySchemaCompiler<FastifySchema>;
  serializerCompiler: FastifySerializerCompiler<FastifySchema>;
};

const schemaKeyCache = new WeakMap<object, string>();
let cachedCompilersPromise: Promise<CachedSchemaCompilers> | undefined;

function schemaCacheKey(schema: unknown): string {
  if (schema && typeof schema === 'object') {
    const cached = schemaKeyCache.get(schema);

    if (cached !== undefined) {
      return cached;
    }

    const serialized = JSON.stringify(schema);

    schemaKeyCache.set(schema, serialized);

    return serialized;
  }

  return JSON.stringify(schema);
}

/**
 * Fastify標準のバリデータ・シリアライザコンパイラをプロセス内で再利用し、
 * 同一スキーマの重複コンパイルとテストごとの再生成コストを削減する。
 */
async function buildCachedSchemaCompilers(): Promise<CachedSchemaCompilers> {
  const probe = Fastify({
    ajv: { customOptions: AJV_CUSTOM_OPTIONS },
    logger: false,
  });

  probe.get(
    '/__schema_probe',
    {
      schema: {
        querystring: { type: 'object', properties: { p: { type: 'string' } } },
        response: {
          200: { type: 'object', properties: { ok: { type: 'boolean' } } },
        },
      },
    },
    async () => ({ ok: true }),
  );
  await probe.ready();
  const baseValidator = probe.validatorCompiler;
  const baseSerializer = probe.serializerCompiler;

  await probe.close();

  if (!baseValidator || !baseSerializer) {
    throw new Error('Fastify schema compilers could not be initialized');
  }

  const validatorCache = new Map<string, ReturnType<typeof baseValidator>>();
  const serializerCache = new Map<string, ReturnType<typeof baseSerializer>>();

  return {
    validatorCompiler(routeSchema) {
      const key = `${routeSchema.httpPart ?? ''}:${schemaCacheKey(routeSchema.schema)}`;
      const cached = validatorCache.get(key);

      if (cached) {
        return cached;
      }

      const compiled = baseValidator(routeSchema);

      validatorCache.set(key, compiled);

      return compiled;
    },
    serializerCompiler(routeSchema) {
      const key = schemaCacheKey(routeSchema.schema);
      const cached = serializerCache.get(key);

      if (cached) {
        return cached;
      }

      const compiled = baseSerializer(routeSchema);

      serializerCache.set(key, compiled);

      return compiled;
    },
  };
}

function getCachedSchemaCompilers(): Promise<CachedSchemaCompilers> {
  cachedCompilersPromise ??= buildCachedSchemaCompilers();

  return cachedCompilersPromise;
}

export type CreateAppOptions = {
  /** true の場合、WORKOUT_ALLOWED_ORIGINS が空の状態で起動することを拒否する。 */
  requireAllowedOrigins?: boolean;
  /** 静的フロントエンド成果物ディレクトリ（既定: `dist`）。テストで未ビルド状態を再現する際に上書きできる。 */
  distDir?: string;
};

export async function createApp(
  path = process.env.DATABASE_PATH || 'data/workout.db',
  allowedOrigins = process.env.WORKOUT_ALLOWED_ORIGINS || '',
  pushDispatcher?: PushDispatcher,
  options?: CreateAppOptions,
) {
  const app = Fastify({
    ajv: { customOptions: AJV_CUSTOM_OPTIONS },
    logger:
      process.env.NODE_ENV !== 'test'
        ? { redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' } }
        : false,
    bodyLimit: 10 * 1024 * 1024,
    requestTimeout: REQUEST_TIMEOUT_MS,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
  });

  const compilers = await getCachedSchemaCompilers();

  app.setValidatorCompiler(compilers.validatorCompiler);
  app.setSerializerCompiler(compilers.serializerCompiler);

  app.server.headersTimeout = HEADERS_TIMEOUT_MS;
  registerErrorHandler(app);
  const requireAllowedOrigins =
    options?.requireAllowedOrigins ??
    isTruthyEnvFlag(process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS);

  registerRequestSecurity(app, allowedOrigins, {
    requireNonEmpty: requireAllowedOrigins,
  });
  const services = createBackendServices({
    databasePath: path,
    pushDispatcher,
    logger: app.log,
  });

  app.addHook('onClose', async () => {
    services.close();
  });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Workout Log API', version: APPLICATION_VERSION },
      components: {
        schemas: buildOpenApiComponentSchemas(),
      },
    },
    transformObject(documentObject) {
      if ('openapiObject' in documentObject) {
        return deduplicateOpenApiObject(documentObject.openapiObject);
      }

      return documentObject.swaggerObject;
    },
  });
  registerRoutes(app, services);
  let cachedOpenApi: unknown;

  app.get(apiPath(API_PATHS.openapi), async () => {
    cachedOpenApi ??= app.swagger();

    return cachedOpenApi;
  });
  const distRoot = resolve(options?.distDir ?? 'dist');
  const distIndexPath = resolve(distRoot, 'index.html');
  let htmlShell: ReturnType<typeof loadPreloadedHtmlShell> | null = null;

  if (existsSync(distIndexPath)) {
    const loadedHtmlShell = loadPreloadedHtmlShell(distIndexPath);

    htmlShell = loadedHtmlShell;

    await app.register(staticFiles, {
      root: distRoot,
      index: false,
      preCompressed: true,
      setHeaders: (reply, filePath) => {
        reply.header(
          CACHE_CONTROL_HEADER,
          STATIC_CACHE_CONTROL[resolveStaticCachePolicy(filePath)],
        );
      },
    });
    app.get('/', { schema: { hide: true } }, (req, reply) =>
      sendPreloadedHtmlShell(
        loadedHtmlShell,
        req.headers['accept-encoding'],
        req.headers['if-none-match'],
        reply,
      ),
    );
  }

  // API の 404 応答は dist/ 未生成環境（CI 初回テスト・開発 API 単体起動等）でも共通エラー形式を保つため常時登録する。
  app.setNotFoundHandler((req, reply) => {
    const path = normalizedRequestPath(req.url);

    if (path.startsWith(API_PATH_PREFIX)) {
      return reply.code(NOT_FOUND).send({
        error: {
          code: NOT_FOUND_ERROR_CODE,
          message: NOT_FOUND_ERROR_MESSAGE,
          details: [],
        },
      });
    }

    if (path.startsWith(ASSETS_PATH_SEGMENT) || htmlShell === null) {
      return reply.code(NOT_FOUND).send();
    }

    return sendPreloadedHtmlShell(
      htmlShell,
      req.headers['accept-encoding'],
      req.headers['if-none-match'],
      reply,
    );
  });

  await app.ready();

  return app;
}
