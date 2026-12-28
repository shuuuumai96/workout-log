import type { FastifyInstance } from 'fastify';
import { forbiddenError } from './errors.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const HOST_AUTHORITY = /^(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::\d{1,5})?$/i;
const HTTP_ORIGIN = /^(https?):\/\/([^/]+)\/?$/i;
const DOCUMENT_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');

/**
 * クエリ文字列を除いたパスをデコードして返す。
 * `%2Fapi%2F` のようにパーセントエンコードされた別名パスで `Cache-Control: no-store` を回避されるのを防ぐ。
 */
export function normalizedRequestPath(url: string) {
  const queryIndex = url.indexOf('?');
  const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);

  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

function requestUrl(protocol: string, host: string) {
  return HOST_AUTHORITY.test(host) ? URL.parse(`${protocol}://${host}`) : null;
}

function configuredOrigins(value: string) {
  const allowed = new Set<string>();

  for (const entry of value.split(',')) {
    const text = entry.trim();

    if (!text) {
      continue;
    }

    const match = HTTP_ORIGIN.exec(text);
    const url = match && requestUrl(match[1], match[2]);

    if (!url) {
      throw new Error(
        'WORKOUT_ALLOWED_ORIGINS には HTTP(S) のオリジンを指定してください',
      );
    }

    allowed.add(url.origin);
  }

  return allowed;
}

/**
 * 全リクエストに対するセキュリティヘッダ付与・Host 検証・CSRF 防御を登録する。
 * - Host 許可リストで DNS リバインディングを防止し、Tailscale Funnel 経由の公開アクセスを拒否する。
 * - 更新系メソッドは `Sec-Fetch-Site` と `Origin` を検証し、他オリジンからの CSRF を遮断する。
 */
export function registerRequestSecurity(
  app: FastifyInstance,
  originList: string,
) {
  const allowed = configuredOrigins(originList);

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Content-Security-Policy', DOCUMENT_POLICY);
    reply.header('X-Frame-Options', 'DENY');
    reply.header('X-Content-Type-Options', 'nosniff');

    if (
      request.routeOptions.url?.startsWith('/api/') ||
      normalizedRequestPath(request.url).startsWith('/api/')
    ) {
      reply.header('Cache-Control', 'no-store');
    }

    // Tailscale Serve は HTTP バックエンドへの転送で元の Host を維持する。
    const http = requestUrl('http', request.host);
    const https = requestUrl('https', request.host);
    const httpAllowed =
      http && (LOOPBACK_HOSTS.has(http.hostname) || allowed.has(http.origin));
    const httpsAllowed = https && allowed.has(https.origin);

    if (
      (!httpAllowed && !httpsAllowed) ||
      request.headers['tailscale-funnel-request'] !== undefined
    ) {
      throw forbiddenError('この接続先へのアクセスは許可されていません');
    }

    const { origin, 'sec-fetch-site': site } = request.headers;

    if (
      !READ_ONLY_METHODS.has(request.method) &&
      (site === 'cross-site' ||
        site === 'same-site' ||
        (origin !== undefined &&
          !(httpAllowed && origin === http.origin) &&
          !(httpsAllowed && origin === https.origin)))
    ) {
      throw forbiddenError('別のオリジンからの更新は許可されていません');
    }
  });
}
