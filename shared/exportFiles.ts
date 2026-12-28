import { BACKUP_SCHEMA_VERSION } from './domain.js';
import type { AppState, Backup } from './schemas.js';

export type ExportKind = 'analysis' | 'backup';

export const BACKUP_IMPORT_BODY_LIMIT = 32 * 1024 * 1024;

export const BACKUP_IMPORT_TOO_LARGE =
  'Web版で復元できるJSONの上限（32 MiB）を超えています。SQLiteバックアップからの復旧手順を確認してください。';

export const EXPORT_FILES = {
  analysis: {
    path: 'analysis.json',
    filename: 'workout-analysis.json',
    period: true,
  },
  backup: {
    path: 'backup.json',
    filename: 'workout-backup.json',
    period: false,
  },
} satisfies Record<
  ExportKind,
  { path: string; filename: string; period: boolean }
>;

/** 全データとメタデータをまとめたバックアップJSONペイロードを生成する。 */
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
