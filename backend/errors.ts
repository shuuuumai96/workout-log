import type { AppState } from '../shared/schemas.js';

export type DomainErrorCode =
  'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN';

export type ConflictSnapshot = {
  revision: number;
  current: AppState;
};

/** 利用者に原因を返せるHTTP非依存の業務・整合性・競合エラー。 */
export class DomainError extends Error {
  constructor(
    message: string,
    public readonly code: DomainErrorCode = 'VALIDATION_ERROR',
    public readonly conflict?: ConflictSnapshot,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export function validationError(message: string) {
  return new DomainError(message, 'VALIDATION_ERROR');
}

export function conflictError(message: string, conflict?: ConflictSnapshot) {
  return new DomainError(message, 'CONFLICT', conflict);
}

export function notFoundError(message: string) {
  return new DomainError(message, 'NOT_FOUND');
}

export function forbiddenError(message: string) {
  return new DomainError(message, 'FORBIDDEN');
}
