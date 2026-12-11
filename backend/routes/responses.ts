import { Type as T } from '@sinclair/typebox';
import { ScopedSnapshotResponse } from '../../shared/schemas.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';

export const ApiErrorResponse = T.Object({
  error: T.Object({
    code: T.String(),
    message: T.String(),
    details: T.Array(T.Unknown()),
  }),
});

export const ConflictErrorResponse = T.Object({
  error: T.Object({
    code: T.String(),
    message: T.String(),
    details: T.Array(T.Unknown()),
  }),
  conflict: T.Optional(ScopedSnapshotResponse),
});

export const errorResponses = {
  [HTTP_STATUS.BAD_REQUEST]: ApiErrorResponse,
  [HTTP_STATUS.FORBIDDEN]: ApiErrorResponse,
  [HTTP_STATUS.NOT_FOUND]: ApiErrorResponse,
  [HTTP_STATUS.CONFLICT]: ApiErrorResponse,
  [HTTP_STATUS.INTERNAL_ERROR]: ApiErrorResponse,
};

export const conflictErrorResponses = {
  ...errorResponses,
  [HTTP_STATUS.CONFLICT]: ConflictErrorResponse,
};
