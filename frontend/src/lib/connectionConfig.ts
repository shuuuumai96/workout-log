import { Capacitor } from '@capacitor/core';

export type ConnectionMode = 'local' | 'server';

export type ConnectionConfig = {
  mode: ConnectionMode;
  serverUrl: string;
};

const STORAGE_KEY = 'workout-log-connection-config:v1';
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);

export const ANDROID_APP =
  (typeof __ANDROID_APP__ !== 'undefined' && __ANDROID_APP__) ||
  Capacitor.isNativePlatform();

let cachedConfig: ConnectionConfig | null = null;

/** 入力されたサーバーURLを検証し、末尾スラッシュを除いた正規化URLを返す。 */
export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();

  if (!trimmed) {
    return null;
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    !ALLOWED_PROTOCOLS.has(parsed.protocol) ||
    !parsed.hostname ||
    parsed.search ||
    parsed.hash
  ) {
    return null;
  }

  const pathname = parsed.pathname.replace(/\/+$/, '');

  return `${parsed.origin}${pathname}`;
}

/** 設定リストの右端に収まる短い接続先ラベルを返す。 */
export function formatConnectionSummary(config: ConnectionConfig): string {
  if (config.mode === 'local' || !config.serverUrl) {
    return 'この端末';
  }

  try {
    return new URL(config.serverUrl).hostname;
  } catch {
    return 'サーバー';
  }
}

export function readConnectionConfig(): ConnectionConfig {
  if (!ANDROID_APP) {
    return { mode: 'server', serverUrl: '' };
  }

  if (cachedConfig) {
    return cachedConfig;
  }

  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);

    if (!raw) {
      cachedConfig = { mode: 'local', serverUrl: '' };

      return cachedConfig;
    }

    const parsed = JSON.parse(raw) as Partial<ConnectionConfig>;
    const normalizedUrl =
      typeof parsed.serverUrl === 'string'
        ? (normalizeServerUrl(parsed.serverUrl) ?? '')
        : '';

    cachedConfig =
      parsed.mode === 'server' && normalizedUrl
        ? { mode: 'server', serverUrl: normalizedUrl }
        : { mode: 'local', serverUrl: normalizedUrl };

    return cachedConfig;
  } catch {
    cachedConfig = { mode: 'local', serverUrl: '' };

    return cachedConfig;
  }
}

export function writeConnectionConfig(
  config: ConnectionConfig,
): ConnectionConfig {
  const normalizedUrl = normalizeServerUrl(config.serverUrl) ?? '';
  const sanitized: ConnectionConfig = {
    mode: config.mode === 'server' && normalizedUrl ? 'server' : 'local',
    serverUrl: normalizedUrl,
  };

  cachedConfig = sanitized;

  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // ストレージ制限環境ではメモリ内キャッシュのみ更新して継続する。
  }

  return sanitized;
}

export function resetConnectionConfigCache() {
  cachedConfig = null;
}

export function isLocalStorageMode(): boolean {
  return ANDROID_APP && readConnectionConfig().mode === 'local';
}

export function getConfiguredServerUrl(): string {
  if (!ANDROID_APP) {
    return '';
  }

  const config = readConnectionConfig();

  return config.mode === 'server' ? config.serverUrl : '';
}
