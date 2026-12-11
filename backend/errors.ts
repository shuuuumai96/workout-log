import { HTTP_STATUS } from '../shared/httpStatus.js';
import type { AppState } from '../shared/schemas.js';

export type ConflictSnapshot = {
  revision: number;
  current: AppState;
};

/** 利用者に原因を返せる入力・整合性・競合エラー。 */
export class DomainError extends Error {
  constructor(
    message: string,
    public status: number = HTTP_STATUS.BAD_REQUEST,
    public conflict?: ConflictSnapshot,
  ) {
    super(message);
  }
}

export function conflictError(message: string, conflict?: ConflictSnapshot) {
  return new DomainError(message, HTTP_STATUS.CONFLICT, conflict);
}

export function notFoundError(message: string) {
  return new DomainError(message, HTTP_STATUS.NOT_FOUND);
}
