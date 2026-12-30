const BACKUP_REMINDER_KEY = 'workout-log-last-backup-v1';
const MS_PER_DAY = 86_400_000;

/** 未バックアップの控えめな案内を出す経過日数のしきい値。 */
export const BACKUP_STALE_DAYS = 30;

export type BackupRecord = {
  exportedAt: string;
  revision: number;
};

export type BackupStatus = {
  lastExportedAt: string | null;
  daysSinceBackup: number | null;
  hasUnsavedChanges: boolean;
  stale: boolean;
};

function readRawStorage(storage?: Storage): string | null {
  try {
    const target = storage ?? globalThis.localStorage;

    return target?.getItem(BACKUP_REMINDER_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeRawStorage(value: string, storage?: Storage): void {
  try {
    const target = storage ?? globalThis.localStorage;

    target?.setItem(BACKUP_REMINDER_KEY, value);
  } catch {
    // プライベートモード等で localStorage が使えない場合は黙って無視する
  }
}

/** 最後に JSON バックアップを保存した記録を読み取る。 */
export function readLastBackupRecord(storage?: Storage): BackupRecord | null {
  const raw = readRawStorage(storage);

  if (!raw) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'exportedAt' in parsed &&
      'revision' in parsed &&
      typeof parsed.exportedAt === 'string' &&
      typeof parsed.revision === 'number' &&
      Number.isFinite(parsed.revision)
    ) {
      return {
        exportedAt: parsed.exportedAt,
        revision: parsed.revision,
      };
    }
  } catch {
    // 破損した値は未記録扱いとする
  }

  return null;
}

/** JSON バックアップの保存完了を記録する。 */
export function recordBackupCompleted(
  revision: number,
  now: Date = new Date(),
  storage?: Storage,
): BackupRecord {
  const record: BackupRecord = {
    exportedAt: now.toISOString(),
    revision,
  };

  writeRawStorage(JSON.stringify(record), storage);

  return record;
}

/**
 * 現在のリビジョンと最終バックアップ記録から、バックアップの鮮度を純粋に判定する。
 * 30日以上経過しており未退避の変更があるときのみ `stale: true` を返す。
 */
export function evaluateBackupStatus(
  record: BackupRecord | null,
  currentRevision: number,
  now: Date = new Date(),
): BackupStatus {
  if (!record) {
    return {
      lastExportedAt: null,
      daysSinceBackup: null,
      hasUnsavedChanges: currentRevision > 0,
      stale: false,
    };
  }

  const exportedTime = Date.parse(record.exportedAt);

  if (Number.isNaN(exportedTime)) {
    return {
      lastExportedAt: null,
      daysSinceBackup: null,
      hasUnsavedChanges: currentRevision > 0,
      stale: false,
    };
  }

  const daysSinceBackup = Math.max(
    0,
    Math.floor((now.getTime() - exportedTime) / MS_PER_DAY),
  );
  const hasUnsavedChanges = currentRevision > record.revision;

  return {
    lastExportedAt: record.exportedAt,
    daysSinceBackup,
    hasUnsavedChanges,
    stale: hasUnsavedChanges && daysSinceBackup >= BACKUP_STALE_DAYS,
  };
}
