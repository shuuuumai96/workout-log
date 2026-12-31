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

function parseHostUrl(protocol: string, host: string) {
  return HOST_AUTHORITY.test(host) ? URL.parse(`${protocol}://${host}`) : null;
}

export type RequestOriginPolicyOptions = {
  /** true の場合、WORKOUT_ALLOWED_ORIGINS が空だと起動時にエラーを送出する。 */
  requireNonEmpty?: boolean;
};

/** 環境変数の真偽値フラグ（true / 1）を判定する。 */
export function isTruthyEnvFlag(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();

  return normalized === 'true' || normalized === '1';
}

/**
 * 許可オリジン設定を完全コンストラクタで検証・保持し、
 * Host（DNSリバインディング・Funnel防御）と更新系 CSRF 検証を担う不変ポリシー。
 */
export class RequestOriginPolicy {
  private readonly allowedOrigins: ReadonlySet<string>;

  constructor(originList: string, options: RequestOriginPolicyOptions = {}) {
    const allowed = new Set<string>();

    for (const entry of originList.split(',')) {
      const text = entry.trim();

      if (!text) {
        continue;
      }

      const match = HTTP_ORIGIN.exec(text);
      const url = match && parseHostUrl(match[1], match[2]);

      if (!url) {
        throw new Error(
          'WORKOUT_ALLOWED_ORIGINS には HTTP(S) のオリジンを指定してください',
        );
      }

      allowed.add(url.origin);
    }

    if (options.requireNonEmpty && allowed.size === 0) {
      throw new Error(
        'WORKOUT_ALLOWED_ORIGINS が未設定です。外部公開構成では許可オリジンを1件以上指定してください',
      );
    }

    this.allowedOrigins = allowed;
  }

  /** 設定済みの許可オリジン一覧を返す。 */
  origins(): readonly string[] {
    return [...this.allowedOrigins];
  }

  assertAllowed(request: {
    host: string;
    method: string;
    headers: {
      origin?: string;
      'sec-fetch-site'?: string | string[];
      'tailscale-funnel-request'?: string | string[];
    };
  }): void {
    // Tailscale Serve は HTTP バックエンドへの転送で元の Host を維持する。
    const http = parseHostUrl('http', request.host);
    const https = parseHostUrl('https', request.host);
    const httpAllowed =
      http !== null &&
      (LOOPBACK_HOSTS.has(http.hostname) ||
        this.allowedOrigins.has(http.origin));
    const httpsAllowed =
      https !== null && this.allowedOrigins.has(https.origin);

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
  }
}

/**
 * 全リクエストに対するセキュリティヘッダ付与・Host 検証・CSRF 防御を登録する。
 */
export function registerRequestSecurity(
  app: FastifyInstance,
  originList: string,
  options: RequestOriginPolicyOptions = {},
) {
  const originPolicy = new RequestOriginPolicy(originList, options);

  app.log.info(
    {
      allowedOrigins: originPolicy.origins(),
      requireAllowedOrigins: Boolean(options.requireNonEmpty),
    },
    'Request origin security policy initialized',
  );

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

    originPolicy.assertAllowed(request);
  });
}
