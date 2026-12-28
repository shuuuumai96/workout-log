import { atom, useAtomValue, useSetAtom } from 'jotai';
import { Button } from 'konsta/react';
import { useMemo } from 'react';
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
import { summarizeConflictDiff } from './conflictDiff';

const hasConflictAtom = atom((get) => get(journalStatusAtom) === 'conflict');

function ConflictFeedback() {
  const error = useAtomValue(journalErrorAtom);
  const review = useAtomValue(journalReviewAtom);
  const reviewConflict = useSetAtom(reviewConflictAtom);
  const resolveConflict = useSetAtom(resolveConflictAtom);
  const clearPreview = useSetAtom(clearRecordPreviewAtom);
  const diffItems = useMemo(
    () => (review ? summarizeConflictDiff(review.latest, review.proposed) : []),
    [review],
  );

  function resolve(reapply: boolean) {
    clearPreview();
    resolveConflict(reapply);
  }

  return (
    <section
      className="my-4 space-y-3 rounded-2xl bg-amber-50 p-4 text-sm text-amber-950 ring-1 ring-amber-500/20 dark:bg-amber-950/70 dark:text-amber-100"
      aria-label="保存競合の解決"
    >
      <p className="m-0 font-medium">{error}</p>
      {!review && (
        <Button rounded inline onClick={() => void reviewConflict()}>
          最新の記録と比較
        </Button>
      )}
      {review && (
        <div className="space-y-3">
          {diffItems.length > 0 ? (
            <ul className="m-0 max-h-64 list-none space-y-2 overflow-y-auto p-0">
              {diffItems.map((item) => (
                <li
                  key={item.id}
                  className="rounded-xl bg-app-panel px-3 py-2.5 text-xs text-app-ink ring-1 ring-app-ink/[0.08]"
                >
                  <div className="mb-1.5 font-semibold text-app-ink">
                    {item.title}
                  </div>
                  <div className="grid gap-1 tabular-nums">
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 text-app-ink/50">サーバー</span>
                      <span className="min-w-0 break-words">{item.server}</span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 font-semibold text-primary">
                        自分
                      </span>
                      <span className="min-w-0 break-words font-medium">
                        {item.mine}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-xs text-amber-900/80 dark:text-amber-200/80">
              変更内容に差分はありません。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button rounded inline clear onClick={() => resolve(false)}>
              サーバーの値を採用
            </Button>
            <Button rounded inline onClick={() => resolve(true)}>
              自分の変更を再適用
            </Button>
          </div>
        </div>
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
      className="alert my-4 space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300"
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
