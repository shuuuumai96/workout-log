import {
  evictBootstrapCache,
  localStorageBootstrapCache,
} from './bootstrapCache';
import { preloadBootstrap } from './journalPersistence';
import { clearViewCaches, preloadInitialRoute } from './viewCache';

export { JournalLifecycle } from './JournalLifecycle';

export { clearDraft, readDrafts } from './draftStorage';

export {
  dayContextsAtom,
  dayLoadErrorsAtom,
  exercisesAtom,
  journalDataAtom,
  journalDirtyAtom,
  journalErrorAtom,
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
  loadJournalAtom,
  resolveConflictAtom,
  resumeDraftAtom,
  retryJournalAtom,
  reviewConflictAtom,
  updateJournalAtom,
} from './journalAtoms';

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
  addToDate,
  applyTemplateToDate,
  clonedSet,
  copyableSetValues,
  deleteTemplate,
  freshSet,
  saveSessionAsTemplate,
  saveTemplate,
  selectExerciseOnDate,
  type TemplateExerciseDraft,
} from './recordState';

export {
  journalStatus,
  type JournalStatus,
  type JournalStatusTone,
} from './status';

export { changeThemeAtom, themeAtom, themes, type Theme } from './themeAtoms';

export type { UpdateJournal, UpdateSet } from './types';

export { useCachedResource } from './useCachedResource';

export {
  getCachedAnalyticsExerciseDetail,
  getCachedAnalyticsOverview,
  getCachedHistoryPage,
  getCachedHomeOverview,
  loadAnalyticsExerciseDetailCached,
  loadAnalyticsOverviewCached,
  loadHistoryPageCached,
  loadHomeOverviewCached,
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

/** 接続モード切替時に全キャッシュを消去し、別データソースとの混在を防ぐ。 */
export function resetJournalCaches() {
  evictBootstrapCache();
  clearViewCaches();
}
