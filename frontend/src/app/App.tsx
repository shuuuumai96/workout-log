import { Button } from 'konsta/react';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { localDate } from '../../../shared/domain';
import {
  ListPageSkeleton,
  StartupSkeleton,
  type StartupSkeletonVariant,
} from '../components/LoadingSkeleton';
import { UndoToast } from '../components/UndoToast';
import {
  loadExerciseLibrary,
  loadExerciseSelection,
} from '../features/exercises';
import {
  History,
  loadAnalysisPage,
  preloadAnalysisChunks,
} from '../features/history';
import { Home } from '../features/home';
import { Record } from '../features/record';
import { Settings } from '../features/settings';
import {
  HomeMenuBoard,
  loadTemplateLibrary,
  RecordMenuBoardSheet,
} from '../features/templates';
import { RestTimer } from '../features/timer';
import {
  clearRecordPreviewAtom,
  dismissUndoToastAtom,
  ensureRecordDayAtom,
  journalErrorAtom,
  journalLoadFailedAtom,
  journalReadyAtom,
  journalRevisionAtom,
  keepAwakeAtom,
  prefetchRouteView,
  restTimerRunningAtom,
  retryJournalAtom,
  undoToastAtom,
} from '../journal';
import { registerAndroidBackHandler } from '../lib/nativeBridge';
import { prefersReducedMotion } from '../lib/useReducedMotion';
import { AppHeader } from './AppHeader';
import { DraftNotice } from './DraftNotice';
import { JournalFeedback } from './JournalFeedback';
import {
  parseRouteLocation,
  RECORD_ROUTE_PATHS,
  ROUTE_PATHS,
} from './routeParams';
import { SettingsSubPage } from './SettingsSubPage';
import { usePageMotion } from './usePageMotion';
import { useScreenWakeLock } from './useScreenWakeLock';

const AnalysisPage = lazy(loadAnalysisPage);
const ExerciseLibrary = lazy(loadExerciseLibrary);
const ExerciseSelection = lazy(loadExerciseSelection);
const TemplateLibrary = lazy(loadTemplateLibrary);

const TAB_SCROLL_KEYS = new Set<string>([
  ROUTE_PATHS.home,
  ROUTE_PATHS.record,
  ROUTE_PATHS.history,
  ROUTE_PATHS.analysis,
  ROUTE_PATHS.settings,
]);

const renderRestTimer = (props: {
  shown: boolean;
  exerciseId?: string;
  exerciseName?: string;
  exerciseRestSeconds?: number;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
  autoStartTrigger?: { id: number; seconds: number } | null;
}) => <RestTimer {...props} />;

function UndoToastHost() {
  const toast = useAtomValue(undoToastAtom);
  const dismiss = useSetAtom(dismissUndoToastAtom);

  if (!toast) {
    return null;
  }

  return (
    <UndoToast
      key={toast.id}
      message={toast.message}
      actionLabel={toast.actionLabel}
      durationMs={toast.durationMs}
      onUndo={() => {
        dismiss(toast.id);
        toast.onUndo();
      }}
      onDismiss={() => dismiss(toast.id)}
    />
  );
}

function resolveStartupSkeletonVariant(
  pathname: string,
): StartupSkeletonVariant {
  if (pathname === ROUTE_PATHS.home) {
    return 'home';
  }

  if (pathname === ROUTE_PATHS.record) {
    return 'record';
  }

  if (pathname === ROUTE_PATHS.history) {
    return 'history';
  }

  if (pathname === ROUTE_PATHS.analysis) {
    return 'analysis';
  }

  return 'list';
}

export default function App() {
  const store = useStore();
  const ready = useAtomValue(journalReadyAtom);
  const loadFailed = useAtomValue(journalLoadFailedAtom);
  const journalError = useAtomValue(journalErrorAtom);
  const retryJournal = useSetAtom(retryJournalAtom);
  const keepAwake = useAtomValue(keepAwakeAtom);
  const restTimerRunning = useAtomValue(restTimerRunningAtom);
  const clearPreview = useSetAtom(clearRecordPreviewAtom);
  const ensureRecordDay = useSetAtom(ensureRecordDayAtom);
  const [rememberedDate, setDate] = useState(localDate);
  const location = useLocation();
  const { pathname } = location;
  const settingsVisible = pathname === ROUTE_PATHS.settings;
  const waitingForJournal = !ready && !settingsVisible;
  const recordVisible = pathname === ROUTE_PATHS.record;
  const [recordOpened, setRecordOpened] = useState(recordVisible);

  if (recordVisible && !recordOpened) {
    setRecordOpened(true);
  }

  useScreenWakeLock({
    enabled: keepAwake,
    active: RECORD_ROUTE_PATHS.has(pathname) || restTimerRunning,
    idleExempt: restTimerRunning,
  });

  const pageContent = usePageMotion(pathname);
  const scrollArea = useRef<HTMLElement>(null);
  const tabScrollTopRef = useRef(new Map<string, number>());
  const activePathnameRef = useRef(pathname);
  const navigate = useNavigate();

  activePathnameRef.current = pathname;

  useEffect(
    () =>
      registerAndroidBackHandler(() => {
        const openDialog =
          document.querySelector<HTMLDialogElement>('dialog[open]');

        if (openDialog) {
          openDialog.dispatchEvent(new Event('cancel', { cancelable: true }));

          return true;
        }

        if (pathname !== ROUTE_PATHS.home) {
          navigate(-1);

          return true;
        }

        return false;
      }),
    [navigate, pathname],
  );
  const { date, analysisMetric, analysisExerciseId } = parseRouteLocation(
    location.search,
    rememberedDate,
  );

  useEffect(() => {
    if (!RECORD_ROUTE_PATHS.has(pathname)) {
      clearPreview();
    }
  }, [pathname, clearPreview]);

  const prefetchRoute = useCallback(
    (path: string) => {
      if (!ready) {
        return;
      }

      if (path === ROUTE_PATHS.record) {
        void ensureRecordDay(date);

        return;
      }

      if (path === ROUTE_PATHS.analysis) {
        preloadAnalysisChunks();
      }

      // 保存完了ごとの最上位 App 再描画を避けるため、revision は購読せず呼び出し時に取得する。
      prefetchRouteView(path, { revision: store.get(journalRevisionAtom) });
    },
    [ready, store, date, ensureRecordDay],
  );

  const handleScroll = useCallback(() => {
    const currentPath = activePathnameRef.current;

    if (!TAB_SCROLL_KEYS.has(currentPath) || !scrollArea.current) {
      return;
    }

    tabScrollTopRef.current.set(currentPath, scrollArea.current.scrollTop);
  }, []);

  const handleRepressActiveTab = useCallback(() => {
    tabScrollTopRef.current.set(pathname, 0);
    scrollArea.current?.scrollTo({
      top: 0,
      left: 0,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }, [pathname]);

  useLayoutEffect(() => {
    // 新しい画面を描画する前に位置を確定し、途中の位置が一瞬見えるのを防ぐ。
    const target = document.getElementById(location.hash.slice(1));

    if (target) {
      target.scrollIntoView({ block: 'start', behavior: 'instant' });

      return;
    }

    const savedScrollTop = TAB_SCROLL_KEYS.has(pathname)
      ? (tabScrollTopRef.current.get(pathname) ?? 0)
      : 0;

    scrollArea.current?.scrollTo({
      top: savedScrollTop,
      left: 0,
      behavior: 'instant',
    });
  }, [location.key, location.hash, pathname, waitingForJournal]);

  function openSelection(value: string) {
    setDate(value);
    navigate(`${ROUTE_PATHS.recordExercises}?date=${value}`);
  }

  function selectDate(value: string) {
    setDate(value);
    navigate(`${ROUTE_PATHS.record}?date=${value}`);
  }

  const openExerciseAnalysis = useCallback(
    (exerciseId: string) => {
      preloadAnalysisChunks();
      navigate(
        `${ROUTE_PATHS.analysis}?exercise=${encodeURIComponent(exerciseId)}`,
      );
    },
    [navigate],
  );

  const backToSettings = () => navigate(ROUTE_PATHS.settings);

  return (
    <>
      <AppHeader
        pathname={pathname}
        date={date}
        onPrefetchRoute={prefetchRoute}
        onRepressActiveTab={handleRepressActiveTab}
      />
      <main
        ref={scrollArea}
        onScroll={handleScroll}
        className="app-scroll isolate overflow-x-hidden overflow-y-auto overscroll-y-none scrollbar-gutter-stable"
      >
        <div
          ref={pageContent}
          className="app-main page-content mx-auto max-w-3xl px-4 pt-4 pb-safe-28"
        >
          <JournalFeedback />
          <DraftNotice />
          {settingsVisible && (
            <Settings
              onManage={() => navigate(ROUTE_PATHS.exercises)}
              onManageTemplates={() => navigate(ROUTE_PATHS.templates)}
            />
          )}
          {waitingForJournal && !loadFailed && (
            <StartupSkeleton
              variant={resolveStartupSkeletonVariant(pathname)}
            />
          )}
          {waitingForJournal && loadFailed && !journalError && (
            <section className="my-4 space-y-3 rounded-2xl bg-app-panel p-6 text-center ring-1 ring-app-ink/6">
              <p className="m-0 text-sm font-medium text-app-ink/75">
                記録を読み込めませんでした
              </p>
              <Button rounded inline onClick={() => void retryJournal()}>
                再読み込み
              </Button>
            </section>
          )}
          {ready && (
            <>
              {pathname === ROUTE_PATHS.home && (
                <Home
                  onSelectDate={selectDate}
                  onStartRecord={openSelection}
                  onOpenAnalytics={(metric) =>
                    navigate(`${ROUTE_PATHS.analysis}?metric=${metric}`)
                  }
                  menuBoard={
                    <HomeMenuBoard
                      date={localDate()}
                      onApplied={(appliedDate, firstLinkId) => {
                        setDate(appliedDate);
                        navigate(
                          `${ROUTE_PATHS.record}?date=${appliedDate}#exercise-${firstLinkId}`,
                        );
                      }}
                      onManageTemplates={() => navigate(ROUTE_PATHS.templates)}
                    />
                  }
                />
              )}
              {recordOpened && (
                <div hidden={!recordVisible}>
                  <Record
                    date={date}
                    visible={recordVisible}
                    onDateChange={(value) => {
                      setDate(value);
                      navigate(`${ROUTE_PATHS.record}?date=${value}`, {
                        replace: true,
                      });
                    }}
                    onPickExercise={() => openSelection(date)}
                    onOpenExerciseAnalysis={openExerciseAnalysis}
                    renderTimer={renderRestTimer}
                    renderMenuBoard={({
                      date: targetDate,
                      onApplied,
                      onClose,
                    }) => (
                      <RecordMenuBoardSheet
                        date={targetDate}
                        onApplied={(_appliedDate, firstLinkId) =>
                          onApplied(firstLinkId)
                        }
                        onManageTemplates={() => {
                          onClose();
                          navigate(ROUTE_PATHS.templates);
                        }}
                      />
                    )}
                  />
                </div>
              )}
              {pathname === ROUTE_PATHS.recordExercises && (
                <Suspense
                  fallback={
                    <ListPageSkeleton
                      className="loading-message"
                      label="種目一覧を読み込んでいます…"
                    />
                  }
                >
                  <ExerciseSelection
                    date={date}
                    onBack={() => selectDate(date)}
                    onSelected={(linkId) => {
                      setDate(date);
                      navigate(
                        `${ROUTE_PATHS.record}?date=${date}#exercise-${linkId}`,
                      );
                    }}
                  />
                </Suspense>
              )}
              {pathname === ROUTE_PATHS.history && (
                <History onSelectDate={selectDate} />
              )}
              {pathname === ROUTE_PATHS.analysis && (
                <Suspense
                  fallback={
                    <StartupSkeleton
                      variant="analysis"
                      className="loading-message"
                      label="分析画面を読み込んでいます…"
                    />
                  }
                >
                  <AnalysisPage
                    key={`${analysisMetric}:${analysisExerciseId}`}
                    onSelectDate={selectDate}
                    initialMetric={analysisMetric}
                    initialExerciseId={analysisExerciseId}
                  />
                </Suspense>
              )}
              {pathname === ROUTE_PATHS.exercises && (
                <SettingsSubPage onBack={backToSettings}>
                  <ExerciseLibrary />
                </SettingsSubPage>
              )}
              {pathname === ROUTE_PATHS.templates && (
                <SettingsSubPage onBack={backToSettings}>
                  <TemplateLibrary />
                </SettingsSubPage>
              )}
            </>
          )}
        </div>
      </main>
      <UndoToastHost />
    </>
  );
}
