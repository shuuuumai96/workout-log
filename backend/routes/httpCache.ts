import type { FastifyReply, FastifyRequest } from 'fastify';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { HTTP_STATUS } from '../../shared/httpStatus.js';

const MIN_COMPRESS_CHARACTERS = 1024;
const MAX_VIEW_CACHE_ENTRIES = 64;
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const VARY_HEADER = 'Vary';
const ACCEPT_ENCODING_HEADER = 'Accept-Encoding';
const CONTENT_ENCODING_HEADER = 'Content-Encoding';
const BROTLI_ENCODING = 'br';
const GZIP_ENCODING = 'gzip';
const ETAG_HEADER = 'ETag';
const ETAG_QUOTE = '"';
const compressBrotli = promisify(brotliCompress);
const compressGzip = promisify(gzip);
const BROTLI_OPTIONS = {
  params: {
    [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
    // 動的 API 応答は q=2 で圧縮 CPU 時間を 2 倍以上短縮しつつ圧縮率差を 1% 未満に抑える
    [constants.BROTLI_PARAM_QUALITY]: 2,
  },
};
const ENCODING_PREFERENCE =
  /^(br|gzip|identity|\*)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i;

type ResponseEncoding = typeof BROTLI_ENCODING | typeof GZIP_ENCODING;

function selectEncoding(header = ''): ResponseEncoding | undefined {
  const qualities = new Map<string, number>();

  for (const entry of header.split(',')) {
    const match = ENCODING_PREFERENCE.exec(entry.trim());

    if (match) {
      qualities.set(match[1].toLowerCase(), Number(match[2] ?? 1));
    }
  }

  const wildcardQuality = qualities.get('*') ?? 0;
  const brQuality = qualities.get(BROTLI_ENCODING) ?? wildcardQuality;
  const gzipQuality = qualities.get(GZIP_ENCODING) ?? wildcardQuality;
  const identityQuality = qualities.get('identity') ?? 0;

  if (
    brQuality > 0 &&
    brQuality >= gzipQuality &&
    brQuality >= identityQuality
  ) {
    return BROTLI_ENCODING;
  }

  if (gzipQuality > 0 && gzipQuality >= identityQuality) {
    return GZIP_ENCODING;
  }

  return undefined;
}

function compressPayload(
  payload: Buffer,
  encoding: ResponseEncoding,
): Promise<Buffer> {
  if (encoding === BROTLI_ENCODING) {
    return compressBrotli(payload, BROTLI_OPTIONS);
  }

  // Bun ネイティブの同期 gzip はスレッドプール往復を省き小〜中ペイロードで 0.1ms 級の応答を実現する
  if (typeof Bun !== 'undefined' && typeof Bun.gzipSync === 'function') {
    const view =
      payload.buffer instanceof ArrayBuffer
        ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
        : Uint8Array.from(payload);

    return Promise.resolve(Buffer.from(Bun.gzipSync(view, { level: 1 })));
  }

  return compressGzip(payload, { level: constants.Z_BEST_SPEED });
}

function matchesEtag(header: string | undefined, etag: string) {
  if (!header) {
    return false;
  }

  return header.split(',').some((tag) => {
    const candidate = tag.trim().replace(/^W\//, '');

    return candidate === '*' || candidate === etag;
  });
}

type CachedJsonEntry = {
  identity: Buffer;
  brotli?: Buffer;
  gzipped?: Buffer;
};

/**
 * ペイロード長と `Accept-Encoding` に応じて Brotli / Gzip 圧縮して応答する。
 * 圧縮失敗時はクライアントへエラーを返さず非圧縮レスポンスへ安全にフォールバックする。
 */
export async function sendMaybeCompressed(
  req: FastifyRequest,
  reply: FastifyReply,
  payload: Buffer,
  contentType = JSON_CONTENT_TYPE,
) {
  reply.header(VARY_HEADER, ACCEPT_ENCODING_HEADER);
  reply.type(contentType);

  const encoding =
    payload.byteLength >= MIN_COMPRESS_CHARACTERS
      ? selectEncoding(req.headers['accept-encoding'])
      : undefined;

  if (!encoding) {
    return reply.send(payload);
  }

  try {
    const compressed = await compressPayload(payload, encoding);

    reply.header(CONTENT_ENCODING_HEADER, encoding);

    return reply.send(compressed);
  } catch (err) {
    req.log.warn({ err, encoding }, 'レスポンスの圧縮に失敗しました');

    return reply.send(payload);
  }
}

function buildViewCacheKey(
  req: FastifyRequest,
  resolvedParams?: Record<string, string | undefined>,
): string {
  const route = req.routeOptions.url ?? req.url;
  const source: Record<string, unknown> = resolvedParams ?? {
    ...(typeof req.params === 'object' && req.params !== null
      ? (req.params as Record<string, unknown>)
      : {}),
    ...(typeof req.query === 'object' && req.query !== null
      ? (req.query as Record<string, unknown>)
      : {}),
  };
  const entries = Object.entries(source)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));

  return JSON.stringify([route, entries]);
}

export type SendCachedView = (
  req: FastifyRequest,
  reply: FastifyReply,
  compute: () => unknown,
  resolvedParams?: Record<string, string | undefined>,
) => Promise<FastifyReply>;

/**
 * DB のグローバル revision を ETag として使うビュー応答キャッシュを生成する。
 * キャッシュキーはルートと正規化パラメータから自動生成し、同一 revision 内では JSON 化と圧縮結果を LRU 保持する。
 * revision が進んだ瞬間に全エントリを破棄することで古いデータの返却を防ぐ。
 */
export function createRevisionViewCache(
  readRevision: () => number,
): SendCachedView {
  let cachedRevision = -1;
  const entries = new Map<string, CachedJsonEntry>();

  function getOrCompute(key: string, revision: number, compute: () => unknown) {
    if (cachedRevision !== revision) {
      cachedRevision = revision;
      entries.clear();
    }

    const existing = entries.get(key);

    if (existing) {
      // Mapの挿入順を利用してLRUの最新位置へ移す
      entries.delete(key);
      entries.set(key, existing);

      return existing;
    }

    const entry: CachedJsonEntry = {
      identity: Buffer.from(JSON.stringify(compute()), 'utf8'),
    };

    entries.set(key, entry);
    if (entries.size > MAX_VIEW_CACHE_ENTRIES) {
      const oldest = entries.keys().next().value;

      if (oldest !== undefined) {
        entries.delete(oldest);
      }
    }

    return entry;
  }

  return async function sendCachedView(
    req: FastifyRequest,
    reply: FastifyReply,
    compute: () => unknown,
    resolvedParams?: Record<string, string | undefined>,
  ) {
    const revision = readRevision();
    const etag = `${ETAG_QUOTE}${revision}${ETAG_QUOTE}`;

    reply.header(ETAG_HEADER, etag);
    if (matchesEtag(req.headers['if-none-match'], etag)) {
      return reply.code(HTTP_STATUS.NOT_MODIFIED).send();
    }

    const cacheKey = buildViewCacheKey(req, resolvedParams);
    const cached = getOrCompute(cacheKey, revision, compute);

    reply.header(VARY_HEADER, ACCEPT_ENCODING_HEADER);
    reply.type(JSON_CONTENT_TYPE);

    const encoding =
      cached.identity.byteLength >= MIN_COMPRESS_CHARACTERS
        ? selectEncoding(req.headers['accept-encoding'])
        : undefined;

    if (!encoding) {
      return reply.send(cached.identity);
    }

    let compressed =
      encoding === BROTLI_ENCODING ? cached.brotli : cached.gzipped;

    if (!compressed) {
      try {
        compressed = await compressPayload(cached.identity, encoding);
        if (encoding === BROTLI_ENCODING) {
          cached.brotli = compressed;
        } else {
          cached.gzipped = compressed;
        }
      } catch (err) {
        req.log.warn({ err, encoding }, 'レスポンスの圧縮に失敗しました');

        return reply.send(cached.identity);
      }
    }

    reply.header(CONTENT_ENCODING_HEADER, encoding);

    return reply.send(compressed);
  };
}
