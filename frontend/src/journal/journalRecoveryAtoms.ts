import { atom } from 'jotai/vanilla';
import {
  applyJournalChanges,
  collectChangesScope,
  journalChanges,
} from '../../../shared/journalChanges';
import { cloneState } from '../../../shared/state';
import {
  MERGED_NOTES_TOO_LONG,
  reconcileReapply,
} from '../../../shared/workoutMerge';
import { stamp } from '../lib/identity';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';
import { parseDraft, resumeDraft, type StoredDraft } from './draftStorage';
import { finishEdit, queueEdit } from './journalAtoms';
import {
  bootstrapCache,
  errorMessage,
  journalAtom,
  previewBaseAtom,
} from './journalCoreAtoms';
import { inspectMutationScope } from './journalPersistence';
import {
  extractBootstrap,
  mergeServerScope,
  type WorkingSnapshot,
} from './snapshotSlices';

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
