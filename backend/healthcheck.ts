import http from 'node:http';
import { API_PATHS, apiPath } from '../shared/apiPaths.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { isTruthyEnvFlag, RequestOriginPolicy } from './requestSecurity.js';

const DEFAULT_PORT = 3000;
const REQUEST_TIMEOUT_MS = 4_000;

/**
 * コンテナのヘルスチェックで検証する Host ヘッダー一覧を解決する。
 * WORKOUT_ALLOWED_ORIGINS が設定されている場合は全許可オリジンの Host を検証し、
 * 未設定（ローカル単体構成）のときのみループバック Host へフォールバックする。
 */
export function resolveHealthcheckHosts(
  originList: string,
  port = DEFAULT_PORT,
  requireNonEmpty = false,
): string[] {
  const policy = new RequestOriginPolicy(originList, { requireNonEmpty });
  const origins = policy.origins();

  if (origins.length === 0) {
    return [`127.0.0.1:${port}`];
  }

  return origins.map((origin) => new URL(origin).host);
}

/**
 * 指定した Host ヘッダーを付与して /api/v1/health へ HTTP リクエストを送り、ステータスコードを返す。
 * Fetch API は Host ヘッダーを上書き・拒否する実装があるため node:http を直接使用する。
 */
export function checkHealthWithHost(
  hostHeader: string,
  port = DEFAULT_PORT,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: apiPath(API_PATHS.health),
        method: 'GET',
        headers: { Host: hostHeader },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`healthcheck timed out for host ${hostHeader}`));
    });
    req.on('error', reject);
    req.end();
  });
}

async function main() {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const originList = process.env.WORKOUT_ALLOWED_ORIGINS || '';
  const requireNonEmpty = isTruthyEnvFlag(
    process.env.WORKOUT_REQUIRE_ALLOWED_ORIGINS,
  );
  const hosts = resolveHealthcheckHosts(originList, port, requireNonEmpty);

  for (const host of hosts) {
    const status = await checkHealthWithHost(host, port);

    if (status !== HTTP_STATUS.OK) {
      throw new Error(
        `healthcheck failed for Host "${host}": expected ${HTTP_STATUS.OK}, got ${status}`,
      );
    }
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
