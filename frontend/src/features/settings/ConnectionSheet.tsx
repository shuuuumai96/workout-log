import { useAtomValue } from 'jotai';
import { Button, Toggle } from 'konsta/react';
import { useId, useRef, useState } from 'react';
import {
  journalDirtyAtom,
  readDrafts,
  resetJournalCaches,
} from '../../journal';
import {
  commitConnectionTransfer,
  prepareConnectionTransfer,
  testServerConnection,
  type PreparedConnectionTransfer,
  type ServerConnectionTestResult,
} from '../../lib/api';
import {
  normalizeServerUrl,
  readConnectionConfig,
  writeConnectionConfig,
  type ConnectionConfig,
  type ConnectionMode,
} from '../../lib/connectionConfig';
import { triggerHaptic } from '../../lib/nativeBridge';

type ModeOption = {
  value: ConnectionMode;
  title: string;
  description: string;
};

const MODE_OPTIONS: readonly ModeOption[] = [
  {
    value: 'local',
    title: 'この端末のみ',
    description: 'オフラインで完結し、記録を端末内に保存',
  },
  {
    value: 'server',
    title: 'サーバーに接続',
    description: '自分のサーバーと同期して複数端末で共有',
  },
];

function CheckMark({ visible }: { visible: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`size-5 shrink-0 text-primary transition-opacity duration-150 ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <path d="M5 12.5 10 17.5 19 7" />
    </svg>
  );
}

export function ConnectionSheet() {
  const dirty = useAtomValue(journalDirtyAtom);
  const urlInputId = useId();
  const urlInputRef = useRef<HTMLInputElement>(null);
  const [savedConfig] = useState(readConnectionConfig);
  const [mode, setMode] = useState<ConnectionMode>(savedConfig.mode);
  const [serverUrl, setServerUrl] = useState(savedConfig.serverUrl);
  const [copyRecords, setCopyRecords] = useState(false);
  const [testing, setTesting] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [confirmingDraftDiscard, setConfirmingDraftDiscard] = useState(false);
  const [transferError, setTransferError] = useState('');
  const [preparedTransfer, setPreparedTransfer] =
    useState<PreparedConnectionTransfer | null>(null);
  const [testResult, setTestResult] =
    useState<ServerConnectionTestResult | null>(null);

  const normalizedInput = normalizeServerUrl(serverUrl);
  const hasUnsavedDrafts = dirty || readDrafts().length > 0;
  const hasChanges =
    mode !== savedConfig.mode ||
    (mode === 'server' && normalizedInput !== savedConfig.serverUrl);
  const urlInvalid =
    mode === 'server' && serverUrl.trim().length > 0 && !normalizedInput;
  const canApply = hasChanges && (mode === 'local' || Boolean(normalizedInput));
  const targetConfig: ConnectionConfig = {
    mode,
    serverUrl: normalizedInput ?? serverUrl,
  };

  function resetPendingState() {
    setConfirmingDraftDiscard(false);
    setPreparedTransfer(null);
    setTransferError('');
  }

  function selectMode(nextMode: ConnectionMode) {
    if (nextMode === mode) {
      return;
    }

    setMode(nextMode);
    setTestResult(null);
    resetPendingState();
    triggerHaptic('selection');
    if (nextMode === 'server' && !serverUrl.trim()) {
      requestAnimationFrame(() => urlInputRef.current?.focus());
    }
  }

  async function handleTestConnection() {
    if (testing || !serverUrl.trim()) {
      return;
    }

    setTesting(true);
    setTestResult(null);
    triggerHaptic('light');
    try {
      const result = await testServerConnection(serverUrl);

      setTestResult(result);
      if (result.ok) {
        setServerUrl(result.normalizedUrl);
        triggerHaptic('success');
      } else {
        triggerHaptic('warning');
      }
    } finally {
      setTesting(false);
    }
  }

  function switchConnection() {
    writeConnectionConfig(targetConfig);
    resetJournalCaches();
    triggerHaptic('success');
    window.location.reload();
  }

  async function handleApply() {
    if (!canApply || transferring) {
      return;
    }

    if (hasUnsavedDrafts && !confirmingDraftDiscard) {
      setConfirmingDraftDiscard(true);
      triggerHaptic('warning');

      return;
    }

    if (!copyRecords) {
      switchConnection();

      return;
    }

    setTransferring(true);
    setTransferError('');
    try {
      if (!preparedTransfer) {
        const preview = await prepareConnectionTransfer(
          savedConfig,
          targetConfig,
        );

        setPreparedTransfer(preview);
        triggerHaptic('light');

        return;
      }

      await commitConnectionTransfer(targetConfig, preparedTransfer);
      switchConnection();
    } catch (error) {
      setPreparedTransfer(null);
      setTransferError(
        error instanceof Error
          ? error.message
          : 'データのコピーに失敗しました。接続状態を確認してください。',
      );
      triggerHaptic('warning');
    } finally {
      setTransferring(false);
    }
  }

  const primaryLabel = transferring
    ? preparedTransfer
      ? 'コピーして切り替え中…'
      : 'データを確認中…'
    : confirmingDraftDiscard && !copyRecords
      ? '切り替えて再読み込み'
      : copyRecords
        ? preparedTransfer
          ? '上書きして切り替え'
          : 'コピー内容を確認'
        : mode === 'local'
          ? 'この端末のみに切り替え'
          : 'このサーバーに接続';

  return (
    <div className="grid gap-4">
      <div
        role="radiogroup"
        aria-label="データの保存先"
        className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10"
      >
        {MODE_OPTIONS.map((option) => {
          const selected = mode === option.value;

          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={transferring}
              className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left active:scale-100! active:bg-app-ink/5"
              onClick={() => selectMode(option.value)}
            >
              <span className="grid gap-0.5">
                <span className="text-[15px] font-medium text-app-ink">
                  {option.title}
                </span>
                <span className="text-xs text-app-ink/55">
                  {option.description}
                </span>
              </span>
              <CheckMark visible={selected} />
            </button>
          );
        })}
      </div>

      {mode === 'server' && (
        <div className="grid gap-2">
          <div className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10">
            <div className="px-4 py-3">
              <label
                htmlFor={urlInputId}
                className="text-xs font-medium text-app-ink/55"
              >
                サーバーURL
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  ref={urlInputRef}
                  id={urlInputId}
                  type="url"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={transferring}
                  placeholder="https://my-host.ts.net:8443"
                  className="mt-0! w-full! border-0! bg-transparent! p-0! text-[15px]! text-app-ink! placeholder:text-app-ink/35 focus:ring-0!"
                  value={serverUrl}
                  onChange={(event) => {
                    setServerUrl(event.target.value);
                    setTestResult(null);
                    resetPendingState();
                  }}
                />
                {serverUrl && !transferring && (
                  <button
                    type="button"
                    aria-label="URLをクリア"
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-app-ink/12 text-app-ink/65 active:bg-app-ink/20"
                    onClick={() => {
                      setServerUrl('');
                      setTestResult(null);
                      resetPendingState();
                    }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      className="size-3.5"
                      aria-hidden="true"
                    >
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              disabled={testing || transferring || !normalizedInput}
              className="flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[15px] font-medium text-primary active:scale-100! active:bg-app-ink/5 disabled:text-app-ink/30"
              onClick={() => void handleTestConnection()}
            >
              <span>{testing ? '接続を確認中…' : '接続を確認'}</span>
              {testResult?.ok && (
                <span
                  role="status"
                  className="text-xs font-medium tabular-nums text-emerald-700 dark:text-emerald-400"
                >
                  接続OK · {testResult.latencyMs}ms
                </span>
              )}
            </button>
          </div>

          {urlInvalid && (
            <p
              role="alert"
              className="m-0! px-1 text-xs text-red-700 dark:text-red-300"
            >
              http:// または https:// から始まるURLを入力してください。
            </p>
          )}
          {testResult && !testResult.ok && (
            <p
              role="alert"
              className="m-0! px-1 text-xs leading-relaxed text-red-700 dark:text-red-300"
            >
              {testResult.message}
            </p>
          )}
        </div>
      )}

      {canApply && (
        <div className="overflow-hidden rounded-2xl bg-app-panel">
          <label className="m-0! flex min-h-14 cursor-pointer items-center justify-between gap-3 px-4 py-3">
            <span className="grid gap-0.5">
              <span className="text-[15px] font-medium text-app-ink">
                今の記録をコピーして移行
              </span>
              <span className="text-xs text-app-ink/55">
                切り替え先のデータを現在の記録で上書き
              </span>
            </span>
            <Toggle
              checked={copyRecords}
              disabled={transferring}
              onChange={() => {
                setCopyRecords((current) => !current);
                resetPendingState();
                triggerHaptic('selection');
              }}
            />
          </label>
        </div>
      )}

      {preparedTransfer && (
        <div
          role="status"
          className="rounded-2xl bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
        >
          現在の記録（{preparedTransfer.counts.workouts}日・
          {preparedTransfer.counts.exercises}種目・
          {preparedTransfer.counts.sets}
          セット）で切り替え先を上書きします。よろしければ下のボタンを押してください。
        </div>
      )}

      {confirmingDraftDiscard && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
        >
          未保存の下書きがあります。切り替えると現在の画面が再読み込みされます。
        </div>
      )}

      {transferError && (
        <p
          role="alert"
          className="m-0! px-1 text-xs leading-relaxed text-red-700 dark:text-red-300"
        >
          {transferError}
        </p>
      )}

      {hasChanges && (
        <Button
          rounded
          large
          disabled={!canApply || transferring}
          onClick={() => void handleApply()}
        >
          {primaryLabel}
        </Button>
      )}
    </div>
  );
}
