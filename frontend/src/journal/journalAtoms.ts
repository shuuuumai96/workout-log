import { atom } from 'jotai/vanilla';
import { localDate } from '../../../shared/domain';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import {
  applyJournalChanges,
  collectChangesScope,
  hasJournalChanges,
  journalChanges,
  type JournalPatch,
} from '../../../shared/journalChanges';
import { markChangedExerciseSets } from '../../../shared/recordContent';
import type {
  AppState,
  RecordCollection,
  SetData,
} from '../../../shared/schemas';
import { cloneState, draftState, emptyState } from '../../../shared/state';
import {
  MERGED_NOTES_TOO_LONG,
  reconcileReapply,
} from '../../../shared/workoutMerge';
import { ApiError } from '../lib/api';
import { stamp } from '../lib/identity';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';
import {
  DRAFT_SAVE_WARNING_MESSAGE,
  parseDraft,
  resumeDraft,
  type StoredDraft,
} from './draftStorage';
import {
  bootstrapCache,
  currentData,
  dayContextsBaseAtom,
  dayLoadErrorsBaseAtom,
  draftWriteQueue,
  errorMessage,
  journalAtom,
  journalDataAtom,
  loadedDaysAtom,
  loadingAtom,
  previewBaseAtom,
  type Edit,
  type Journal,
} from './journalCoreAtoms';
import {
  fetchBootstrap,
  inspectMutationScope,
  saveMutationBatch,
} from './journalPersistence';
import { findRow, replaceRow, withRowEdit } from './setEdits';
import {
  extractBootstrap,
  extractRecordDaySlice,
  mergeServerScope,
  retainDaySlices,
  type WorkingSnapshot,
} from './snapshotSlices';
import type { UpdateJournal } from './types';
import { clearViewCaches, writeCachedRecordDay } from './viewCache';

function finishEdit(state: Journal, restored?: StoredDraft): Journal {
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
function queueEdit(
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

/**
 * マスターデータ（bootstrap）を読み込み、必要に応じてキャッシュ済み日別スライスを同期する。
 * 通信中に未保存編集が始まった場合や、すでに新しい revision を保持している場合は古い応答を捨てる。
 */
export const loadJournalAtom = atom(
  null,
  async (get, set, forceReloadSlices = false) => {
    const start = get(journalAtom);

    if (start.edit || get(loadingAtom)) {
      return;
    }

    set(loadingAtom, true);
    const cachedBootstrap = start.saved
      ? extractBootstrap(start.saved)
      : undefined;
    const result = await fetchBootstrap(
      forceReloadSlices ? undefined : cachedBootstrap,
    ).catch((error: unknown) => {
      logClassifiedError(
        '初期データの読み込みに失敗しました',
        error,
        isExpectedRequestError,
      );

      return errorMessage(error);
    });

    set(loadingAtom, false);
    const current = get(journalAtom);

    if (typeof result === 'string') {
      if (!current.edit && current.saved === start.saved) {
        set(journalAtom, { ...current, failure: 'loadFailed', error: result });
      }

      return;
    }

    if (
      current.edit ||
      (current.saved &&
        current.saved !== start.saved &&
        current.saved.revision > result.revision)
    ) {
      return;
    }

    const revisionChanged: boolean =
      Boolean(forceReloadSlices) || result.revision !== start.saved?.revision;

    if (!revisionChanged && start.saved && result === cachedBootstrap) {
      if (current.failure || current.error) {
        set(journalAtom, { ...current, failure: undefined, error: '' });
      }

      return;
    }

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
      start.saved,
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

/**
 * 競合した変更スコープの最新値をサーバーから取得し、再適用時の整合処理（`reconcileReapply`）を
 * 通した提案状態（`review`）を組み立てて比較UIへ渡す。
 */
export const reviewConflictAtom = atom(null, async (get, set) => {
  const { edit, saved, failure } = get(journalAtom);

  if (!edit || !saved || failure !== 'conflict') {
    return;
  }

  const scope = collectChangesScope(edit.changes);
  const result = await inspectMutationScope(scope).catch((error: unknown) => {
    logClassifiedError(
      '競合確認のための最新データ取得に失敗しました',
      error,
      isExpectedRequestError,
    );

    return errorMessage(error);
  });
  const current = get(journalAtom);

  if (
    current.edit !== edit ||
    current.failure !== 'conflict' ||
    !current.saved
  ) {
    return;
  }

  if (typeof result === 'string') {
    set(journalAtom, { ...current, error: result });

    return;
  }

  const latest = mergeServerScope(
    current.saved.data,
    scope.dates,
    result.current,
  );
  const proposed = cloneState(latest);

  applyJournalChanges(proposed, edit.changes, true);
  try {
    reconcileReapply(proposed, edit.data, stamp());
  } catch (error) {
    logClassifiedError(
      '競合マージの計算に失敗しました',
      error,
      (cause) =>
        cause instanceof Error && cause.message === MERGED_NOTES_TOO_LONG,
    );
    set(journalAtom, { ...current, error: errorMessage(error) });

    return;
  }

  set(journalAtom, {
    ...current,
    review: { latest, revision: result.revision, proposed },
  });
});

/** 競合解決を実行する。`reapply: true` で自分の変更を再適用キューへ積み、`false` でサーバー値を採用する。 */
export const resolveConflictAtom = atom(null, (get, set, reapply: boolean) => {
  const state = get(journalAtom);
  const { review } = state;

  if (!review) {
    return;
  }

  const { latest, revision, proposed } = review;
  const saved: WorkingSnapshot = { data: latest, revision };
  const next = {
    ...state,
    saved,
    failure: undefined,
  };

  bootstrapCache.write(extractBootstrap(saved));
  // 競合解決時に古い未入力プレビューを原子的に破棄し、呼び出し側の順序制約をなくす。
  set(previewBaseAtom, null);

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
});

/**
 * 端末に残った下書きを再開する。
 * 適用前に対象スコープの最新サーバー状態を照会し、別端末で既に更新済みなら上書きせず警告する。
 */
export const resumeDraftAtom = atom(
  null,
  async (get, set, draft: StoredDraft) => {
    const start = get(journalAtom);

    if (!start.saved || start.edit) {
      return;
    }

    let parsed: ReturnType<typeof parseDraft>;

    try {
      parsed = parseDraft(draft.text);
    } catch (error) {
      if (error instanceof SyntaxError) {
        logRecoverable('下書きJSONの形式が不正でした', error);
      } else {
        logClassifiedError(
          '下書きの事前解析に失敗しました',
          error,
          isStorageConstraintError,
        );
      }

      set(journalAtom, {
        ...start,
        error:
          '下書きを読み取れません。ファイルに保存して内容を確認してください。',
      });

      return;
    }

    if (!parsed) {
      set(journalAtom, {
        ...start,
        error:
          '下書きを読み取れません。ファイルに保存して内容を確認してください。',
      });

      return;
    }

    const scope = collectChangesScope(parsed.changes, parsed.sent);
    const inspected = await inspectMutationScope(scope).catch((error) => {
      logClassifiedError(
        '下書き再開前の最新状態照会に失敗しました',
        error,
        isExpectedRequestError,
      );

      return null;
    });
    const state = get(journalAtom);

    if (!state.saved || state.edit) {
      return;
    }

    const baselineData = inspected
      ? mergeServerScope(state.saved.data, scope.dates, inspected.current)
      : state.saved.data;
    const baseline: WorkingSnapshot = {
      revision: inspected?.revision ?? state.saved.revision,
      data: baselineData,
    };

    try {
      const resumed = resumeDraft(draft.text, baseline.data);

      if (resumed) {
        const changes = journalChanges(baseline.data, resumed.data);

        set(
          journalAtom,
          queueEdit(
            { ...state, saved: baseline },
            {
              data: resumed.data,
              changes,
              mutationId: resumed.mutationId,
            },
            draft,
          ),
        );
      } else {
        set(journalAtom, {
          ...state,
          saved: baseline,
          error:
            '別の端末で記録が更新されています。下書きを保存して、現在の記録と内容を確認してください。',
        });
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        logRecoverable('下書きの復元に失敗しました', error);
      } else {
        logClassifiedError(
          '下書きの復元に失敗しました',
          error,
          isStorageConstraintError,
        );
      }

      set(journalAtom, {
        ...state,
        error:
          '下書きを読み取れません。ファイルに保存して内容を確認してください。',
      });
    }
  },
);
