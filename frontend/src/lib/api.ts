import type { ExportKind } from '../../../shared/exportFiles';
import type { ApiTransport, ExportPeriodInput } from './apiErrors';
import { isLocalStorageMode } from './connectionConfig';
import {
  commitConnectionTransfer,
  prepareConnectionTransfer,
  type PreparedConnectionTransfer,
} from './connectionTransfer';
import {
  platformTransport,
  testServerConnection,
  type ServerConnectionTestResult,
} from './platformTransport';

export { ApiError, NetworkError, type ConflictPayload } from './apiErrors';

export {
  commitConnectionTransfer,
  prepareConnectionTransfer,
  testServerConnection,
  type PreparedConnectionTransfer,
  type ServerConnectionTestResult,
};

export const DEMO_MODE = typeof __DEMO_MODE__ !== 'undefined' && __DEMO_MODE__;

const DEFAULT_METHOD = 'POST';

let demoTransportPromise: Promise<typeof import('./demoTransport')> | undefined;
let localTransportPromise:
  Promise<typeof import('./localTransport')> | undefined;

function loadDemoTransport() {
  demoTransportPromise ??= import('./demoTransport').catch((error: unknown) => {
    demoTransportPromise = undefined;
    throw error;
  });

  return demoTransportPromise;
}

function loadLocalTransport() {
  localTransportPromise ??= import('./localTransport').catch(
    (error: unknown) => {
      localTransportPromise = undefined;
      throw error;
    },
  );

  return localTransportPromise;
}

async function resolveTransport(): Promise<ApiTransport> {
  if (DEMO_MODE) {
    const { demoTransport } = await loadDemoTransport();

    return demoTransport;
  }

  if (isLocalStorageMode()) {
    const { localTransport } = await loadLocalTransport();

    return localTransport;
  }

  return platformTransport;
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

export async function apiExportText(
  kind: ExportKind,
  period: ExportPeriodInput,
) {
  const transport = await resolveTransport();

  return transport.exportJson(kind, period);
}

export async function resetDemoData() {
  if (!DEMO_MODE) {
    return;
  }

  const { resetDemoData: resetDemoTransportData } = await loadDemoTransport();

  resetDemoTransportData();
}
