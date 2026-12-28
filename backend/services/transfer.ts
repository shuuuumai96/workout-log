import { createAnalysisExport } from '../../shared/analysisExport.js';
import { createBackup } from '../../shared/exportFiles.js';
import type { Backup, BackupImport } from '../../shared/schemas.js';
import { ValidatedAppState } from '../domain/collections/ValidatedAppState.js';
import type { TransferRepository } from '../domain/repositories.js';
import type { DateRange } from '../domain/values/DateRange.js';
import { Revision } from '../domain/values/Revision.js';
import { APPLICATION_VERSION } from '../version.js';

export const IMPORT_REVISION_CONFLICT =
  '記録が更新されています。最新の記録を読み込んでから、もう一度ファイルを確認してください。';

/** バックアップ生成・復元と分析用JSON出力を扱うサービス。 */
export class TransferService {
  constructor(private readonly repository: TransferRepository) {}

  exportBackup(): typeof Backup.static {
    return createBackup(this.repository.readBackupState(), APPLICATION_VERSION);
  }

  exportAnalysis(range: DateRange): ReturnType<typeof createAnalysisExport> {
    return createAnalysisExport(
      this.repository.periodSlice(range),
      range.toPlain(),
    );
  }

  restoreBackup(input: typeof BackupImport.static): {
    counts: Record<string, number>;
    revision: number;
  } {
    const validated = ValidatedAppState.fromRaw(input.backup.data);
    const expectedRevision = new Revision(input.revision);
    const revision = input.confirm
      ? this.repository.replaceBackupState(
          validated,
          expectedRevision,
          IMPORT_REVISION_CONFLICT,
        )
      : (() => {
          this.repository
            .revision()
            .assertMatches(expectedRevision, IMPORT_REVISION_CONFLICT);

          return expectedRevision;
        })();

    return {
      counts: validated.counts(),
      revision: revision.value,
    };
  }
}
