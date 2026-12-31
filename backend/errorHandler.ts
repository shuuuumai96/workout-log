import type { FastifyInstance } from 'fastify';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { DomainError, type DomainErrorCode } from './errors.js';

const INTERNAL_ERROR = HTTP_STATUS.INTERNAL_ERROR;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 業務エラー種別からHTTPステータスへの変換表。HTTP層だけで管理する。 */
const DOMAIN_ERROR_HTTP_STATUS: Record<DomainErrorCode, number> = {
  VALIDATION_ERROR: HTTP_STATUS.BAD_REQUEST,
  FORBIDDEN: HTTP_STATUS.FORBIDDEN,
  NOT_FOUND: HTTP_STATUS.NOT_FOUND,
  CONFLICT: HTTP_STATUS.CONFLICT,
};

const HTTP_STATUS_ERROR_CODE: Record<number, DomainErrorCode> = {
  [HTTP_STATUS.FORBIDDEN]: 'FORBIDDEN',
  [HTTP_STATUS.NOT_FOUND]: 'NOT_FOUND',
  [HTTP_STATUS.CONFLICT]: 'CONFLICT',
};

function extractSafeMutationId(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('mutation_id' in body)) {
    return undefined;
  }

  const value = (body as { mutation_id?: unknown }).mutation_id;

  return typeof value === 'string' && UUID_PATTERN.test(value)
    ? value
    : undefined;
}

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    const e = error as Error & { statusCode?: number; validation?: unknown };
    const status =
      error instanceof DomainError
        ? DOMAIN_ERROR_HTTP_STATUS[error.code]
        : e.statusCode || INTERNAL_ERROR;

    const internal = status >= INTERNAL_ERROR;
    const clientCode: DomainErrorCode =
      error instanceof DomainError
        ? error.code
        : (HTTP_STATUS_ERROR_CODE[status] ?? 'VALIDATION_ERROR');
    const mutationId = extractSafeMutationId(request.body);

    if (internal) {
      if (mutationId) {
        request.log.error({ err: error, mutationId }, '処理に失敗しました');
      } else {
        request.log.error(error);
      }
    } else if (mutationId) {
      request.log.warn(
        { mutationId, code: clientCode, status },
        '更新リクエストが拒否されました',
      );
    }

    reply.code(status).send({
      error: {
        code: internal ? 'INTERNAL_ERROR' : clientCode,
        message: internal ? '処理に失敗しました' : e.message,
        details: [],
      },
      ...(error instanceof DomainError && error.conflict
        ? { conflict: error.conflict }
        : {}),
    });
  });
}
