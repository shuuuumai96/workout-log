import { apiPath } from '../../../shared/apiPaths';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import {
  ApiError,
  NetworkError,
  type ApiTransport,
  type ConflictPayload,
} from './apiErrors';
import { consumeEarlyFetch } from './earlyFetch';

const DEFAULT_METHOD = 'POST';
const CONTENT_TYPE_HEADER = 'Content-Type';
const JSON_CONTENT_TYPE = 'application/json';
const IF_NONE_MATCH_HEADER = 'If-None-Match';
const NETWORK_ERROR_MESSAGE =
  'サーバーに接続できません。入力はこの端末に保持しています。';
const DEFAULT_API_ERROR_MESSAGE =
  '保存できませんでした。もう一度お試しください。';

async function fetchResponse(path: string, init?: RequestInit, etag?: string) {
  const isSimpleGet = !init || (!init.method && init.body === undefined);
  const preloaded = isSimpleGet ? consumeEarlyFetch(path, etag) : undefined;

  try {
    return await (preloaded ?? fetch(apiPath(path), init));
  } catch (error) {
    throw new NetworkError(NETWORK_ERROR_MESSAGE, { cause: error });
  }
}

async function parseResponse<T>(response: Response): Promise<T> {
  const value = (await response.json()) as {
    error?: { message?: string };
    conflict?: ConflictPayload;
  };

  if (!response.ok) {
    throw new ApiError(
      value.error?.message || DEFAULT_API_ERROR_MESSAGE,
      response.status,
      value.conflict,
    );
  }

  return value as T;
}

export const platformTransport: ApiTransport = {
  async request<T>(
    path: string,
    body?: unknown,
    method = DEFAULT_METHOD,
  ): Promise<T> {
    const response = await fetchResponse(
      path,
      body === undefined
        ? undefined
        : {
            method,
            headers: { [CONTENT_TYPE_HEADER]: JSON_CONTENT_TYPE },
            body: JSON.stringify(body),
          },
    );

    return parseResponse<T>(response);
  },
  async getIfModified<T>(path: string, etag?: string): Promise<T | undefined> {
    const response = await fetchResponse(
      path,
      etag ? { headers: { [IF_NONE_MATCH_HEADER]: etag } } : undefined,
      etag,
    );

    if (response.status === HTTP_STATUS.NOT_MODIFIED) {
      return undefined;
    }

    return parseResponse<T>(response);
  },
};
