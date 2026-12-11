import { Button } from 'konsta/react';
import { atom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { useRef, useState } from 'react';
import { API_PATHS } from '../../../../shared/apiPaths';
import { HTTP_STATUS } from '../../../../shared/httpStatus';
import { api, ApiError } from '../../lib/api';
import {
  BACKUP_IMPORT_BODY_LIMIT,
  BACKUP_IMPORT_TOO_LARGE,
} from '../../../../shared/exportFiles';
import {
  journalDirtyAtom,
  journalReadyAtom,
  journalRevisionAtom,
  loadJournalAtom,
} from '../../journal';

type Result = {
  counts: Record<string, number>;
  revision: number;
};

const countNames: Record<string, string> = {
  exercises: '種目',
  workouts: '記録日',
  workout_exercises: '実施種目',
  sets: 'セット',
  workout_templates: 'テンプレート',
  template_exercises: 'テンプレート種目',
  settings: '設定',
};

const importBlockAtom = atom((get) => {
  if (!get(journalReadyAtom)) {
    return '記録の読み込みが終わるとファイルを選べます。';
  }

  return get(journalDirtyAtom) ? '記録の保存が終わるまでお待ちください。' : '';
});

export function ImportPanel() {
  const store = useStore();
  const unavailableReason = useAtomValue(importBlockAtom);
  const load = useSetAtom(loadJournalAtom);
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const [pending, setPending] = useState<{
    backup: unknown;
    result: Result;
  } | null>(null);
  const disabled = busy || Boolean(unavailableReason);

  function requireImportAvailable() {
    const reason = store.get(importBlockAtom);

    if (reason) {
      throw new Error(reason);
    }
  }

  async function preview(selected: File) {
    setFile(selected);
    setPending(null);
    setReceipt('');
    setError('');
    setBusy(true);
    try {
      requireImportAvailable();

      if (selected.size > BACKUP_IMPORT_BODY_LIMIT) {
        throw new Error(BACKUP_IMPORT_TOO_LARGE);
      }

      const backup: unknown = JSON.parse(await selected.text());

      requireImportAvailable();
      const result = await api<Result>(API_PATHS.importBackup, {
        backup,
        confirm: false,
        revision: store.get(journalRevisionAtom),
      });

      setPending({ backup, result });
    } catch (e) {
      if (e instanceof ApiError && e.status === HTTP_STATUS.CONFLICT) {
        void load(true);
      }

      setError(
        e instanceof Error ? e.message : 'ファイルを読み取れませんでした。',
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!pending || busy || store.get(importBlockAtom)) {
      return;
    }

    setBusy(true);
    setError('');
    try {
      await api<Result>(API_PATHS.importBackup, {
        backup: pending.backup,
        confirm: true,
        revision: pending.result.revision,
      });

      await load(true);
      setPending(null);
      setReceipt('バックアップを復元しました。');
    } catch (e) {
      if (e instanceof ApiError && e.status === HTTP_STATUS.CONFLICT) {
        void load(true);
      }

      setPending(null);
      setError(e instanceof Error ? e.message : '取り込みに失敗しました。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="import-panel grid gap-4" aria-busy={busy}>
      <p className="m-0! text-sm text-red-700 dark:text-red-300">
        復元すると現在の全記録を置き換えます。先にバックアップを保存してください。
      </p>
      <input
        ref={picker}
        className="sr-only"
        type="file"
        aria-label="復元するファイル"
        accept=".json,application/json"
        disabled={disabled}
        onChange={(event) => {
          const selected = event.target.files?.[0];

          if (selected) {
            void preview(selected);
          }

          event.target.value = '';
        }}
      />
      <Button
        rounded
        large
        disabled={disabled}
        onClick={() => picker.current?.click()}
      >
        {busy ? '処理中…' : '復元ファイルを選ぶ'}
      </Button>
      {unavailableReason && (
        <p className="m-0! text-sm text-amber-800 dark:text-amber-300">
          {unavailableReason}
        </p>
      )}
      {file && (
        <span className="break-all text-sm text-app-ink/55">{file.name}</span>
      )}
      {error && (
        <div
          role="alert"
          className="import-error space-y-2 rounded-xl bg-red-50 dark:bg-red-950 p-3 text-sm text-red-800 dark:text-red-300"
        >
          <p className="m-0!">{error}</p>
          {file && (
            <Button
              rounded
              large
              inline
              clear
              disabled={disabled}
              onClick={() => void preview(file)}
            >
              もう一度確認
            </Button>
          )}
        </div>
      )}
      {pending && (
        <div className="import-preview grid gap-4 border-t border-app-ink/10 pt-4">
          <h3>取り込み内容の確認</h3>
          <dl className="space-y-2">
            {Object.entries(pending.result.counts).map(([name, count]) => (
              <div key={name} className="flex justify-between text-sm">
                <dt>{countNames[name] ?? name}</dt>
                <dd>{count}件</dd>
              </div>
            ))}
          </dl>
          <p className="m-0! text-sm text-app-ink/60">
            まだ保存していません。内容を確認して確定してください。
          </p>
          <Button
            rounded
            large
            disabled={disabled}
            onClick={() => void confirm()}
          >
            全データを復元
          </Button>
          <Button
            rounded
            large
            clear
            disabled={busy}
            onClick={() => {
              setPending(null);
              setFile(null);
            }}
          >
            キャンセル
          </Button>
        </div>
      )}
      {receipt && (
        <p
          role="status"
          className="m-0! rounded-xl bg-green-50 dark:bg-green-950 p-3 text-sm text-green-800 dark:text-green-300"
        >
          {receipt}
        </p>
      )}
    </div>
  );
}
