import {
  BACKUP_SCHEMA_VERSION,
  type AppState,
  type Backup,
  type BackupImport,
  type ExportPeriod,
} from '../../shared/schemas.js';
import { validateState } from '../domain/validateState.js';
import { conflictError } from '../errors.js';
import { APPLICATION_VERSION } from '../version.js';
import { createAnalysisExport } from './analysisExport.js';

export const IMPORT_REVISION_CONFLICT =
  '記録が更新されています。最新の記録を読み込んでから、もう一度ファイルを確認してください。';

/** バックアップと期間エクスポートのためのリポジトリ境界。 */
export interface TransferRepository {
  revision(): number;
  readBackupState(): AppState;
  periodSlice(start?: string, end?: string): AppState;
  replaceBackupState(state: AppState, expectedRevision: number): number;
}

export interface TransferServicePort {
  exportBackup(): typeof Backup.static;
  exportAnalysis(
    period: typeof ExportPeriod.static,
  ): ReturnType<typeof createAnalysisExport>;
  restoreBackup(input: typeof BackupImport.static): {
    counts: Record<string, number>;
    revision: number;
  };
}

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
export class TransferService implements TransferServicePort {
  constructor(private readonly repository: TransferRepository) {}

  exportBackup() {
    return createBackup(this.repository.readBackupState(), APPLICATION_VERSION);
  }

  exportAnalysis(period: typeof ExportPeriod.static) {
    return createAnalysisExport(
      this.repository.periodSlice(period.start, period.end),
      period,
    );
  }

  restoreBackup(input: typeof BackupImport.static) {
    const { data } = input.backup;

    validateState(data);
    if (this.repository.revision() !== input.revision) {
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
        ? this.repository.replaceBackupState(data, input.revision)
        : input.revision,
    };
  }
}
