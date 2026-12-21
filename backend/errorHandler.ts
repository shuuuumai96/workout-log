import type { FastifyInstance } from 'fastify';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { DomainError, type DomainErrorCode } from './errors.js';

const INTERNAL_ERROR = HTTP_STATUS.INTERNAL_ERROR;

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

    if (internal) {
      request.log.error(error);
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
