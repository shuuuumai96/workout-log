import { BlockFooter, BlockTitle, Button, List, ListItem } from 'konsta/react';
import { useState } from 'react';
import { EXPORT_FILES, type ExportKind } from '../../../../shared/exportFiles';
import { BottomSheet } from '../../components/BottomSheet';
import {
  ANDROID_APP,
  formatConnectionSummary,
  isLocalStorageMode,
  readConnectionConfig,
} from '../../lib/connectionConfig';
import {
  isExpectedRequestError,
  isExpectedRuntimeConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import {
  exportWorkoutFile,
  type PreparedExport,
} from '../../lib/platformExport';
import { ConnectionSheet } from './ConnectionSheet';
import { ImportPanel } from './ImportPanel';
import {
  SETTINGS_ITEM_PROPS,
  SETTINGS_LIST_CLASS,
  SETTINGS_TITLE_CLASS,
  SettingsIcon,
} from './SettingsIcon';

type ActiveSheet = 'connection' | 'analysis' | 'restore' | null;

const ABORT_ERROR_NAME = 'AbortError';
const EXPORT_ERROR_MESSAGE = 'ファイルを書き出せませんでした。';
const SHARE_FILE_ERROR_MESSAGE = 'ファイルを共有できませんでした。';
const SHARE_TEXT_ERROR_MESSAGE = '分析用JSONを共有できませんでした。';

export default function DataManagement() {
  const [activeSheet, setActiveSheet] = useState<ActiveSheet>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [exportingKind, setExportingKind] = useState<ExportKind | null>(null);
  const [exportError, setExportError] = useState<{
    kind: ExportKind;
    message: string;
  } | null>(null);
  const [preparedExport, setPreparedExport] = useState<PreparedExport | null>(
    null,
  );
  const exporting = exportingKind !== null;

  async function exportFile(targetKind: ExportKind) {
    setExportingKind(targetKind);
    setExportError(null);
    setPreparedExport(null);
    try {
      const prepared = await exportWorkoutFile(targetKind, {
        start: start || undefined,
        end: end || undefined,
      });

      if (prepared) {
        setPreparedExport(prepared);
      }
    } catch (error) {
      logClassifiedError(
        'ファイルの書き出しに失敗しました',
        error,
        isExpectedRequestError,
      );
      setExportError({ kind: targetKind, message: EXPORT_ERROR_MESSAGE });
    } finally {
      setExportingKind(null);
    }
  }

  async function sharePreparedExport(prepared: PreparedExport) {
    setExportError(null);
    try {
      await navigator.share(prepared.data);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === ABORT_ERROR_NAME)) {
        logClassifiedError(
          '書き出しファイルの共有に失敗しました',
          error,
          isExpectedRuntimeConstraintError,
        );
        setExportError({
          kind: prepared.kind,
          message: prepared.data.files
            ? SHARE_FILE_ERROR_MESSAGE
            : SHARE_TEXT_ERROR_MESSAGE,
        });
      }
    }
  }

  const invalidPeriod = Boolean(start && end && start > end);
  const shareButton = preparedExport && (
    <Button
      rounded
      large
      onClick={() => void sharePreparedExport(preparedExport)}
    >
      {preparedExport.label}
    </Button>
  );
  const exportAlert = exportError && (
    <p role="alert" className="m-0! text-sm text-red-700 dark:text-red-300">
      {exportError.message}
    </p>
  );

  const connectionLabel = ANDROID_APP
    ? formatConnectionSummary(readConnectionConfig())
    : '';
  const localMode = isLocalStorageMode();

  return (
    <>
      <BlockTitle className={SETTINGS_TITLE_CLASS}>データ</BlockTitle>
      <List strong inset className={SETTINGS_LIST_CLASS}>
        {ANDROID_APP && (
          <ListItem
            {...SETTINGS_ITEM_PROPS}
            link
            linkComponent="button"
            contentClassName="w-full text-left"
            linkProps={{ type: 'button' }}
            title="保存先"
            after={
              <span className="max-w-44 truncate text-[15px] text-app-ink/50">
                {connectionLabel}
              </span>
            }
            media={
              <SettingsIcon tone="blue">
                <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
              </SettingsIcon>
            }
            onClick={() => setActiveSheet('connection')}
          />
        )}
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          link
          linkComponent="button"
          contentClassName="w-full text-left"
          linkProps={{ type: 'button' }}
          title="分析用JSONを書き出す"
          media={
            <SettingsIcon tone="indigo">
              <path d="M12 3v12" />
              <path d="m7 8 5-5 5 5" />
              <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </SettingsIcon>
          }
          onClick={() => setActiveSheet('analysis')}
        />
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          link
          linkComponent="button"
          chevron={false}
          contentClassName="w-full text-left"
          linkProps={{ type: 'button', disabled: exporting }}
          title="バックアップを保存"
          media={
            <SettingsIcon tone="emerald">
              <path d="M12 3v12" />
              <path d="m7 10 5 5 5-5" />
              <path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </SettingsIcon>
          }
          after={
            exportingKind === 'backup' ? (
              <span className="text-sm text-app-ink/50">準備中…</span>
            ) : undefined
          }
          onClick={() => void exportFile('backup')}
        />
        <ListItem
          {...SETTINGS_ITEM_PROPS}
          link
          linkComponent="button"
          contentClassName="w-full text-left"
          linkProps={{ type: 'button' }}
          title="バックアップから復元"
          media={
            <SettingsIcon tone="amber">
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </SettingsIcon>
          }
          onClick={() => setActiveSheet('restore')}
        />
      </List>
      {(preparedExport?.kind === 'backup' ||
        exportError?.kind === 'backup') && (
        <div className="mt-3 grid gap-2">
          {preparedExport?.kind === 'backup' && shareButton}
          {exportError?.kind === 'backup' && exportAlert}
        </div>
      )}
      <BlockFooter className="px-4! mt-2! mb-0! text-xs! leading-relaxed text-app-ink/50!">
        {localMode
          ? '記録はこの端末内に保存されます。'
          : 'オフライン中の入力は端末に下書き保存されます。'}
      </BlockFooter>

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
          <div className="grid gap-4">
            <div className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10">
              <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
                <span className="shrink-0">開始日</span>
                <input
                  type="date"
                  className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
                  value={start}
                  disabled={exporting}
                  onChange={(event) => {
                    setStart(event.target.value);
                    setPreparedExport((current) =>
                      current && !EXPORT_FILES[current.kind].period
                        ? current
                        : null,
                    );
                  }}
                />
              </label>
              <label className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-[15px] text-app-ink">
                <span className="shrink-0">終了日</span>
                <input
                  type="date"
                  className="mt-0! w-auto! border-0! bg-transparent! px-0! py-1! text-right! text-[15px]! text-app-ink/75! focus:ring-0!"
                  value={end}
                  disabled={exporting}
                  onChange={(event) => {
                    setEnd(event.target.value);
                    setPreparedExport((current) =>
                      current && !EXPORT_FILES[current.kind].period
                        ? current
                        : null,
                    );
                  }}
                />
              </label>
            </div>
            <p className="m-0! px-1 text-xs text-app-ink/50">
              未指定の場合は全期間が対象になります。
            </p>
            {invalidPeriod && (
              <p
                role="alert"
                className="m-0! px-1 text-sm text-red-700 dark:text-red-300"
              >
                終了日は開始日以降を選んでください。
              </p>
            )}
            <Button
              rounded
              large
              disabled={invalidPeriod || exporting}
              onClick={() => void exportFile('analysis')}
            >
              {exportingKind === 'analysis'
                ? '準備中…'
                : '分析用JSONを書き出す'}
            </Button>
            {preparedExport?.kind === 'analysis' && shareButton}
            {exportError?.kind === 'analysis' && exportAlert}
          </div>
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
