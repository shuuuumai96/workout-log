import { resetEarlyFetches } from '../lib/earlyFetch';
import {
  evictBootstrapCache,
  localStorageBootstrapCache,
} from './bootstrapCache';
import { draftWriteQueue } from './journalCoreAtoms';
import {
  clearPendingBootstrapPreload,
  preloadBootstrap,
} from './journalPersistence';
import { clearInflightDayRequests } from './recordDayAtoms';
import { clearViewCaches, preloadInitialRoute } from './viewCache';

export { JournalLifecycle } from './JournalLifecycle';

export { clearDraft, readDrafts, restoreDraft } from './draftStorage';

export {
  dayContextsAtom,
  dayLoadErrorsAtom,
  exercisesAtom,
  journalDataAtom,
  journalDirtyAtom,
  journalErrorAtom,
  journalLoadFailedAtom,
  journalReadyAtom,
  journalReviewAtom,
  journalRevisionAtom,
  journalStatusAtom,
  loadedRecordDaysAtom,
  loadingRecordDaysAtom,
  settingsAtom,
  templateExercisesAtom,
  workoutTemplatesAtom,
} from './journalCoreAtoms';

export {
  clearJournalErrorAtom,
  retryJournalAtom,
  updateJournalAtom,
} from './journalAtoms';

export { loadJournalAtom } from './journalBootstrapAtoms';

export {
  resolveConflictAtom,
  resumeDraftAtom,
  reviewConflictAtom,
} from './journalRecoveryAtoms';

export {
  ensureExerciseContextAtom,
  ensureRecordDayAtom,
} from './recordDayAtoms';

export {
  fetchHistoryPage,
  fetchWorkoutCalendar,
  type AnalyticsExerciseDetailData,
  type AnalyticsOverviewData,
} from './journalPersistence';

export {
  clearRecordPreviewAtom,
  recordPreviewAtom,
  stageRecordAtom,
  updateRecordAtom,
  updateSetAtom,
  updateWorkoutNotesAtom,
} from './recordPreviewAtoms';

export {
  applyTemplateToDate,
  captureTemplateSnapshot,
  clonedSet,
  copyableSetValues,
  copyDayMenuToDate,
  deleteTemplate,
  freshSet,
  restoreDeletedTemplate,
  saveSessionAsTemplate,
  saveTemplate,
  selectExerciseOnDate,
  type DayMenuCopyEntry,
  type DeletedTemplateSnapshot,
} from './recordState';

export {
  journalStatus,
  type JournalStatus,
  type JournalStatusTone,
} from './status';

export { changeThemeAtom, themeAtom, themes, type Theme } from './themeAtoms';

export {
  changeKeepAwakeAtom,
  keepAwakeAtom,
  restTimerRunningAtom,
} from './wakeLockAtoms';

export {
  dismissUndoToastAtom,
  showUndoToastAtom,
  undoToastAtom,
  type ShowUndoToastInput,
  type UndoToastItem,
} from './undoToastAtoms';

export type { UpdateJournal, UpdateSet } from './types';

export { useStoredDrafts, useViewResource } from './useCachedResource';

export {
  analyticsExerciseDetailResource,
  analyticsOverviewResource,
  EMPTY_HISTORY_PAGE,
  historyPageResource,
  homeOverviewResource,
  prefetchRouteView,
  scheduleIdleTask,
} from './viewCache';

export function preloadInitialJournal(
  pathname: string,
  search: string,
  today: string,
) {
  preloadBootstrap(localStorageBootstrapCache.read());
  preloadInitialRoute(pathname, search, today);
}

/** 接続モード切替時に全キャッシュ・遅延下書きキュー・進行中取得レジストリを消去し、別データソースとの混在を防ぐ。 */
export function resetJournalCaches() {
  draftWriteQueue.cancel();
  clearPendingBootstrapPreload();
  clearInflightDayRequests();
  resetEarlyFetches();
  evictBootstrapCache();
  clearViewCaches();
}
