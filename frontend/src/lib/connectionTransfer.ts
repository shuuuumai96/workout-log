import { API_PATHS } from '../../../shared/apiPaths';
import type {
  BackupImportResult,
  BootstrapData,
} from '../../../shared/schemas';
import type { ApiTransport } from './apiErrors';
import type { ConnectionConfig } from './connectionConfig';
import { createServerTransport } from './platformTransport';

export type PreparedConnectionTransfer = {
  backup: unknown;
  counts: BackupImportResult['counts'];
  targetRevision: number;
};

async function resolveTransport(
  config: ConnectionConfig,
): Promise<ApiTransport> {
  if (config.mode === 'local') {
    const { localTransport } = await import('./localTransport');

    return localTransport;
  }

  return createServerTransport(config.serverUrl);
}

/**
 * 移行元から全期間バックアップを取得し、移行先での事前検証（件数・リビジョン確認）を行う。
 */
export async function prepareConnectionTransfer(
  source: ConnectionConfig,
  target: ConnectionConfig,
): Promise<PreparedConnectionTransfer> {
  const [sourceTransport, targetTransport] = await Promise.all([
    resolveTransport(source),
    resolveTransport(target),
  ]);
  const [backupText, targetBootstrap] = await Promise.all([
    sourceTransport.exportJson('backup', {}),
    targetTransport.request<BootstrapData>(API_PATHS.bootstrap),
  ]);
  const backup = JSON.parse(backupText) as unknown;

  const preview = await targetTransport.request<BackupImportResult>(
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
  const targetTransport = await resolveTransport(target);

  await targetTransport.request<BackupImportResult>(API_PATHS.importBackup, {
    backup: prepared.backup,
    confirm: true,
    revision: prepared.targetRevision,
  });
}
