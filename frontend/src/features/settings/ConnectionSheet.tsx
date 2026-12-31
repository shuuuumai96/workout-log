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
  type ServerConnectionTestResult,
} from '../../lib/api';
import {
  getConnectionConfigWarning,
  readConnectionConfig,
  writeConnectionConfig,
  type ConnectionConfig,
  type ConnectionMode,
} from '../../lib/connectionConfig';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
} from '../../lib/logger';
import { triggerHaptic } from '../../lib/nativeBridge';
import {
  advanceConnectionApply,
  completePrepareTransfer,
  connectionPrimaryLabel,
  createConnectionWorkflowState,
  deriveConnectionValidation,
  failConnectionTransfer,
  setWorkflowMode,
  setWorkflowServerUrl,
  toggleWorkflowCopyRecords,
} from './connectionWorkflow';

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
  const [workflow, setWorkflow] = useState(() =>
    createConnectionWorkflowState(readConnectionConfig()),
  );
  const configWarning = getConnectionConfigWarning();
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] =
    useState<ServerConnectionTestResult | null>(null);

  const hasUnsavedDrafts = dirty || readDrafts().length > 0;
  const { normalizedInput, hasChanges, urlInvalid, canApply, busy } =
    deriveConnectionValidation(workflow);
  const preparedTransfer =
    workflow.step.kind === 'confirm_overwrite' ||
    workflow.step.kind === 'committing_transfer'
      ? workflow.step.prepared
      : null;

  function selectMode(nextMode: ConnectionMode) {
    if (nextMode === workflow.mode) {
      return;
    }

    setWorkflow((current) => setWorkflowMode(current, nextMode));
    setTestResult(null);
    triggerHaptic('selection');
    if (nextMode === 'server' && !workflow.serverUrl.trim()) {
      requestAnimationFrame(() => urlInputRef.current?.focus());
    }
  }

  function updateServerUrl(nextUrl: string) {
    setWorkflow((current) => setWorkflowServerUrl(current, nextUrl));
    setTestResult(null);
  }

  async function handleTestConnection() {
    if (testing || !workflow.serverUrl.trim()) {
      return;
    }

    setTesting(true);
    setTestResult(null);
    triggerHaptic('light');
    try {
      const result = await testServerConnection(workflow.serverUrl);

      setTestResult(result);
      if (result.ok) {
        setWorkflow((current) =>
          setWorkflowServerUrl(current, result.normalizedUrl),
        );
        triggerHaptic('success');
      } else {
        triggerHaptic('warning');
      }
    } finally {
      setTesting(false);
    }
  }

  function switchConnection(targetConfig: ConnectionConfig) {
    writeConnectionConfig(targetConfig);
    resetJournalCaches();
    triggerHaptic('success');
    window.location.reload();
  }

  async function handleApply() {
    const action = advanceConnectionApply(workflow, hasUnsavedDrafts);

    if (action.kind === 'noop') {
      return;
    }

    if (action.kind === 'require_draft_confirmation') {
      setWorkflow(action.nextState);
      triggerHaptic('warning');

      return;
    }

    if (action.kind === 'switch_immediately') {
      try {
        switchConnection(action.targetConfig);
      } catch (error) {
        logClassifiedError(
          '保存先の切り替えに失敗しました',
          error,
          (cause) =>
            isExpectedRequestError(cause) || isStorageConstraintError(cause),
        );
        setWorkflow((current) =>
          failConnectionTransfer(
            current,
            error instanceof Error
              ? error.message
              : '保存先設定の保存に失敗しました。',
          ),
        );
        triggerHaptic('warning');
      }

      return;
    }

    setWorkflow(action.nextState);
    try {
      if (action.kind === 'prepare_transfer') {
        const preview = await prepareConnectionTransfer(
          action.sourceConfig,
          action.targetConfig,
        );

        setWorkflow((current) => completePrepareTransfer(current, preview));
        triggerHaptic('light');

        return;
      }

      await commitConnectionTransfer(action.targetConfig, action.prepared);
      switchConnection(action.targetConfig);
    } catch (error) {
      logClassifiedError(
        '保存先の切り替えに失敗しました',
        error,
        (cause) =>
          isExpectedRequestError(cause) || isStorageConstraintError(cause),
      );
      setWorkflow((current) =>
        failConnectionTransfer(
          current,
          error instanceof Error
            ? error.message
            : 'データのコピーに失敗しました。接続状態を確認してください。',
        ),
      );
      triggerHaptic('warning');
    }
  }

  return (
    <div className="grid gap-4">
      {configWarning && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
        >
          {configWarning}
        </div>
      )}
      <div
        role="radiogroup"
        aria-label="データの保存先"
        className="overflow-hidden rounded-2xl bg-app-panel divide-y divide-app-ink/10"
      >
        {MODE_OPTIONS.map((option) => {
          const selected = workflow.mode === option.value;

          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={busy}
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

      {workflow.mode === 'server' && (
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
                  disabled={busy}
                  placeholder="https://my-host.ts.net:8443"
                  className="mt-0! w-full! border-0! bg-transparent! p-0! text-[15px]! text-app-ink! placeholder:text-app-ink/35 focus:ring-0!"
                  value={workflow.serverUrl}
                  onChange={(event) => updateServerUrl(event.target.value)}
                />
                {workflow.serverUrl && !busy && (
                  <button
                    type="button"
                    aria-label="URLをクリア"
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-app-ink/12 text-app-ink/65 active:bg-app-ink/20"
                    onClick={() => updateServerUrl('')}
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
              disabled={testing || busy || !normalizedInput}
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
              checked={workflow.copyRecords}
              disabled={busy}
              onChange={() => {
                setWorkflow((current) => toggleWorkflowCopyRecords(current));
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

      {workflow.step.kind === 'confirm_draft_discard' && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
        >
          未保存の下書きがあります。切り替えると現在の画面が再読み込みされます。
        </div>
      )}

      {workflow.error && (
        <p
          role="alert"
          className="m-0! px-1 text-xs leading-relaxed text-red-700 dark:text-red-300"
        >
          {workflow.error}
        </p>
      )}

      {hasChanges && (
        <Button
          rounded
          large
          disabled={!canApply || busy}
          onClick={() => void handleApply()}
        >
          {connectionPrimaryLabel(workflow)}
        </Button>
      )}
    </div>
  );
}
