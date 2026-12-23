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
import type { StoredDraft } from './draftStorage';
import { createDraftWriteQueue } from './draftWriteQueue';
import {
  hydrateInitialSnapshot,
  type DayContext,
  type WorkingSnapshot,
} from './snapshotSlices';
import type { JournalStatus } from './status';
import { flushRecordDayCache, getCachedRecordDay } from './viewCache';

export type Edit = {
  mutationId: string;
  data: AppState;
  changes: JournalPatch;
};

export type ConflictReview = {
  latest: AppState;
  revision: number;
  proposed: AppState;
};

export type Failure = 'loadFailed' | 'saveFailed' | 'offline' | 'conflict';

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

export const draftWriteQueue = createDraftWriteQueue();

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

export const dayContextsAtom = atom<Map<string, DayContext>>(
  initialRecordState.dayContexts,
);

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

export const journalDirtyAtom = atom((get) => Boolean(get(journalAtom).edit));

export const journalRevisionAtom = atom(
  (get) => get(journalAtom).saved?.revision ?? 0,
);

export const journalErrorAtom = atom((get) => get(journalAtom).error);

export const journalReviewAtom = atom((get) => get(journalAtom).review);

export const loadedRecordDaysAtom = atom((get) => get(loadedDaysAtom));

export const loadingRecordDaysAtom = atom((get) => get(loadingDaysAtom));

export const dayLoadErrorsAtom = atom((get) => get(dayLoadErrorsBaseAtom));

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

export const journalAutosaveAtom = atom((get) => {
  const { edit, sending, failure } = get(journalAtom);

  return sending || failure ? undefined : edit;
});
