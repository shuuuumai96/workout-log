import {
  AnalysisExportPeriodError,
  createAnalysisExport,
} from '../../shared/analysisExport.js';
import { createBackup } from '../../shared/exportFiles.js';
import type {
  Backup,
  BackupImport,
  ExportPeriod,
} from '../../shared/schemas.js';
import type { TransferRepository } from '../domain/repositories.js';
import { validateState } from '../domain/validateState.js';
import { conflictError, validationError } from '../errors.js';
import { APPLICATION_VERSION } from '../version.js';

export const IMPORT_REVISION_CONFLICT =
  '記録が更新されています。最新の記録を読み込んでから、もう一度ファイルを確認してください。';

/** バックアップ生成・復元と分析用JSON出力を扱うサービス。 */
export class TransferService {
  constructor(private readonly repository: TransferRepository) {}

  exportBackup(): typeof Backup.static {
    return createBackup(this.repository.readBackupState(), APPLICATION_VERSION);
  }

  exportAnalysis(
    period: typeof ExportPeriod.static,
  ): ReturnType<typeof createAnalysisExport> {
    try {
      return createAnalysisExport(
        this.repository.periodSlice(period.start, period.end),
        period,
      );
    } catch (error) {
      if (error instanceof AnalysisExportPeriodError) {
        throw validationError(error.message);
      }

      throw error;
    }
  }

  restoreBackup(input: typeof BackupImport.static): {
    counts: Record<string, number>;
    revision: number;
  } {
    const { data } = input.backup;
    const revision = input.confirm
      ? this.repository.replaceBackupState(
          data,
          input.revision,
          IMPORT_REVISION_CONFLICT,
        )
      : (() => {
          validateState(data);
          if (this.repository.revision() !== input.revision) {
            throw conflictError(IMPORT_REVISION_CONFLICT);
          }

          return input.revision;
        })();

    return {
      counts: Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          Array.isArray(value) ? value.length : Object.keys(value).length,
        ]),
      ),
      revision,
    };
  }
}
