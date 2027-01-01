import { Button } from 'konsta/react';
import { useAtomValue } from 'jotai';
import { lazy, Suspense, useCallback, useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import { journalRevisionAtom } from '../../journal';
import {
  BACKUP_STALE_DAYS,
  evaluateBackupStatus,
  readLastBackupRecord,
  recordBackupCompleted,
} from '../../lib/backupReminder';
import {
  ANDROID_APP,
  formatConnectionSummary,
  getConnectionConfigWarning,
  isLocalStorageMode,
  readConnectionConfig,
} from '../../lib/connectionConfig';
import { ImportPanel } from './ImportPanel';
import {
  SettingsActionRow,
  SettingsIcon,
  SettingsSection,
} from './SettingsIcon';
import { useWorkoutExport } from './useWorkoutExport';

const AnalysisExportSheet = lazy(() =>
  import('./AnalysisExportSheet').then((module) => ({
    default: module.AnalysisExportSheet,
  })),
);
const ConnectionSheet = lazy(() =>
  import('./ConnectionSheet').then((module) => ({
    default: module.ConnectionSheet,
  })),
);

type ActiveSheet = 'connection' | 'analysis' | 'restore' | null;

function formatBackupShortDate(iso: string): string {
  const parsed = new Date(iso);

  if (Number.isNaN(parsed.getTime())) {
    return '';
  }

  return `${parsed.getMonth() + 1}/${parsed.getDate()}`;
}

export default function DataManagement() {
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const revision = useAtomValue(journalRevisionAtom);
  const [lastBackup, setLastBackup] = useState(() => readLastBackupRecord());
  const handleBackupExported = useCallback(() => {
    setLastBackup(recordBackupCompleted(revision));
  }, [revision]);
  const backupExport = useWorkoutExport('backup', {
    onExported: handleBackupExported,
  });

  const backupStatus = evaluateBackupStatus(lastBackup, revision);
  const backupSubLabel = backupExport.exporting
    ? '準備中…'
    : backupStatus.stale && backupStatus.daysSinceBackup !== null
      ? `${backupStatus.daysSinceBackup}日未保存`
      : backupStatus.lastExportedAt
        ? `最終 ${formatBackupShortDate(backupStatus.lastExportedAt)}`
        : undefined;

  const connectionLabel = ANDROID_APP
    ? formatConnectionSummary(readConnectionConfig())
    : '';
  const connectionWarning = ANDROID_APP ? getConnectionConfigWarning() : '';
  const localMode = isLocalStorageMode();
  const baseFooter = localMode
    ? '記録はこの端末内に保存されます。'
    : 'オフライン中の入力は端末に下書き保存されます。';
  const sectionFooter = backupStatus.stale
    ? `${baseFooter} ${BACKUP_STALE_DAYS}日以上バックアップされていません。`
    : baseFooter;

  return (
    <>
      <SettingsSection
        title="データ"
        afterList={
          (backupExport.prepared ||
            backupExport.error ||
            connectionWarning) && (
            <div className="mt-3 grid gap-2">
              {connectionWarning && (
                <p
                  role="alert"
                  className="m-0! rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
                >
                  {connectionWarning}
                </p>
              )}
              {backupExport.prepared && (
                <Button
                  rounded
                  large
                  onClick={() => void backupExport.sharePrepared()}
                >
                  {backupExport.prepared.label}
                </Button>
              )}
              {backupExport.error && (
                <p
                  role="alert"
                  className="m-0! text-sm text-red-700 dark:text-red-300"
                >
                  {backupExport.error}
                </p>
              )}
            </div>
          )
        }
        footer={sectionFooter}
      >
        {ANDROID_APP && (
          <SettingsActionRow
            title="保存先"
            after={
              <span className="max-w-44 truncate text-[15px] text-app-ink/50">
                {connectionLabel}
              </span>
            }
            icon={
              <SettingsIcon tone="blue">
                <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              </SettingsIcon>
            }
            onClick={() => setActiveSheet('connection')}
          />
        )}
        <SettingsActionRow
          title="分析用JSONを書き出す"
          icon={
            <SettingsIcon tone="indigo">
              <path d="M12 3v12" />
              <path d="m7 8 5-5 5 5" />
              <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </SettingsIcon>
          }
          onClick={() => setActiveSheet('analysis')}
        />
        <SettingsActionRow
          title="バックアップを保存"
          chevron={false}
          disabled={backupExport.exporting}
          icon={
            <SettingsIcon tone="emerald">
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </SettingsIcon>
          }
          after={
            backupSubLabel ? (
              <span
                className={`text-xs tabular-nums ${
                  backupStatus.stale && !backupExport.exporting
                    ? 'text-amber-700/80 dark:text-amber-300/80'
                    : 'text-app-ink/45'
                }`}
              >
                {backupSubLabel}
              </span>
            ) : undefined
          }
          onClick={() => void backupExport.runExport()}
        />
        <SettingsActionRow
          title="バックアップから復元"
          icon={
            <SettingsIcon tone="amber">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </SettingsIcon>
          }
          onClick={() => setActiveSheet('restore')}
        />
      </SettingsSection>

      {activeSheet === 'connection' && (
        <BottomSheet
          title="保存先"
          closeLabel="閉じる"
          onClose={() => setActiveSheet(null)}
        >
          <Suspense fallback={null}>
            <ConnectionSheet />
          </Suspense>
        </BottomSheet>
      )}

      {activeSheet === 'analysis' && (
        <BottomSheet
          title="分析用JSONを書き出す"
          closeLabel="閉じる"
          onClose={() => setActiveSheet(null)}
        >
          <Suspense fallback={null}>
            <AnalysisExportSheet />
          </Suspense>
        </BottomSheet>
      )}

      {activeSheet === 'restore' && (
        <BottomSheet
          title="バックアップから復元"
          closeLabel="閉じる"
          onClose={() => setActiveSheet(null)}
        >
          <ImportPanel />
        </BottomSheet>
      )}
    </>
  );
}
