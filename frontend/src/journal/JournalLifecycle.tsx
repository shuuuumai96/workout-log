import { useStore } from 'jotai';
import { useEffect } from 'react';
import { localDate } from '../../../shared/domain';
import { DEFAULT_HISTORY_LIMIT } from '../lib/earlyFetch';
import { isExpectedRequestError, logClassifiedError } from '../lib/logger';
import { DRAFT_SAVE_WARNING_MESSAGE } from './draftStorage';
import { retryJournalAtom, saveJournalAtom } from './journalAtoms';
import { loadJournalAtom } from './journalBootstrapAtoms';
import {
  draftWriteQueue,
  flushSnapshotCache,
  journalAtom,
  journalAutosaveAtom,
  journalDirtyAtom,
  journalReadyAtom,
  journalRevisionAtom,
  journalStatusAtom,
} from './journalCoreAtoms';
import { ensureRecordDayAtom } from './recordDayAtoms';
import {
  historyPageResource,
  homeOverviewResource,
  scheduleIdleTask,
} from './viewCache';
import type { JournalStatus } from './status';

const DEFAULT_AUTOSAVE_DELAY_MS = 700;

function resolveAutosaveDelayMs(explicit?: number): number {
  if (
    typeof explicit === 'number' &&
    Number.isFinite(explicit) &&
    explicit >= 0
  ) {
    return explicit;
  }

  const override = (
    window as Window & { __WORKOUT_AUTOSAVE_DELAY_MS__?: unknown }
  ).__WORKOUT_AUTOSAVE_DELAY_MS__;

  return typeof override === 'number' &&
    Number.isFinite(override) &&
    override >= 0
    ? override
    : DEFAULT_AUTOSAVE_DELAY_MS;
}

const PRIMARY_WARMUP_TIMEOUT_MS = 2000;
const PRIMARY_WARMUP_FALLBACK_MS = 600;
const SECONDARY_WARMUP_TIMEOUT_MS = 4000;
const SECONDARY_WARMUP_FALLBACK_MS = 1800;
const BEFORE_UNLOAD_EVENT = 'beforeunload';
const PAGE_HIDE_EVENT = 'pagehide';
const ONLINE_EVENT = 'online';
const VISIBILITY_CHANGE_EVENT = 'visibilitychange';
const HIDDEN_VISIBILITY_STATE = 'hidden';
const ONLINE_RETRY_STATUSES = new Set<JournalStatus>(['offline', 'loadFailed']);

/**
 * アプリ全体の同期ライフサイクルを司るヘッドレスコンポーネント。
 * - 入力停止から一定時間（既定 700ms）後に自動保存を発火する。
 * - `beforeunload` / `pagehide` / `visibilitychange(hidden)` で遅延中の下書きを即時退避し、
 *   バックグラウンド遷移時は保留中の保存も前倒し実行してモバイルでの取りこぼしを防ぐ。
 * - `online` 復帰時にオフライン／初回読込失敗状態を自動再試行し、アイドル時に主要ビューを段階的に温める。
 */
export function JournalLifecycle({
  autosaveDelayMs,
}: {
  autosaveDelayMs?: number;
} = {}) {
  const store = useStore();

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function scheduleSave() {
      clearTimeout(timeout);
      if (store.get(journalAutosaveAtom)) {
        timeout = setTimeout(
          () => void store.set(saveJournalAtom),
          resolveAutosaveDelayMs(autosaveDelayMs),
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
    const unsubscribeDraftError = draftWriteQueue.onWriteError(() => {
      store.set(journalAtom, (current) =>
        current.edit && !current.error
          ? { ...current, error: DRAFT_SAVE_WARNING_MESSAGE }
          : current,
      );
    });
    let cancelWarmup: (() => void) | undefined;
    let cancelSecondaryWarmup: (() => void) | undefined;
    let warmedOnce = false;

    function runSecondaryWarmup() {
      const latestRevision = store.get(journalRevisionAtom);

      void historyPageResource
        .load(
          { completion: 'all', limit: DEFAULT_HISTORY_LIMIT },
          latestRevision,
        )
        .catch((error) => {
          logClassifiedError(
            '履歴一覧の事前読み込みに失敗しました',
            error,
            isExpectedRequestError,
          );
        });
    }

    function runPrimaryWarmup() {
      const latestRevision = store.get(journalRevisionAtom);
      const today = localDate();

      void homeOverviewResource
        .load({ today, month: today.slice(0, 7) }, latestRevision)
        .catch((error) => {
          logClassifiedError(
            'ホーム概要の事前読み込みに失敗しました',
            error,
            isExpectedRequestError,
          );
        });
      void store.set(ensureRecordDayAtom, today);

      // 履歴一覧はデータ量が大きいため、初期表示と軽いスライスが落ち着いてから温める
      cancelSecondaryWarmup = scheduleIdleTask(
        runSecondaryWarmup,
        SECONDARY_WARMUP_TIMEOUT_MS,
        SECONDARY_WARMUP_FALLBACK_MS,
      );
    }

    function scheduleInitialWarmup() {
      if (warmedOnce || !store.get(journalReadyAtom)) {
        return;
      }

      warmedOnce = true;

      cancelWarmup?.();
      cancelSecondaryWarmup?.();
      cancelWarmup = scheduleIdleTask(
        runPrimaryWarmup,
        PRIMARY_WARMUP_TIMEOUT_MS,
        PRIMARY_WARMUP_FALLBACK_MS,
      );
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
      unsubscribeDraftError();
      unsubscribeReady();
      cancelWarmup?.();
      cancelSecondaryWarmup?.();
      clearTimeout(timeout);
      flushSnapshotCache();
      window.removeEventListener(BEFORE_UNLOAD_EVENT, preventUnload);
      window.removeEventListener(PAGE_HIDE_EVENT, flushSnapshotCache);
      window.removeEventListener(ONLINE_EVENT, retryOnOnline);
      document.removeEventListener(VISIBILITY_CHANGE_EVENT, flushOnHidden);
    };
  }, [store, autosaveDelayMs]);

  return null;
}
