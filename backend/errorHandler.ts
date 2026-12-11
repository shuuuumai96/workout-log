import type { FastifyInstance } from 'fastify';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { DomainError } from './errors.js';

const INTERNAL_ERROR = HTTP_STATUS.INTERNAL_ERROR;

export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((error, request, reply) => {
    const e = error as Error & { statusCode?: number; validation?: unknown };
    const status =
      error instanceof DomainError
        ? error.status
        : e.statusCode || INTERNAL_ERROR;

    const internal = status >= INTERNAL_ERROR;
    const clientCode =
      status === HTTP_STATUS.FORBIDDEN
        ? 'FORBIDDEN'
        : status === HTTP_STATUS.CONFLICT
          ? 'CONFLICT'
          : 'VALIDATION_ERROR';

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
