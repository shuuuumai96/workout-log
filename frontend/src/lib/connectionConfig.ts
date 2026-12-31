import { Capacitor } from '@capacitor/core';
import {
  isStorageConstraintError,
  logClassifiedError,
  logUnexpectedError,
} from './logger';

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
let configReadWarning = '';

const CONFIG_READ_WARNING_MESSAGE =
  '保存先設定を読み込めなかったため、一時的に「この端末のみ」で表示しています。設定を確認してください。';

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

export function getConnectionConfigWarning(): string {
  return configReadWarning;
}

export function readStoredConnectionConfig(
  storage?: Storage,
): ConnectionConfig {
  try {
    const target = storage ?? globalThis.localStorage;
    const raw = target?.getItem(STORAGE_KEY);

    if (!raw) {
      return { mode: 'local', serverUrl: '' };
    }

    const parsed = JSON.parse(raw) as Partial<ConnectionConfig>;
    const normalizedUrl =
      typeof parsed.serverUrl === 'string'
        ? (normalizeServerUrl(parsed.serverUrl) ?? '')
        : '';

    return parsed.mode === 'server' && normalizedUrl
      ? { mode: 'server', serverUrl: normalizedUrl }
      : { mode: 'local', serverUrl: normalizedUrl };
  } catch (error) {
    logUnexpectedError(
      '保存先設定の読み込みに失敗したため一時的にこの端末モードで動作します',
      error,
    );
    configReadWarning = CONFIG_READ_WARNING_MESSAGE;

    return { mode: 'local', serverUrl: '' };
  }
}

export function readConnectionConfig(): ConnectionConfig {
  if (!ANDROID_APP) {
    return { mode: 'server', serverUrl: '' };
  }

  if (cachedConfig) {
    return cachedConfig;
  }

  cachedConfig = readStoredConnectionConfig();

  return cachedConfig;
}

export function writeConnectionConfig(
  config: ConnectionConfig,
): ConnectionConfig {
  const normalizedUrl = normalizeServerUrl(config.serverUrl) ?? '';
  const sanitized: ConnectionConfig = {
    mode: config.mode === 'server' && normalizedUrl ? 'server' : 'local',
    serverUrl: normalizedUrl,
  };

  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  } catch (error) {
    logClassifiedError(
      '保存先設定の保存に失敗しました',
      error,
      isStorageConstraintError,
    );

    throw new Error(
      '保存先設定を端末に保存できませんでした。空き容量やブラウザ設定を確認してもう一度お試しください。',
      { cause: error },
    );
  }

  cachedConfig = sanitized;
  configReadWarning = '';

  return sanitized;
}

export function resetConnectionConfigCache() {
  cachedConfig = null;
  configReadWarning = '';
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
