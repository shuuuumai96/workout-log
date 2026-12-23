import type { ApiTransport } from './apiErrors';
import { platformTransport } from './platformTransport';

export { ApiError, NetworkError, type ConflictPayload } from './apiErrors';

export const DEMO_MODE = typeof __DEMO_MODE__ !== 'undefined' && __DEMO_MODE__;

const DEFAULT_METHOD = 'POST';

let demoTransportPromise: Promise<typeof import('./demoTransport')> | undefined;

function loadDemoTransport() {
  demoTransportPromise ??= import('./demoTransport').catch((error: unknown) => {
    demoTransportPromise = undefined;
    throw error;
  });

  return demoTransportPromise;
}

async function resolveTransport(): Promise<ApiTransport> {
  if (!DEMO_MODE) {
    return platformTransport;
  }

  const { demoTransport } = await loadDemoTransport();

  return demoTransport;
}

export async function api<T>(
  path: string,
  body?: unknown,
  method = DEFAULT_METHOD,
) {
  const transport = await resolveTransport();

  return transport.request<T>(path, body, method);
}

export async function apiGet<T>(path: string) {
  const transport = await resolveTransport();

  return transport.request<T>(path);
}

export async function apiIfModified<T>(path: string, etag?: string) {
  const transport = await resolveTransport();

  return transport.getIfModified<T>(path, etag);
}

export async function resetDemoData() {
  if (!DEMO_MODE) {
    return;
  }

  const { resetDemoData: resetDemoTransportData } = await loadDemoTransport();

  resetDemoTransportData();
}
