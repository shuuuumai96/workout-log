import {
  BACKUP_SCHEMA_VERSION,
  type AppState,
  type Backup,
  type BackupImport,
} from '../../shared/schemas.js';
import type { Store } from '../db/store.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import { DomainError } from '../errors.js';
import { validateState } from '../domain/validateState.js';

export const IMPORT_REVISION_CONFLICT =
  '記録が更新されています。最新の記録を読み込んでから、もう一度ファイルを確認してください。';

export function createBackup(
  data: AppState,
  applicationVersion: string,
): typeof Backup.static {
  return {
    schema_version: BACKUP_SCHEMA_VERSION,
    application_version: applicationVersion,
    exported_at: new Date().toISOString(),
    data,
  };
}

function requireCurrentRevision(store: Store, revision: number) {
  if (store.revision() !== revision) {
    throw new DomainError(IMPORT_REVISION_CONFLICT, HTTP_STATUS.CONFLICT);
  }

  return revision;
}

export function restoreBackup(store: Store, input: typeof BackupImport.static) {
  const { data } = input.backup;

  validateState(data);
  requireCurrentRevision(store, input.revision);

  return {
    counts: Object.fromEntries(
      Object.entries(data).map(([key, value]) => [
        key,
        Array.isArray(value) ? value.length : Object.keys(value).length,
      ]),
    ),
    revision: input.confirm
      ? store.replaceBackupState(data, input.revision)
      : input.revision,
  };
}
