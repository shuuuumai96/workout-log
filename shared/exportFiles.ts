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
