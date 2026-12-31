import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { API_PATHS, apiPath, exportPath } from '../../../shared/apiPaths';
import { EXPORT_FILES, type ExportKind } from '../../../shared/exportFiles';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import {
  ApiError,
  NetworkError,
  type ApiTransport,
  type ConflictPayload,
  type ExportPeriodInput,
} from './apiErrors';
import { getConfiguredServerUrl, normalizeServerUrl } from './connectionConfig';
import { consumeEarlyFetch } from './earlyFetch';
import { isExpectedRequestError, logClassifiedError } from './logger';

const DEFAULT_METHOD = 'POST';
const GET_METHOD = 'GET';
const CONTENT_TYPE_HEADER = 'Content-Type';
const JSON_CONTENT_TYPE = 'application/json';
const ACCEPT_HEADER = 'Accept';
const IF_NONE_MATCH_HEADER = 'If-None-Match';
const NETWORK_ERROR_MESSAGE =
  'サーバーに接続できません。入力はこの端末に保持しています。';
const DEFAULT_API_ERROR_MESSAGE =
  '保存できませんでした。もう一度お試しください。';
const EXPORT_FETCH_ERROR_MESSAGE = 'ファイルを取得できませんでした。';
const CONNECTION_TEST_TIMEOUT_MS = 10_000;

export type ServerConnectionTestResult =
  | {
      ok: true;
      normalizedUrl: string;
      revision: number;
      latencyMs: number;
    }
  | {
      ok: false;
      message: string;
    };

type ErrorBody = {
  error?: { message?: string };
  conflict?: ConflictPayload;
};

type JsonRequestOptions = {
  method: string;
  body?: unknown;
  etag?: string;
  baseUrl?: string;
  timeoutMs?: number;
};

function buildUrl(path: string, baseUrl: string) {
  const relative = apiPath(path);

  return baseUrl ? `${baseUrl}${relative}` : relative;
}

function asErrorBody(raw: unknown): ErrorBody {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as ErrorBody;
    } catch (error) {
      // エラー応答が HTML やプレーンテキストの場合は既定メッセージへフォールバックする
      if (!(error instanceof SyntaxError)) {
        throw error;
      }

      return {};
    }
  }

  return typeof raw === 'object' && raw !== null ? (raw as ErrorBody) : {};
}

function assertSuccessStatus(status: number, body: unknown) {
  if (status >= 200 && status < 300) {
    return;
  }

  const parsed = asErrorBody(body);

  throw new ApiError(
    parsed.error?.message || DEFAULT_API_ERROR_MESSAGE,
    status,
    parsed.conflict,
  );
}

async function sendJsonRequest<T>(
  path: string,
  options: JsonRequestOptions,
): Promise<T | undefined> {
  const baseUrl = options.baseUrl ?? getConfiguredServerUrl();
  const url = buildUrl(path, baseUrl);
  const useNative = Boolean(baseUrl) && Capacitor.isNativePlatform();

  if (useNative) {
    const headers: Record<string, string> = {
      [ACCEPT_HEADER]: JSON_CONTENT_TYPE,
      ...(options.etag ? { [IF_NONE_MATCH_HEADER]: options.etag } : {}),
      ...(options.body !== undefined
        ? { [CONTENT_TYPE_HEADER]: JSON_CONTENT_TYPE }
        : {}),
    };

    let response: Awaited<ReturnType<typeof CapacitorHttp.request>>;

    try {
      response = await CapacitorHttp.request({
        url,
        method: options.method,
        headers,
        data: options.body,
        connectTimeout: options.timeoutMs,
        readTimeout: options.timeoutMs,
      });
    } catch (error) {
      throw new NetworkError(NETWORK_ERROR_MESSAGE, { cause: error });
    }

    if (response.status === HTTP_STATUS.NOT_MODIFIED) {
      return undefined;
    }

    assertSuccessStatus(response.status, response.data);

    if (typeof response.data === 'string') {
      return JSON.parse(response.data) as T;
    }

    return response.data as T;
  }

  const isSimpleGet =
    options.method === GET_METHOD && options.body === undefined;
  const preloaded =
    !baseUrl && isSimpleGet ? consumeEarlyFetch(path, options.etag) : undefined;
  const headers: Record<string, string> = {
    ...(options.etag ? { [IF_NONE_MATCH_HEADER]: options.etag } : {}),
    ...(options.body !== undefined
      ? { [CONTENT_TYPE_HEADER]: JSON_CONTENT_TYPE }
      : {}),
  };
  const hasHeaders = Object.keys(headers).length > 0;
  const init: RequestInit | undefined =
    options.body !== undefined
      ? {
          method: options.method,
          headers,
          body: JSON.stringify(options.body),
        }
      : hasHeaders
        ? { headers }
        : undefined;

  let response: Response;

  try {
    response = await (preloaded ?? fetch(url, init));
  } catch (error) {
    throw new NetworkError(NETWORK_ERROR_MESSAGE, { cause: error });
  }

  if (response.status === HTTP_STATUS.NOT_MODIFIED) {
    return undefined;
  }

  const payload = (await response.json()) as unknown;

  assertSuccessStatus(response.status, payload);

  return payload as T;
}

function isBootstrapProbe(
  payload: unknown,
): payload is { revision: number; exercises: unknown[] } {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'revision' in payload &&
    typeof payload.revision === 'number' &&
    'exercises' in payload &&
    Array.isArray(payload.exercises)
  );
}

/** 指定したURLが Workout Log API サーバーとして応答するか疎通確認する。 */
export async function testServerConnection(
  rawUrl: string,
): Promise<ServerConnectionTestResult> {
  const normalizedUrl = normalizeServerUrl(rawUrl);

  if (!normalizedUrl) {
    return {
      ok: false,
      message:
        'http:// または https:// から始まる有効なURLを入力してください。',
    };
  }

  const startedAt = performance.now();

  try {
    const payload = await sendJsonRequest<unknown>(API_PATHS.bootstrap, {
      method: GET_METHOD,
      baseUrl: normalizedUrl,
      timeoutMs: CONNECTION_TEST_TIMEOUT_MS,
    });

    if (!isBootstrapProbe(payload)) {
      return {
        ok: false,
        message:
          'Workout Log サーバーの応答ではありません。URLを確認してください。',
      };
    }

    return {
      ok: true,
      normalizedUrl,
      revision: payload.revision,
      latencyMs: Math.max(1, Math.round(performance.now() - startedAt)),
    };
  } catch (error) {
    logClassifiedError(
      'サーバー接続テストに失敗しました',
      error,
      (cause) => isExpectedRequestError(cause) || cause instanceof SyntaxError,
    );

    if (error instanceof ApiError) {
      return {
        ok: false,
        message: `サーバーエラー (HTTP ${error.status}): ${error.message}`,
      };
    }

    if (error instanceof SyntaxError) {
      return {
        ok: false,
        message:
          'Workout Log サーバーの応答ではありません。URLを確認してください。',
      };
    }

    return {
      ok: false,
      message:
        'サーバーに接続できません。URLやTailscaleの接続を確認してください。',
    };
  }
}

/** サーバーからテキスト形式のエクスポートファイルを取得する（ネイティブHTTP対応）。 */
export async function fetchServerExportText(url: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const response = await CapacitorHttp.request({
      url,
      method: GET_METHOD,
      responseType: 'text',
    });

    if (response.status < 200 || response.status >= 300) {
      throw new Error(EXPORT_FETCH_ERROR_MESSAGE);
    }

    return typeof response.data === 'string'
      ? response.data
      : JSON.stringify(response.data, null, 2);
  }

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(EXPORT_FETCH_ERROR_MESSAGE);
  }

  return response.text();
}

/** 指定したサーバーURLへ直接JSONリクエストを送る（保存先切替時のデータ移行用）。 */
export async function requestServerJson<T>(
  baseUrl: string,
  path: string,
  body?: unknown,
  method = DEFAULT_METHOD,
): Promise<T> {
  const result = await sendJsonRequest<T>(path, {
    method: body === undefined ? GET_METHOD : method,
    body,
    baseUrl,
  });

  return result as T;
}

export const platformTransport: ApiTransport = {
  async request<T>(
    path: string,
    body?: unknown,
    method = DEFAULT_METHOD,
  ): Promise<T> {
    const result = await sendJsonRequest<T>(path, {
      method: body === undefined ? GET_METHOD : method,
      body,
    });

    return result as T;
  },
  getIfModified<T>(path: string, etag?: string): Promise<T | undefined> {
    return sendJsonRequest<T>(path, { method: GET_METHOD, etag });
  },
  exportJson(kind: ExportKind, { start, end }: ExportPeriodInput) {
    const { period } = EXPORT_FILES[kind];
    const query = new URLSearchParams([
      ...(period && start ? [['start', start]] : []),
      ...(period && end ? [['end', end]] : []),
    ]);
    const path = `${exportPath(kind)}${query.size ? `?${query}` : ''}`;

    return fetchServerExportText(buildUrl(path, getConfiguredServerUrl()));
  },
};
