import type { JournalPatch } from '../../../shared/journalChanges';
import { isStorageConstraintError, logClassifiedError } from '../lib/logger';
import { clearDraft, keepDraft, type StoredDraft } from './draftStorage';

const DEFAULT_DEBOUNCE_MS = 250;

export type PendingDraftTask = {
  key: string;
  changes: JournalPatch;
  mutationId: string;
  sent?: { changes: JournalPatch; mutationId: string };
};

export type DraftWriteQueue = {
  schedule: (task: PendingDraftTask) => void;
  writeImmediately: (
    task: Omit<PendingDraftTask, 'key'>,
    existingDraft?: StoredDraft,
    restored?: StoredDraft,
  ) => StoredDraft;
  flush: () => StoredDraft | undefined;
  cancel: () => void;
  clear: (stateDraft?: StoredDraft, restored?: StoredDraft) => void;
};

/** 連続入力中の下書きをデバウンス保存し、離脱・失敗・競合時に即時フラッシュするキュー。 */
export function createDraftWriteQueue(
  debounceMs = DEFAULT_DEBOUNCE_MS,
): DraftWriteQueue {
  let pendingTask: PendingDraftTask | undefined;
  let writeHandle: ReturnType<typeof setTimeout> | undefined;
  let lastWrittenDraft: StoredDraft | undefined;

  function cancel() {
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
      writeHandle = undefined;
    }

    pendingTask = undefined;
  }

  function flush(): StoredDraft | undefined {
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
      writeHandle = undefined;
    }

    if (!pendingTask) {
      return lastWrittenDraft;
    }

    const task = pendingTask;

    pendingTask = undefined;
    const written = keepDraft(
      task.changes,
      task.mutationId,
      { key: task.key, text: lastWrittenDraft?.text ?? '' },
      task.sent,
    );

    lastWrittenDraft = written;

    return written;
  }

  function schedule(task: PendingDraftTask) {
    pendingTask = task;
    if (writeHandle !== undefined) {
      clearTimeout(writeHandle);
    }

    writeHandle = setTimeout(() => {
      writeHandle = undefined;
      try {
        flush();
      } catch (error) {
        logClassifiedError(
          '下書きの遅延保存に失敗しました',
          error,
          isStorageConstraintError,
        );
      }
    }, debounceMs);
  }

  function writeImmediately(
    task: Omit<PendingDraftTask, 'key'>,
    existingDraft?: StoredDraft,
    restored?: StoredDraft,
  ): StoredDraft {
    cancel();
    const written = keepDraft(
      task.changes,
      task.mutationId,
      existingDraft,
      task.sent,
    );

    lastWrittenDraft = written;
    clearDraft(restored);

    return written;
  }

  function clear(stateDraft?: StoredDraft, restored?: StoredDraft) {
    cancel();
    clearDraft(restored);
    clearDraft(lastWrittenDraft);
    clearDraft(stateDraft);
    lastWrittenDraft = undefined;
  }

  return {
    schedule,
    writeImmediately,
    flush,
    cancel,
    clear,
  };
}
