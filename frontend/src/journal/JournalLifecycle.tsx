import { useStore } from 'jotai';
import { useEffect } from 'react';
import { localDate } from '../../../shared/domain';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import {
  loadJournalAtom,
  retryJournalAtom,
  saveJournalAtom,
} from './journalAtoms';
import {
  flushSnapshotCache,
  journalAutosaveAtom,
  journalDirtyAtom,
  journalReadyAtom,
  journalRevisionAtom,
  journalStatusAtom,
} from './journalCoreAtoms';
import { ensureRecordDayAtom } from './recordDayAtoms';
import {
  loadHistoryPageCached,
  loadHomeOverviewCached,
  scheduleIdleTask,
} from './viewCache';
import type { JournalStatus } from './status';

const AUTOSAVE_DELAY_MS = 700;
const BEFORE_UNLOAD_EVENT = 'beforeunload';
const PAGE_HIDE_EVENT = 'pagehide';
const ONLINE_EVENT = 'online';
const VISIBILITY_CHANGE_EVENT = 'visibilitychange';
const HIDDEN_VISIBILITY_STATE = 'hidden';
const ONLINE_RETRY_STATUSES = new Set<JournalStatus>(['offline', 'loadFailed']);

export function JournalLifecycle() {
  const store = useStore();

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function scheduleSave() {
      clearTimeout(timeout);
      if (store.get(journalAutosaveAtom)) {
        timeout = setTimeout(
          () => void store.set(saveJournalAtom),
          AUTOSAVE_DELAY_MS,
        );
      }
    }

    function preventUnload(event: BeforeUnloadEvent) {
      flushSnapshotCache();
      if (store.get(journalDirtyAtom)) {
        event.preventDefault();
      }
    }

    function flushOnHidden() {
      if (document.visibilityState === HIDDEN_VISIBILITY_STATE) {
        flushSnapshotCache();
        if (store.get(journalAutosaveAtom)) {
          clearTimeout(timeout);
          void store.set(saveJournalAtom);
        }
      }
    }

    function retryOnOnline() {
      if (ONLINE_RETRY_STATUSES.has(store.get(journalStatusAtom))) {
        void store.set(retryJournalAtom);
      }
    }

    const unsubscribe = store.sub(journalAutosaveAtom, scheduleSave);
    let cancelWarmup: (() => void) | undefined;
    let warmedOnce = false;

    function scheduleInitialWarmup() {
      if (warmedOnce || !store.get(journalReadyAtom)) {
        return;
      }

      warmedOnce = true;
      const revision = store.get(journalRevisionAtom);

      cancelWarmup?.();
      cancelWarmup = scheduleIdleTask(() => {
        const today = localDate();

        void loadHomeOverviewCached(today, today.slice(0, 7), revision).catch(
          (error) => {
            logClassifiedError(
              'ホーム概要の事前読み込みに失敗しました',
              error,
              isExpectedRequestError,
            );
          },
        );
        void store.set(ensureRecordDayAtom, today);
        void loadHistoryPageCached(
          { completion: 'all', limit: '40' },
          revision,
        ).catch((error) => {
          logClassifiedError(
            '履歴一覧の事前読み込みに失敗しました',
            error,
            isExpectedRequestError,
          );
        });
      });
    }

    const unsubscribeReady = store.sub(journalReadyAtom, scheduleInitialWarmup);

    window.addEventListener(BEFORE_UNLOAD_EVENT, preventUnload);
    window.addEventListener(PAGE_HIDE_EVENT, flushSnapshotCache);
    window.addEventListener(ONLINE_EVENT, retryOnOnline);
    document.addEventListener(VISIBILITY_CHANGE_EVENT, flushOnHidden);
    scheduleSave();
    scheduleInitialWarmup();
    void store.set(loadJournalAtom);

    return () => {
      unsubscribe();
      unsubscribeReady();
      cancelWarmup?.();
      clearTimeout(timeout);
      flushSnapshotCache();
      window.removeEventListener(BEFORE_UNLOAD_EVENT, preventUnload);
      window.removeEventListener(PAGE_HIDE_EVENT, flushSnapshotCache);
      window.removeEventListener(ONLINE_EVENT, retryOnOnline);
      document.removeEventListener(VISIBILITY_CHANGE_EVENT, flushOnHidden);
    };
  }, [store]);

  return null;
}
