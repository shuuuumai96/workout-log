import {
  demoTransport,
  resetDemoData as resetDemoTransportData,
} from './demoTransport';
import { platformTransport } from './platformTransport';

export { ApiError, NetworkError, type ConflictPayload } from './apiErrors';

export const DEMO_MODE = typeof __DEMO_MODE__ !== 'undefined' && __DEMO_MODE__;

const DEFAULT_METHOD = 'POST';
const activeTransport = DEMO_MODE ? demoTransport : platformTransport;

export const api = <T>(path: string, body?: unknown, method = DEFAULT_METHOD) =>
  activeTransport.request<T>(path, body, method);

export const apiGet = <T>(path: string) => activeTransport.request<T>(path);

export const apiIfModified = <T>(path: string, etag?: string) =>
  activeTransport.getIfModified<T>(path, etag);

export function resetDemoData() {
  if (DEMO_MODE) {
    resetDemoTransportData();
  }
}
