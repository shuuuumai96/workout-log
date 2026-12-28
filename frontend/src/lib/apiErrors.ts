import type { ExportKind } from '../../../shared/exportFiles';
import type { AppState } from '../../../shared/schemas';

export type ConflictPayload = {
  revision: number;
  current: AppState;
};

export type ExportPeriodInput = {
  start?: string;
  end?: string;
};

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly conflict?: ConflictPayload,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export class NetworkError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'NetworkError';
  }
}

export type ApiTransport = {
  request<T>(path: string, body?: unknown, method?: string): Promise<T>;
  getIfModified<T>(path: string, etag?: string): Promise<T | undefined>;
  exportJson(kind: ExportKind, period: ExportPeriodInput): Promise<string>;
};
