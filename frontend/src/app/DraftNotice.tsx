import { Button } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useMemo, useReducer, useState } from 'react';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { isStorageConstraintError, logClassifiedError } from '../lib/logger';
import {
  clearDraft,
  journalDirtyAtom,
  journalReadyAtom,
  readDrafts,
  resumeDraftAtom,
} from '../journal';

const STORAGE_EVENT = 'storage';

function availableDrafts() {
  try {
    return readDrafts();
  } catch (error) {
    logClassifiedError(
      '端末内の下書き一覧の読み出しに失敗しました',
      error,
      isStorageConstraintError,
    );

    return [];
  }
}

export function DraftNotice() {
  const ready = useAtomValue(journalReadyAtom);
  const dirty = useAtomValue(journalDirtyAtom);
  const resumeDraft = useSetAtom(resumeDraftAtom);
  const [selectedKey, setSelectedKey] = useState('');
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [version, refreshDrafts] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    window.addEventListener(STORAGE_EVENT, refreshDrafts);

    return () => window.removeEventListener(STORAGE_EVENT, refreshDrafts);
  }, [refreshDrafts]);

  const drafts = useMemo(() => {
    if (!ready || dirty) {
      return [];
    }

    void version;

    return availableDrafts();
  }, [ready, dirty, version]);

  if (!ready || dirty) {
    return null;
  }

  const draft = drafts.find(({ key }) => key === selectedKey) ?? drafts[0];

  if (!draft) {
    return null;
  }

  return (
    <div className="draft-notice my-4 space-y-3 rounded-xl bg-amber-50 dark:bg-amber-950 p-4 text-sm text-amber-900 dark:text-amber-300">
      <strong>保存していない入力があります</strong>
      <p>この端末に残っている下書きを再開できます。</p>
      {drafts.length > 1 && (
        <label className="flex items-center gap-2">
          下書き
          <select
            value={draft.key}
            onChange={(event) => setSelectedKey(event.target.value)}
          >
            {drafts.map(({ key }, index) => (
              <option key={key} value={key}>
                {index + 1} 件目{index === 0 ? '（最新）' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="actions flex flex-wrap items-center gap-2">
        <Button
          rounded
          large
          inline
          clear
          onClick={() => {
            void Promise.resolve(resumeDraft(draft)).finally(refreshDrafts);
          }}
        >
          下書きを再開
        </Button>
        <Button
          rounded
          large
          inline
          clear
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([draft.text], { type: 'application/json' }),
            );
            const link = document.createElement('a');

            link.href = url;
            link.download = 'workout-draft.json';
            link.click();
            URL.revokeObjectURL(url);
          }}
        >
          下書きをファイルに保存
        </Button>
        <Button
          rounded
          large
          inline
          clear
          className="text-button"
          onClick={() => setConfirmingDiscard(true)}
        >
          破棄
        </Button>
      </div>
      {confirmingDiscard && (
        <ConfirmSheet
          title="下書きを破棄"
          message="端末に残った未保存の下書きを破棄します。"
          confirmLabel="破棄する"
          onConfirm={() => {
            clearDraft(draft);
            refreshDrafts();
          }}
          onClose={() => setConfirmingDiscard(false)}
        />
      )}
    </div>
  );
}
