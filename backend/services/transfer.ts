import {
  BACKUP_SCHEMA_VERSION,
  type AppState,
  type Backup,
  type BackupImport,
  type ExportPeriod,
} from '../../shared/schemas.js';
import type { Store } from '../db/store.js';
import { validateState } from '../domain/validateState.js';
import { conflictError } from '../errors.js';
import { APPLICATION_VERSION } from '../version.js';
import { createAnalysisExport } from './analysisExport.js';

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

/** バックアップ生成・復元と分析用JSON出力を扱うサービス。 */
export class TransferService {
  constructor(private readonly store: Store) {}

  exportBackup() {
    return createBackup(this.store.readBackupState(), APPLICATION_VERSION);
  }

  exportAnalysis(period: typeof ExportPeriod.static) {
    return createAnalysisExport(
      this.store.periodSlice(period.start, period.end),
      period,
    );
  }

  restoreBackup(input: typeof BackupImport.static) {
    const { data } = input.backup;

    validateState(data);
    if (this.store.revision() !== input.revision) {
      throw conflictError(IMPORT_REVISION_CONFLICT);
    }

    return {
      counts: Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.length : Object.keys(value).length,
        ]),
      ),
      revision: input.confirm
        ? this.store.replaceBackupState(data, input.revision)
        : input.revision,
    };
  }
}
