import { atom } from 'jotai/vanilla';
import { localDate } from '../../../shared/domain';
import type { JournalPatch } from '../../../shared/journalChanges';
import type { AppState } from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';
import { isStorageConstraintError, logClassifiedError } from '../lib/logger';
import {
  createDeferredBootstrapCache,
  localStorageBootstrapCache,
} from './bootstrapCache';
import { createDraftStore, type StoredDraft } from './draftStorage';
import {
  hydrateInitialSnapshot,
  type DayContext,
  type WorkingSnapshot,
} from './snapshotSlices';
import type { JournalStatus } from './status';
import { flushRecordDayCache, getCachedRecordDay } from './viewCache';

/** サーバーへ未反映の変更単位。`mutationId` で通信リトライ時の冪等性を担保する。 */
export type Edit = {
  mutationId: string;
  data: AppState;
  changes: JournalPatch;
};

/** 保存競合時にサーバー最新値とローカル変更を比較・解決するための提案状態。 */
export type ConflictReview = {
  latest: AppState;
  revision: number;
  proposed: AppState;
};

/** 記録画面でまだ値を入力していない空フォームを含めた表示用オーバーレイ。 */
export type RecordPreview = {
  date: string;
  data: AppState;
  historySource: AppState;
  base: AppState;
  baseRevision: number;
};

export type Failure = 'loadFailed' | 'saveFailed' | 'offline' | 'conflict';

/**
 * ジャーナル同期のコア状態機械。
 * - `saved`: サーバー確定済みのベースライン
 * - `edit`: 画面へ即時反映済みの未保存編集（`sending` 中に追加入力があればここだけ進む）
 * - `sending`: 現在サーバーへ送信中のスナップショット（完了時に `edit` と参照比較して追加入力を検知する）
 * - `draft`: `localStorage` に退避中の下書き参照
 */
export type Journal = {
  saved?: WorkingSnapshot;
  edit?: Edit;
  sending?: Edit;
  draft?: StoredDraft;
  failure?: Failure;
  review?: ConflictReview;
  error: string;
};

const EMPTY_DATA = emptyState();

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : '処理に失敗しました';

export const bootstrapCache = createDeferredBootstrapCache(
  localStorageBootstrapCache,
);

export const draftWriteQueue = createDraftStore();

/** ページ離脱（`pagehide` 等）前に遅延書込み中の下書きと各キャッシュを同期フラッシュする。 */
export function flushSnapshotCache() {
  try {
    draftWriteQueue.flush();
  } catch (error) {
    logClassifiedError(
      '離脱時の下書きフラッシュに失敗しました',
      error,
      isStorageConstraintError,
    );
  }

  flushRecordDayCache();
  bootstrapCache.flush?.();
}

const today = localDate();
const initialRecordState = hydrateInitialSnapshot(
  bootstrapCache.read(),
  today,
  getCachedRecordDay(today),
);

export const journalAtom = atom<Journal>({
  saved: initialRecordState.saved,
  error: '',
});

export const loadingAtom = atom(false);

export const loadedDaysAtom = atom<Map<string, number>>(
  initialRecordState.loadedDays,
);

export const loadingDaysAtom = atom<Set<string>>(new Set<string>());

export const dayLoadErrorsBaseAtom = atom<Map<string, string>>(new Map());

export const dayContextsBaseAtom = atom<Map<string, DayContext>>(
  initialRecordState.dayContexts,
);

export const previewBaseAtom = atom<RecordPreview | null>(null);

export function currentData({ edit, saved }: Journal) {
  return edit?.data ?? saved?.data ?? EMPTY_DATA;
}

export const journalDataAtom = atom((get) => currentData(get(journalAtom)));

export const exercisesAtom = atom((get) => get(journalDataAtom).exercises);

export const workoutTemplatesAtom = atom(
  (get) => get(journalDataAtom).workout_templates,
);

export const templateExercisesAtom = atom(
  (get) => get(journalDataAtom).template_exercises,
);

export const settingsAtom = atom((get) => get(journalDataAtom).settings);

export const journalReadyAtom = atom((get) => Boolean(get(journalAtom).saved));

export const journalLoadFailedAtom = atom(
  (get) =>
    !get(journalAtom).saved &&
    !get(loadingAtom) &&
    get(journalAtom).failure === 'loadFailed',
);

export const journalDirtyAtom = atom((get) => Boolean(get(journalAtom).edit));

export const journalRevisionAtom = atom(
  (get) => get(journalAtom).saved?.revision ?? 0,
);

export const journalErrorAtom = atom((get) => get(journalAtom).error);

export const journalReviewAtom = atom((get) => get(journalAtom).review);

export const loadedRecordDaysAtom = atom((get) => get(loadedDaysAtom));

export const loadingRecordDaysAtom = atom((get) => get(loadingDaysAtom));

export const dayLoadErrorsAtom = atom((get) => get(dayLoadErrorsBaseAtom));

export const dayContextsAtom = atom((get) => get(dayContextsBaseAtom));

export const journalStatusAtom = atom((get): JournalStatus => {
  const { saved, edit, sending, failure } = get(journalAtom);

  if (failure) {
    return failure;
  }

  if (sending) {
    return 'saving';
  }

  if (edit) {
    return 'pending';
  }

  return saved ? 'saved' : 'loading';
});

/** 自動保存トリガー用。送信中・失敗・競合時は `undefined` を返し、多重送信や競合上書きを防ぐ。 */
export const journalAutosaveAtom = atom((get) => {
  const { edit, sending, failure } = get(journalAtom);

  return sending || failure ? undefined : edit;
});
