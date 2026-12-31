import { atom } from 'jotai/vanilla';
import { emptyState } from '../../../shared/state';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import {
  bootstrapCache,
  dayContextsBaseAtom,
  dayLoadErrorsBaseAtom,
  errorMessage,
  journalAtom,
  loadedDaysAtom,
  loadingAtom,
  previewBaseAtom,
} from './journalCoreAtoms';
import { fetchBootstrap } from './journalPersistence';
import {
  extractBootstrap,
  retainDaySlices,
  type WorkingSnapshot,
} from './snapshotSlices';
import { clearViewCaches } from './viewCache';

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
