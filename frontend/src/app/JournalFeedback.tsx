import { atom, useAtomValue, useSetAtom } from 'jotai';
import { Button } from 'konsta/react';
import { journalChanges } from '../../../shared/journalChanges';
import {
  clearJournalErrorAtom,
  clearRecordPreviewAtom,
  journalErrorAtom,
  journalReviewAtom,
  journalStatusAtom,
  resolveConflictAtom,
  retryJournalAtom,
  reviewConflictAtom,
} from '../journal';

const hasConflictAtom = atom((get) => get(journalStatusAtom) === 'conflict');

function ConflictFeedback() {
  const error = useAtomValue(journalErrorAtom);
  const review = useAtomValue(journalReviewAtom);
  const reviewConflict = useSetAtom(reviewConflictAtom);
  const resolveConflict = useSetAtom(resolveConflictAtom);
  const clearPreview = useSetAtom(clearRecordPreviewAtom);

  function resolve(reapply: boolean) {
    clearPreview();
    resolveConflict(reapply);
  }

  return (
    <section
      className="my-4 space-y-3 rounded-xl bg-amber-50 dark:bg-amber-950 p-4 text-sm"
      aria-label="保存競合の解決"
    >
      <p>{error}</p>
      <Button inline onClick={() => void reviewConflict()}>
        最新の記録と比較
      </Button>
      {review && (
        <>
          <p>再適用すると、編集した行を下書きの内容で置き換えます。</p>
          <pre className="max-h-64 overflow-auto">
            {JSON.stringify(
              journalChanges(review.latest, review.proposed),
              null,
              2,
            )}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button inline onClick={() => resolve(false)}>
              サーバーの値を採用
            </Button>
            <Button inline onClick={() => resolve(true)}>
              自分の変更を再適用
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

function JournalError() {
  const error = useAtomValue(journalErrorAtom);
  const retry = useSetAtom(retryJournalAtom);
  const clearError = useSetAtom(clearJournalErrorAtom);

  if (!error) {
    return null;
  }

  return (
    <div
      role="alert"
      className="alert my-4 space-y-3 rounded-xl bg-amber-50 dark:bg-amber-950 p-4 text-sm text-amber-900 dark:text-amber-300"
    >
      <span>{error}</span>
      <div className="actions flex flex-wrap items-center gap-2">
        <Button rounded large inline clear onClick={() => void retry()}>
          再試行
        </Button>
        <Button
          rounded
          large
          inline
          clear
          className="text-button"
          onClick={() => clearError()}
        >
          閉じる
        </Button>
      </div>
    </div>
  );
}

export function JournalFeedback() {
  const hasConflict = useAtomValue(hasConflictAtom);

  return hasConflict ? <ConflictFeedback /> : <JournalError />;
}
