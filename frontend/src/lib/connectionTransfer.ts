import { API_PATHS, apiPath, exportPath } from '../../../shared/apiPaths';
import type {
  BackupImportResult,
  BootstrapData,
} from '../../../shared/schemas';
import type { ConnectionConfig } from './connectionConfig';
import { fetchServerExportText, requestServerJson } from './platformTransport';

export type PreparedConnectionTransfer = {
  backup: unknown;
  counts: BackupImportResult['counts'];
  targetRevision: number;
};

async function readSourceBackup(source: ConnectionConfig): Promise<unknown> {
  if (source.mode === 'local') {
    const { exportLocalJson } = await import('./localTransport');

    return JSON.parse(await exportLocalJson('backup', {})) as unknown;
  }

  const url = `${source.serverUrl}${apiPath(exportPath('backup'))}`;

  return JSON.parse(await fetchServerExportText(url)) as unknown;
}

async function requestTarget<T>(
  target: ConnectionConfig,
  path: string,
  body?: unknown,
): Promise<T> {
  if (target.mode === 'local') {
    const { localTransport } = await import('./localTransport');

    return localTransport.request<T>(path, body);
  }

  return requestServerJson<T>(target.serverUrl, path, body);
}

/**
 * 移行元から全期間バックアップを取得し、移行先での事前検証（件数・リビジョン確認）を行う。
 */
export async function prepareConnectionTransfer(
  source: ConnectionConfig,
  target: ConnectionConfig,
): Promise<PreparedConnectionTransfer> {
  const [backup, targetBootstrap] = await Promise.all([
    readSourceBackup(source),
    requestTarget<BootstrapData>(target, API_PATHS.bootstrap),
  ]);

  const preview = await requestTarget<BackupImportResult>(
    target,
    API_PATHS.importBackup,
    {
      backup,
      confirm: false,
      revision: targetBootstrap.revision,
    },
  );

  return {
    backup,
    counts: preview.counts,
    targetRevision: preview.revision,
  };
}

/** 事前確認済みのバックアップデータを移行先へトランザクション保存する。 */
export async function commitConnectionTransfer(
  target: ConnectionConfig,
  prepared: PreparedConnectionTransfer,
): Promise<void> {
  await requestTarget<BackupImportResult>(target, API_PATHS.importBackup, {
    backup: prepared.backup,
    confirm: true,
    revision: prepared.targetRevision,
  });
}
