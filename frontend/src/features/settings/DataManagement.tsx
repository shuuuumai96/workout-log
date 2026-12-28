import { Button } from 'konsta/react';
import { useState } from 'react';
import { BottomSheet } from '../../components/BottomSheet';
import {
  ANDROID_APP,
  formatConnectionSummary,
  isLocalStorageMode,
  readConnectionConfig,
} from '../../lib/connectionConfig';
import { AnalysisExportSheet } from './AnalysisExportSheet';
import { ConnectionSheet } from './ConnectionSheet';
import { ImportPanel } from './ImportPanel';
import {
  SettingsActionRow,
  SettingsIcon,
  SettingsSection,
} from './SettingsIcon';
import { useWorkoutExport } from './useWorkoutExport';

type ActiveSheet = 'connection' | 'analysis' | 'restore' | null;

export default function DataManagement() {
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const backupExport = useWorkoutExport('backup');

  const connectionLabel = ANDROID_APP
    ? formatConnectionSummary(readConnectionConfig())
    : '';
  const localMode = isLocalStorageMode();

  return (
    <>
      <SettingsSection
        title="データ"
        afterList={
          (backupExport.prepared || backupExport.error) && (
            <div className="mt-3 grid gap-2">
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
        footer={
          localMode
            ? '記録はこの端末内に保存されます。'
            : 'オフライン中の入力は端末に下書き保存されます。'
        }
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
            backupExport.exporting ? (
              <span className="text-sm text-app-ink/50">準備中…</span>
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
          <ConnectionSheet />
        </BottomSheet>
      )}

      {activeSheet === 'analysis' && (
        <BottomSheet
          title="分析用JSONを書き出す"
          closeLabel="閉じる"
          onClose={() => setActiveSheet(null)}
        >
          <AnalysisExportSheet />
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
