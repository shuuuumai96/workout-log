import { atom } from 'jotai/vanilla';
import { localDate } from '../../../shared/domain';
import {
  hasJournalChanges,
  journalChanges,
  type JournalPatch,
} from '../../../shared/journalChanges';
import type { AppState, BootstrapData } from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';
import { isStorageConstraintError, logClassifiedError } from '../lib/logger';
import { DRAFT_SAVE_WARNING_MESSAGE, type StoredDraft } from './draftStorage';
import {
  bootstrapCache,
  dayContextsBaseAtom,
  dayLoadErrorsBaseAtom,
  draftWriteQueue,
  journalAtom,
  loadedDaysAtom,
  previewBaseAtom,
  type Edit,
  type Journal,
} from './journalCoreAtoms';
import {
  extractBootstrap,
  extractRecordDaySlice,
  retainDaySlices,
  type WorkingSnapshot,
} from './snapshotSlices';
import { undoToastBaseAtom } from './undoToastAtoms';
import { clearViewCaches, writeCachedRecordDay } from './viewCache';

function collectRetainedLoadedDays(
  loadedDays: ReadonlyMap<string, number>,
  minRevision: number,
) {
  const nextLoaded = new Map<string, number>();
  const retainedDates = new Set<string>();

  for (const [date, dayRevision] of loadedDays) {
    if (dayRevision < minRevision) {
      continue;
    }

    nextLoaded.set(date, dayRevision);
    retainedDates.add(date);
  }

  return { nextLoaded, retainedDates };
}

function filterMapByKeys<V>(
  source: ReadonlyMap<string, V>,
  keys: ReadonlySet<string>,
) {
  const filtered = new Map<string, V>();

  for (const [key, value] of source) {
    if (!keys.has(key)) {
      continue;
    }

    filtered.set(key, value);
  }

  return filtered;
}

function resolvePreservedSlices(
  revisionChanged: boolean,
  startSaved: WorkingSnapshot | undefined,
  currentSaved: WorkingSnapshot | undefined,
  retainedDates: ReadonlySet<string>,
) {
  if (!revisionChanged) {
    return (currentSaved ?? startSaved)?.data ?? emptyState();
  }

  return currentSaved
    ? retainDaySlices(currentSaved.data, retainedDates)
    : emptyState();
}

/** 未保存編集とエラー・競合レビュー状態を終了し、端末内下書きも削除する。 */
export function finishEdit(state: Journal, restored?: StoredDraft): Journal {
  const clean = {
    ...state,
    edit: undefined,
    failure: undefined,
    review: undefined,
    error: '',
  };

  try {
    draftWriteQueue.clear(state.draft, restored);

    return { ...clean, draft: undefined };
  } catch (error) {
    logClassifiedError(
      '端末内の下書き削除に失敗しました',
      error,
      isStorageConstraintError,
    );

    return { ...clean, error: '端末から下書きを削除できませんでした。' };
  }
}

/**
 * 編集内容を未保存キューへ積み、端末内下書きの永続化を手配する。
 * 送信中（`state.sending`）に追加入力があった場合は先行送信の差分も下書きへ併記し、
 * 応答受信前にタブを閉じても再開時に先行分と後続分を整合復元できるようにする。
 */
export function queueEdit(
  state: Journal,
  editInput: { data: AppState; changes: JournalPatch; mutationId?: string },
  restored?: StoredDraft,
): Journal {
  const conflict = state.failure === 'conflict';

  if (!state.sending && !conflict && !hasJournalChanges(editInput.changes)) {
    return state.edit || restored ? finishEdit(state, restored) : state;
  }

  const mutationId =
    editInput.mutationId ?? state.edit?.mutationId ?? crypto.randomUUID();
  const edit: Edit = {
    mutationId,
    data: editInput.data,
    changes: editInput.changes,
  };
  const next: Journal = {
    ...state,
    edit,
    failure: conflict ? 'conflict' : undefined,
    review: undefined,
    error: conflict ? state.error : '',
  };
  const sent = state.sending
    ? {
        changes: state.sending.changes,
        mutationId: state.sending.mutationId,
      }
    : undefined;

  if (restored || conflict) {
    try {
      next.draft = draftWriteQueue.writeImmediately(
        { changes: edit.changes, mutationId, sent },
        state.draft,
        restored,
      );
    } catch (error) {
      logClassifiedError(
        '端末への下書き保存に失敗しました',
        error,
        isStorageConstraintError,
      );
      next.error = DRAFT_SAVE_WARNING_MESSAGE;
    }
  } else {
    next.draft = draftWriteQueue.scheduleEdit(
      { changes: edit.changes, mutationId, sent },
      state.draft,
    );
  }

  return next;
}

/** 遅延下書き書き込み失敗時に未保存編集がある状態へだけ警告を記録する。 */
export const markDraftWriteErrorAtom = atom(null, (_get, set) => {
  set(journalAtom, (current) =>
    current.edit && !current.error
      ? { ...current, error: DRAFT_SAVE_WARNING_MESSAGE }
      : current,
  );
});

/**
 * マスターデータ読込結果を `journalAtom`・キャッシュ・日別スライスへ原子的に反映する。
 * 強制再読込時は古いビューキャッシュと未入力プレビューも同時に破棄して不整合を防ぐ。
 */
export const commitBootstrapAtom = atom(
  null,
  (
    get,
    set,
    input: {
      result: BootstrapData;
      startSaved: WorkingSnapshot | undefined;
      forceReloadSlices: boolean;
      revisionChanged: boolean;
    },
  ) => {
    const { result, startSaved, forceReloadSlices, revisionChanged } = input;
    const current = get(journalAtom);
    const retained =
      revisionChanged && !forceReloadSlices
        ? collectRetainedLoadedDays(get(loadedDaysAtom), result.revision)
        : {
            nextLoaded: new Map<string, number>(),
            retainedDates: new Set<string>(),
          };

    if (forceReloadSlices) {
      clearViewCaches();
      set(previewBaseAtom, null);
      set(undoToastBaseAtom, null);
    }

    if (revisionChanged) {
      bootstrapCache.write(result);
      set(loadedDaysAtom, retained.nextLoaded);
      set(dayLoadErrorsBaseAtom, new Map());
      set(dayContextsBaseAtom, (prev) =>
        retained.retainedDates.size > 0
          ? filterMapByKeys(prev, retained.retainedDates)
          : new Map(),
      );
    }

    const preservedSlices = resolvePreservedSlices(
      revisionChanged,
      startSaved,
      current.saved,
      retained.retainedDates,
    );

    set(journalAtom, {
      ...current,
      saved: {
        revision: result.revision,
        data: {
          ...preservedSlices,
          exercises: result.exercises,
          workout_templates: result.workout_templates,
          template_exercises: result.template_exercises,
          settings: result.settings,
        },
      },
      failure: undefined,
      error: '',
    });
  },
);

/**
 * 保存成功した編集をベースラインへ確定し、キャッシュとキャッシュ済み日付の revision を同期する。
 * 送信中に追加入力が入っていた場合は新ベースライン基準で差分を再計算して次サイクルへ引き継ぐ。
 */
export const commitSavedEditAtom = atom(
  null,
  (get, set, input: { edit: Edit; revision: number }) => {
    const { edit, revision } = input;
    const current = get(journalAtom);
    const saved: WorkingSnapshot = { data: edit.data, revision };
    const state = { ...current, saved, sending: undefined };

    bootstrapCache.write(extractBootstrap(saved));
    const today = localDate();
    const todayContext = get(dayContextsBaseAtom).get(today);

    if (todayContext && get(loadedDaysAtom).has(today)) {
      writeCachedRecordDay(extractRecordDaySlice(saved, today, todayContext));
    }

    set(loadedDaysAtom, (prev) => {
      const next = new Map(prev);

      // 自端末の保存成功時はキャッシュ済みの全日付（休養日含む）のrevisionを進め、不要な再取得を防ぐ
      for (const cachedDate of next.keys()) {
        next.set(cachedDate, revision);
      }

      return next;
    });

    if (current.edit && current.edit !== edit) {
      const { data } = current.edit;

      set(
        journalAtom,
        queueEdit(state, {
          data,
          changes: journalChanges(saved.data, data),
          mutationId: crypto.randomUUID(),
        }),
      );
    } else {
      set(journalAtom, finishEdit(state));
    }
  },
);

/**
 * 競合解決後のベースライン確定・キャッシュ更新・未入力プレビュー破棄を原子的に実行する。
 */
export const commitConflictResolutionAtom = atom(
  null,
  (
    get,
    set,
    input: {
      latest: AppState;
      revision: number;
      proposed: AppState;
      reapply: boolean;
    },
  ) => {
    const { latest, revision, proposed, reapply } = input;
    const state = get(journalAtom);
    const saved: WorkingSnapshot = { data: latest, revision };
    const next = {
      ...state,
      saved,
      failure: undefined,
    };

    bootstrapCache.write(extractBootstrap(saved));
    // 競合解決時に古い未入力プレビューと削除復元トーストを原子的に破棄し、呼び出し側の順序制約をなくす。
    set(previewBaseAtom, null);
    set(undoToastBaseAtom, null);

    set(
      journalAtom,
      reapply
        ? queueEdit(next, {
            data: proposed,
            changes: journalChanges(latest, proposed),
            mutationId: crypto.randomUUID(),
          })
        : finishEdit(next),
    );
  },
);
