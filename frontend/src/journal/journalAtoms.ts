import { atom } from 'jotai/vanilla';
import { localDate } from '../../../shared/domain';
import {
  applyJournalChanges,
  hasJournalChanges,
  journalChanges,
  type JournalPatch,
} from '../../../shared/journalChanges';
import type {
  AppState,
  BootstrapData,
  ExercisePreviousData,
  RecordCollection,
  RecordDayData,
  SetData,
} from '../../../shared/schemas';
import { markChangedExerciseSets } from '../../../shared/recordContent';
import { cloneState, draftState, emptyState } from '../../../shared/state';
import { reconcileReapply } from '../../../shared/workoutMerge';
import { HTTP_STATUS } from '../../../shared/httpStatus';
import { ApiError } from '../lib/api';
import { stamp } from '../lib/identity';
import {
  isExpectedRequestError,
  isStorageConstraintError,
  logClassifiedError,
  logRecoverable,
} from '../lib/logger';
import {
  createDeferredBootstrapCache,
  localStorageBootstrapCache,
} from './bootstrapCache';
import {
  clearDraft,
  collectChangesScope,
  DRAFT_PREFIX,
  keepDraft,
  parseDraft,
  resumeDraft,
  type StoredDraft,
} from './draftStorage';
import {
  fetchBootstrap,
  fetchExerciseContext,
  fetchRecordDay,
  inspectMutationScope,
  saveMutationBatch,
} from './journalPersistence';
import {
  clearViewCaches,
  consumePreloadedRecordDay,
  flushRecordDayCache,
  getCachedRecordDay,
  writeCachedRecordDay,
} from './viewCache';
import { findRow, replaceRow, withRowEdit } from './setEdits';
import type { JournalStatus } from './status';
import type { UpdateJournal } from './types';

const MAX_CACHED_DAYS = 30;
const DRAFT_WRITE_DEBOUNCE_MS = 250;

type WorkingSnapshot = {
  data: AppState;
  revision: number;
};

type Edit = {
  mutationId: string;
  data: AppState;
  changes: JournalPatch;
};

type ConflictReview = {
  latest: AppState;
  revision: number;
  proposed: AppState;
};

type Failure = 'loadFailed' | 'saveFailed' | 'offline' | 'conflict';

type Journal = {
  saved?: WorkingSnapshot;
  edit?: Edit;
  sending?: Edit;
  draft?: StoredDraft;
  failure?: Failure;
  review?: ConflictReview;
  error: string;
};

export type DayContext = {
  revision: number;
  previous: Map<string, ExercisePreviousData>;
  lastUsed: Record<string, string>;
};

const EMPTY_DATA = emptyState();
const message = (error: unknown) =>
  error instanceof Error ? error.message : '処理に失敗しました';

const bootstrapCache = createDeferredBootstrapCache(localStorageBootstrapCache);

type PendingDraftTask = {
  key: string;
  changes: JournalPatch;
  mutationId: string;
  sent?: { changes: JournalPatch; mutationId: string };
};

let pendingDraftTask: PendingDraftTask | undefined;
let draftWriteHandle: ReturnType<typeof setTimeout> | undefined;
let lastWrittenDraft: StoredDraft | undefined;

function cancelPendingDraftWrite() {
  if (draftWriteHandle !== undefined) {
    clearTimeout(draftWriteHandle);
    draftWriteHandle = undefined;
  }

  pendingDraftTask = undefined;
}

function flushPendingDraftWrite(): StoredDraft | undefined {
  if (draftWriteHandle !== undefined) {
    clearTimeout(draftWriteHandle);
    draftWriteHandle = undefined;
  }

  if (!pendingDraftTask) {
    return lastWrittenDraft;
  }

  const task = pendingDraftTask;

  pendingDraftTask = undefined;
  const written = keepDraft(
    task.changes,
    task.mutationId,
    { key: task.key, text: lastWrittenDraft?.text ?? '' },
    task.sent,
  );

  lastWrittenDraft = written;

  return written;
}

function scheduleDraftWrite(task: PendingDraftTask) {
  pendingDraftTask = task;
  if (draftWriteHandle !== undefined) {
    clearTimeout(draftWriteHandle);
  }

  draftWriteHandle = setTimeout(() => {
    draftWriteHandle = undefined;
    try {
      flushPendingDraftWrite();
    } catch (error) {
      logClassifiedError(
        '下書きの遅延保存に失敗しました',
        error,
        isStorageConstraintError,
      );
    }
  }, DRAFT_WRITE_DEBOUNCE_MS);
}

function bootstrapToWorkingSnapshot(
  bootstrap: BootstrapData | undefined,
): WorkingSnapshot | undefined {
  if (!bootstrap) {
    return undefined;
  }

  return {
    revision: bootstrap.revision,
    data: {
      ...emptyState(),
      exercises: bootstrap.exercises,
      workout_templates: bootstrap.workout_templates,
      template_exercises: bootstrap.template_exercises,
      settings: bootstrap.settings,
    },
  };
}

function extractBootstrap(snapshot: WorkingSnapshot): BootstrapData {
  return {
    revision: snapshot.revision,
    exercises: snapshot.data.exercises,
    workout_templates: snapshot.data.workout_templates,
    template_exercises: snapshot.data.template_exercises,
    settings: snapshot.data.settings,
  };
}

function extractRecordDaySlice(
  snapshot: WorkingSnapshot,
  date: string,
  context: DayContext,
): RecordDayData {
  const workout =
    snapshot.data.workouts.find((row) => row.local_date === date) ?? null;
  const links = workout
    ? snapshot.data.workout_exercises.filter(
        (link) => link.session_id === workout.id,
      )
    : [];
  const linkIds = new Set(links.map((link) => link.id));
  const sets = snapshot.data.sets.filter((set) =>
    linkIds.has(set.workout_exercise_id),
  );

  return {
    revision: snapshot.revision,
    date,
    workout,
    workout_exercises: links,
    sets,
    previous: [...context.previous.values()],
    lastUsed: context.lastUsed,
  };
}

export function flushSnapshotCache() {
  try {
    flushPendingDraftWrite();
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

function hydrateInitialRecordState() {
  const saved = bootstrapToWorkingSnapshot(bootstrapCache.read());

  if (!saved) {
    return {
      saved: undefined,
      loadedDays: new Map<string, number>(),
      dayContexts: new Map<string, DayContext>(),
    };
  }

  const today = localDate();
  const cachedToday = getCachedRecordDay(today);

  if (!cachedToday) {
    return {
      saved,
      loadedDays: new Map<string, number>(),
      dayContexts: new Map<string, DayContext>(),
    };
  }

  return {
    saved: {
      revision: saved.revision,
      data: mergeDaySlice(saved.data, today, cachedToday),
    },
    loadedDays: new Map<string, number>([[today, cachedToday.revision]]),
    dayContexts: new Map<string, DayContext>([
      [
        today,
        {
          revision: cachedToday.revision,
          previous: new Map(
            cachedToday.previous.map((item) => [item.exercise_id, item]),
          ),
          lastUsed: cachedToday.lastUsed,
        },
      ],
    ]),
  };
}

const initialRecordState = hydrateInitialRecordState();

const journalAtom = atom<Journal>({
  saved: initialRecordState.saved,
  error: '',
});
const loadingAtom = atom(false);
const loadedDaysAtom = atom<Map<string, number>>(initialRecordState.loadedDays);
const loadingDaysAtom = atom<Set<string>>(new Set<string>());
const dayLoadErrorsBaseAtom = atom<Map<string, string>>(new Map());

export const dayContextsAtom = atom<Map<string, DayContext>>(
  initialRecordState.dayContexts,
);

const inflightDayRequests = new Map<
  string,
  Promise<RecordDayData | undefined>
>();
const inflightExerciseContexts = new Set<string>();

function currentData({ edit, saved }: Journal) {
  return edit?.data ?? saved?.data ?? EMPTY_DATA;
}

export const journalDataAtom = atom((get) => currentData(get(journalAtom)));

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

function mergeDaySlice(
  current: AppState,
  date: string,
  day: Pick<RecordDayData, 'workout' | 'workout_exercises' | 'sets'>,
  keepDates?: ReadonlySet<string>,
): AppState {
  const removedSessionIds = new Set(
    current.workouts
      .filter(
        (row) =>
          row.local_date === date ||
          (keepDates !== undefined && !keepDates.has(row.local_date)),
      )
      .map((row) => row.id),
  );

  if (day.workout) {
    removedSessionIds.add(day.workout.id);
  }

  const removedLinkIds = new Set(
    current.workout_exercises
      .filter((link) => removedSessionIds.has(link.session_id))
      .map((link) => link.id),
  );

  for (const link of day.workout_exercises) {
    removedLinkIds.add(link.id);
  }

  const removedSetIds = new Set(day.sets.map((set) => set.id));

  if (
    removedSessionIds.size === 0 &&
    removedLinkIds.size === 0 &&
    removedSetIds.size === 0 &&
    !day.workout &&
    day.workout_exercises.length === 0 &&
    day.sets.length === 0
  ) {
    return current;
  }

  return {
    ...current,
    workouts: [
      ...current.workouts.filter((row) => !removedSessionIds.has(row.id)),
      ...(day.workout ? [day.workout] : []),
    ],
    workout_exercises: [
      ...current.workout_exercises.filter(
        (link) =>
          !removedSessionIds.has(link.session_id) &&
          !removedLinkIds.has(link.id),
      ),
      ...day.workout_exercises,
    ],
    sets: [
      ...current.sets.filter(
        (set) =>
          !removedLinkIds.has(set.workout_exercise_id) &&
          !removedSetIds.has(set.id),
      ),
      ...day.sets,
    ],
  };
}

function mergeServerScope(
  base: AppState,
  scopeDates: readonly string[],
  serverSlice: AppState,
): AppState {
  const targetDates = new Set(scopeDates);
  const serverWorkoutIds = new Set(serverSlice.workouts.map((r) => r.id));
  const dropWorkoutIds = new Set(
    base.workouts
      .filter(
        (r) => targetDates.has(r.local_date) || serverWorkoutIds.has(r.id),
      )
      .map((r) => r.id),
  );
  const serverLinkIds = new Set(serverSlice.workout_exercises.map((r) => r.id));
  const dropLinkIds = new Set(
    base.workout_exercises
      .filter(
        (r) => dropWorkoutIds.has(r.session_id) || serverLinkIds.has(r.id),
      )
      .map((r) => r.id),
  );
  const serverSetIds = new Set(serverSlice.sets.map((r) => r.id));
  const serverExIds = new Set(serverSlice.exercises.map((r) => r.id));
  const serverTemplateIds = new Set(
    serverSlice.workout_templates.map((r) => r.id),
  );
  const serverTemplateExIds = new Set(
    serverSlice.template_exercises.map((r) => r.id),
  );

  return {
    exercises: [
      ...base.exercises.filter((r) => !serverExIds.has(r.id)),
      ...serverSlice.exercises,
    ],
    workouts: [
      ...base.workouts.filter((r) => !dropWorkoutIds.has(r.id)),
      ...serverSlice.workouts,
    ],
    workout_exercises: [
      ...base.workout_exercises.filter((r) => !dropLinkIds.has(r.id)),
      ...serverSlice.workout_exercises,
    ],
    sets: [
      ...base.sets.filter(
        (r) =>
          !dropLinkIds.has(r.workout_exercise_id) && !serverSetIds.has(r.id),
      ),
      ...serverSlice.sets,
    ],
    workout_templates: [
      ...base.workout_templates.filter((r) => !serverTemplateIds.has(r.id)),
      ...serverSlice.workout_templates,
    ],
    template_exercises: [
      ...base.template_exercises.filter((r) => !serverTemplateExIds.has(r.id)),
      ...serverSlice.template_exercises,
    ],
    settings: {
      ...base.settings,
      ...serverSlice.settings,
    },
  };
}

function finishEdit(state: Journal, restored?: StoredDraft): Journal {
  cancelPendingDraftWrite();
  const clean = {
    ...state,
    edit: undefined,
    failure: undefined,
    review: undefined,
    error: '',
  };

  try {
    clearDraft(restored);
    clearDraft(lastWrittenDraft);
    clearDraft(state.draft);
    lastWrittenDraft = undefined;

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
    // 下書き復元や競合時は即時にlocalStorageへ確定させる
    cancelPendingDraftWrite();
    try {
      next.draft = keepDraft(edit.changes, mutationId, state.draft, sent);
      lastWrittenDraft = next.draft;
      clearDraft(restored);
    } catch (error) {
      logClassifiedError(
        '端末への下書き保存に失敗しました',
        error,
        isStorageConstraintError,
      );
      next.error =
        '端末に下書きを保存できません。保存が終わるまでページを閉じないでください。';
    }
  } else {
    // 連続入力中の毎キー同期I/Oを避けるためデバウンス書き込みし、離脱・失敗時に即時フラッシュする
    const key =
      state.draft?.key ??
      `${DRAFT_PREFIX}${new Date().toISOString()}:${crypto.randomUUID()}`;

    next.draft = state.draft ?? { key, text: '' };
    scheduleDraftWrite({ key, changes: edit.changes, mutationId, sent });
  }

  return next;
}

export const clearJournalErrorAtom = atom(null, (_get, set) => {
  set(journalAtom, (state) => ({ ...state, error: '' }));
});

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
    ).catch(message);

    set(loadingAtom, false);
    const current = get(journalAtom);

    if (current.edit || current.saved !== start.saved) {
      return;
    }

    if (typeof result === 'string') {
      set(journalAtom, { ...current, failure: 'loadFailed', error: result });

      return;
    }

    if (forceReloadSlices) {
      clearViewCaches();
    }

    const revisionChanged =
      forceReloadSlices || result.revision !== start.saved?.revision;

    if (revisionChanged) {
      bootstrapCache.write(result);
      set(loadedDaysAtom, new Map());
      set(dayLoadErrorsBaseAtom, new Map());
      set(dayContextsAtom, new Map());
    } else if (start.saved && result === cachedBootstrap) {
      if (current.failure || current.error) {
        set(journalAtom, { ...current, failure: undefined, error: '' });
      }

      return;
    }

    const preservedSlices = revisionChanged
      ? emptyState()
      : (start.saved?.data ?? emptyState());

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

export const ensureRecordDayAtom = atom(
  null,
  async (get, set, date: string) => {
    const state = get(journalAtom);

    if (!state.saved) {
      return;
    }

    const loaded = get(loadedDaysAtom);
    const currentRevision = state.saved.revision;

    const cachedDayRevision = loaded.get(date);

    if (cachedDayRevision === currentRevision) {
      return;
    }

    let request = inflightDayRequests.get(date);

    if (!request) {
      set(loadingDaysAtom, (prev) => new Set([...prev, date]));
      request = (
        consumePreloadedRecordDay(date) ??
        fetchRecordDay(date, cachedDayRevision)
      ).finally(() => {
        inflightDayRequests.delete(date);
        set(loadingDaysAtom, (prev) => {
          const next = new Set(prev);

          next.delete(date);

          return next;
        });
      });
      inflightDayRequests.set(date, request);
    }

    let dayData: RecordDayData | undefined;

    try {
      dayData = await request;
    } catch (error) {
      logClassifiedError(
        '日別記録の取得に失敗しました',
        error,
        isExpectedRequestError,
      );
      set(dayLoadErrorsBaseAtom, (prev) => {
        const next = new Map(prev);

        next.set(date, message(error));

        return next;
      });

      return;
    }

    set(dayLoadErrorsBaseAtom, (prev) => {
      if (!prev.has(date)) {
        return prev;
      }

      const next = new Map(prev);

      next.delete(date);

      return next;
    });

    if (!dayData) {
      set(loadedDaysAtom, (prev) => {
        const next = new Map(prev);

        next.set(date, currentRevision);

        return next;
      });

      return;
    }

    if (date === localDate()) {
      writeCachedRecordDay(dayData);
    }

    set(dayContextsAtom, (prev) => {
      const next = new Map(prev);

      next.set(date, {
        revision: dayData.revision,
        previous: new Map(
          dayData.previous.map((item) => [item.exercise_id, item]),
        ),
        lastUsed: dayData.lastUsed,
      });

      return next;
    });

    const latest = get(journalAtom);

    if (!latest.saved || latest.edit || latest.sending) {
      return;
    }

    const nextLoaded = new Map(get(loadedDaysAtom));

    nextLoaded.delete(date);
    nextLoaded.set(date, dayData.revision);

    while (nextLoaded.size > MAX_CACHED_DAYS) {
      const oldest = nextLoaded.keys().next().value;

      if (!oldest) {
        break;
      }

      nextLoaded.delete(oldest);
    }

    const keepDates = new Set(nextLoaded.keys());

    set(loadedDaysAtom, nextLoaded);
    set(dayContextsAtom, (prev) => {
      const next = new Map<string, DayContext>();

      for (const [key, value] of prev) {
        if (keepDates.has(key)) {
          next.set(key, value);
        }
      }

      return next;
    });

    set(journalAtom, {
      ...latest,
      saved: {
        revision: Math.max(latest.saved.revision, dayData.revision),
        data: mergeDaySlice(latest.saved.data, date, dayData, keepDates),
      },
    });
  },
);

export const ensureExerciseContextAtom = atom(
  null,
  async (get, set, params: { date: string; exerciseId: string }) => {
    const { date, exerciseId } = params;
    const context = get(dayContextsAtom).get(date);

    if (context?.previous.has(exerciseId)) {
      return;
    }

    const inflightKey = `${date}:${exerciseId}`;

    if (inflightExerciseContexts.has(inflightKey)) {
      return;
    }

    inflightExerciseContexts.add(inflightKey);
    try {
      const previous = await fetchExerciseContext(date, exerciseId);

      set(dayContextsAtom, (prev) => {
        const next = new Map(prev);
        const existing = next.get(date) ?? {
          revision: get(journalRevisionAtom),
          previous: new Map<string, ExercisePreviousData>(),
          lastUsed: {},
        };
        const nextPrevious = new Map(existing.previous);

        nextPrevious.set(exerciseId, previous);
        next.set(date, { ...existing, previous: nextPrevious });

        return next;
      });
      if (date === localDate()) {
        const latest = get(journalAtom);
        const updatedContext = get(dayContextsAtom).get(date);

        if (latest.saved && updatedContext && get(loadedDaysAtom).has(date)) {
          writeCachedRecordDay(
            extractRecordDaySlice(latest.saved, date, updatedContext),
          );
        }
      }
    } catch (error) {
      logClassifiedError(
        '種目の前回実績の取得に失敗しました',
        error,
        isExpectedRequestError,
      );
    } finally {
      inflightExerciseContexts.delete(inflightKey);
    }
  },
);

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

export const saveJournalAtom = atom(null, async (get, set) => {
  const start = get(journalAtom);
  const { edit } = start;

  if (!edit || start.sending || start.failure === 'conflict') {
    return;
  }

  set(journalAtom, { ...start, sending: edit, failure: undefined });
  try {
    const revision = await saveMutationBatch(edit.mutationId, edit.changes);
    const current = get(journalAtom);
    const saved: WorkingSnapshot = { data: edit.data, revision };
    const state = { ...current, saved, sending: undefined };

    bootstrapCache.write(extractBootstrap(saved));
    const today = localDate();
    const todayContext = get(dayContextsAtom).get(today);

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
  } catch (error) {
    // 通信失敗・競合時は遅延中の下書きを即座に端末へ確定する
    let flushedDraft: StoredDraft | undefined;

    try {
      flushedDraft = flushPendingDraftWrite();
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
      error: message(error),
    }));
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

export const reviewConflictAtom = atom(null, async (get, set) => {
  const { edit, saved, failure } = get(journalAtom);

  if (!edit || !saved || failure !== 'conflict') {
    return;
  }

  const scope = collectChangesScope(edit.changes);
  const result = await inspectMutationScope(scope).catch(message);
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
    set(journalAtom, { ...current, error: message(error) });

    return;
  }

  set(journalAtom, {
    ...current,
    review: { latest, revision: result.revision, proposed },
  });
});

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
