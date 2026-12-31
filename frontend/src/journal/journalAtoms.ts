import { atom } from 'jotai/vanilla';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import {
  hasJournalChanges,
  journalChanges,
} from '../../../shared/journalChanges';
import { markChangedExerciseSets } from '../../../shared/recordContent';
import type {
  AppState,
  RecordCollection,
  SetData,
} from '../../../shared/schemas';
import { draftState } from '../../../shared/state';
import { ApiError } from '../lib/api';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
} from '../lib/logger';
import type { StoredDraft } from './draftStorage';
import { loadJournalAtom } from './journalBootstrapAtoms';
import {
  currentData,
  draftWriteQueue,
  errorMessage,
  journalAtom,
  journalDataAtom,
  type Journal,
} from './journalCoreAtoms';
import { saveMutationBatch } from './journalPersistence';
import {
  commitSavedEditAtom,
  finishEdit,
  queueEdit,
} from './journalTransitions';
import { findRow, replaceRow, withRowEdit } from './setEdits';
import type { UpdateJournal } from './types';

/**
 * 既存1行（セット数値やメモ等）の高速な差分更新。
 * 全コレクション比較を避けつつ、先行送信と同じ `mutationId` を再利用して
 * サーバー側の冪等キャッシュに弾かれないよう送信中だけ新しい ID を採番する。
 */
function replaceExistingRow<K extends RecordCollection>(
  state: Journal,
  collection: K,
  value: AppState[K][number],
) {
  const previous = currentData(state);
  const next = replaceRow(previous, collection, value);

  if (!state.saved || !next) {
    return undefined;
  }

  const changes = withRowEdit(
    state.edit?.changes,
    collection,
    findRow(state.saved.data, collection, value.id),
    value,
  );
  const nextMutationId =
    state.sending && state.edit?.mutationId === state.sending.mutationId
      ? crypto.randomUUID()
      : state.edit?.mutationId;

  return {
    previous,
    next,
    journal: queueEdit(state, {
      data: next,
      changes,
      mutationId: nextMutationId,
    }),
  };
}

export const clearJournalErrorAtom = atom(null, (_get, set) => {
  set(journalAtom, (state) => ({ ...state, error: '' }));
});

/**
 * `draftState` 上でアプリ状態を変更し、種目属性の変更に伴う過去セットの再判定も同時に適用する。
 */
export const updateJournalAtom = atom(
  null,
  (get, set, change: Parameters<UpdateJournal>[0]) => {
    const previous = get(journalDataAtom);
    const data = draftState(previous, (draft) => {
      change(draft);
      markChangedExerciseSets(previous, draft);
    });

    set(replaceRecordAtom, data);
  },
);

export const replaceRecordAtom = atom(null, (get, set, data: AppState) => {
  const state = get(journalAtom);

  if (!state.saved) {
    return;
  }

  const changes = journalChanges(currentData(state), data);

  if (hasJournalChanges(changes)) {
    const pending = state.edit
      ? journalChanges(state.saved.data, data)
      : changes;
    const nextMutationId =
      state.sending && state.edit?.mutationId === state.sending.mutationId
        ? crypto.randomUUID()
        : state.edit?.mutationId;

    set(
      journalAtom,
      queueEdit(state, {
        data,
        changes: pending,
        mutationId: nextMutationId,
      }),
    );
  }
});

export const replaceExistingSetAtom = atom(null, (get, set, value: SetData) => {
  const updated = replaceExistingRow(get(journalAtom), 'sets', value);

  if (!updated) {
    return undefined;
  }

  set(journalAtom, updated.journal);

  return { previous: updated.previous, next: updated.next };
});

export const replaceExistingWorkoutAtom = atom(
  null,
  (get, set, value: AppState['workouts'][number]) => {
    const updated = replaceExistingRow(get(journalAtom), 'workouts', value);

    if (!updated) {
      return undefined;
    }

    set(journalAtom, updated.journal);

    return { previous: updated.previous, next: updated.next };
  },
);

/**
 * 未保存の差分をサーバーへ送信する。
 * 送信中に追加編集が入った場合（`current.edit !== edit`）は、今回確定した `saved` 基準で
 * 差分を再計算し新しい `mutationId` で次の保存サイクルへ引き継ぐ。
 */
export const saveJournalAtom = atom(null, async (get, set) => {
  const start = get(journalAtom);
  const { edit } = start;

  if (!edit || start.sending || start.failure === 'conflict') {
    return;
  }

  set(journalAtom, { ...start, sending: edit, failure: undefined });
  let revision: number;

  try {
    revision = await saveMutationBatch(edit.mutationId, edit.changes);
  } catch (error) {
    logClassifiedError(
      '記録の保存に失敗しました',
      error,
      isExpectedRequestError,
    );
    let flushedDraft: StoredDraft | undefined;

    try {
      flushedDraft = draftWriteQueue.flush();
    } catch (draftError) {
      logClassifiedError(
        '送信失敗時の下書き退避に失敗しました',
        draftError,
        isStorageConstraintError,
      );
    }

    const failure =
      error instanceof ApiError && error.status === HTTP_STATUS.CONFLICT
        ? 'conflict'
        : navigator.onLine
          ? 'saveFailed'
          : 'offline';

    set(journalAtom, (current) => ({
      ...current,
      draft: flushedDraft ?? current.draft,
      sending: undefined,
      failure,
      error: errorMessage(error),
    }));

    return;
  }

  set(commitSavedEditAtom, { edit, revision });
});

export const retryJournalAtom = atom(null, (get, set) => {
  const state = get(journalAtom);

  if (state.failure === 'loadFailed') {
    return set(loadJournalAtom, false);
  }

  if (!state.edit && state.draft) {
    set(journalAtom, finishEdit(state));

    return;
  }

  return set(saveJournalAtom);
});
