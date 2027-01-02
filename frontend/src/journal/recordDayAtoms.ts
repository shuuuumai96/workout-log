import { useAtomValue, useSetAtom } from 'jotai';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { localDate, shiftDate } from '../../../shared/domain';
import type {
  AppState,
  ExercisePreviousData,
  RecordDayData,
} from '../../../shared/schemas';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import {
  dayContextsBaseAtom,
  dayLoadErrorsBaseAtom,
  errorMessage,
  journalAtom,
  journalDataAtom,
  journalRevisionAtom,
  loadedDaysAtom,
  loadingDaysAtom,
  previewBaseAtom,
} from './journalCoreAtoms';
import { fetchExerciseContext, fetchRecordDay } from './journalPersistence';
import {
  extractRecordDaySlice,
  mergeDaySlice,
  type DayContext,
} from './snapshotSlices';
import {
  consumePreloadedRecordDay,
  scheduleIdleTask,
  writeCachedRecordDay,
} from './viewCache';

const MAX_CACHED_DAYS = 30;

const inflightDayRequests = new Map<
  string,
  Promise<RecordDayData | undefined>
>();
const inflightExerciseContexts = new Set<string>();

export function clearInflightDayRequests() {
  inflightDayRequests.clear();
  inflightExerciseContexts.clear();
}

/** 指定日の記録スライスを必要時のみ取得し、LRU上限内でスナップショットへ合成する。 */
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

        next.set(date, errorMessage(error));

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

    set(dayContextsBaseAtom, (prev) => {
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
    set(dayContextsBaseAtom, (prev) => {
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

/** 記録画面で新規追加された種目の前回実績を遅延取得する。 */
export const ensureExerciseContextAtom = atom(
  null,
  async (get, set, params: { date: string; exerciseId: string }) => {
    const { date, exerciseId } = params;
    const context = get(dayContextsBaseAtom).get(date);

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

      set(dayContextsBaseAtom, (prev) => {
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
        const updatedContext = get(dayContextsBaseAtom).get(date);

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

export type RecordDayState = {
  data: AppState;
  historySource: AppState;
  context: DayContext | undefined;
  loadError: string | undefined;
  isLoaded: boolean;
  isLoading: boolean;
};

/**
 * 指定日だけに購読を絞って記録データ・コンテキスト・読込状態・遅延取得を束ねるフック。
 * 他日のプリフェッチによる不要な再描画と、各画面での個別 Map/Set Atom 組み立てを防ぐ。
 */
export function useRecordDay(
  date: string,
  options?: { visible?: boolean; prefetchPrevious?: boolean },
): RecordDayState {
  const visible = options?.visible ?? true;
  const prefetchPrevious = options?.prefetchPrevious ?? false;
  const revision = useAtomValue(journalRevisionAtom);
  const ensureDay = useSetAtom(ensureRecordDayAtom);

  const dayContextAtom = useMemo(
    () => atom((get) => get(dayContextsBaseAtom).get(date)),
    [date],
  );
  const dayLoadErrorAtom = useMemo(
    () => atom((get) => get(dayLoadErrorsBaseAtom).get(date)),
    [date],
  );
  const dayLoadedAtom = useMemo(
    () => atom((get) => get(loadedDaysAtom).has(date)),
    [date],
  );
  const dayLoadingAtom = useMemo(
    () => atom((get) => get(loadingDaysAtom).has(date)),
    [date],
  );
  const dayDataAtom = useMemo(
    () =>
      atom((get) => {
        const preview = get(previewBaseAtom);

        if (preview?.date === date) {
          return { data: preview.data, historySource: preview.historySource };
        }

        const data = get(journalDataAtom);

        return { data, historySource: data };
      }),
    [date],
  );

  const context = useAtomValue(dayContextAtom);
  const loadError = useAtomValue(dayLoadErrorAtom);
  const isLoaded = useAtomValue(dayLoadedAtom);
  const isLoading = useAtomValue(dayLoadingAtom);
  const { data, historySource } = useAtomValue(dayDataAtom);

  useEffect(() => {
    if (!visible) {
      return undefined;
    }

    void ensureDay(date);

    if (!prefetchPrevious) {
      return undefined;
    }

    return scheduleIdleTask(() => {
      void ensureDay(shiftDate(date, -1));
    });
  }, [date, revision, visible, prefetchPrevious, ensureDay]);

  return { data, historySource, context, loadError, isLoaded, isLoading };
}
