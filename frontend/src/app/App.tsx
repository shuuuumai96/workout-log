import { useAtomValue, useSetAtom } from 'jotai';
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
  loadExerciseLibrary,
  loadExerciseSelection,
} from '../features/exercises';
import { History } from '../features/history';
import { Home } from '../features/home';
import { Record } from '../features/record';
import { Settings } from '../features/settings';
import { loadTemplateLibrary, MenuBoard } from '../features/templates';
import { RestTimer } from '../features/timer';
import {
  clearRecordPreviewAtom,
  ensureRecordDayAtom,
  historyPageResource,
  homeOverviewResource,
  journalReadyAtom,
  journalRevisionAtom,
} from '../journal';
import { DEFAULT_HISTORY_LIMIT } from '../lib/earlyFetch';
import { registerAndroidBackHandler } from '../lib/nativeBridge';
import { AppHeader } from './AppHeader';
import { DraftNotice } from './DraftNotice';
import { JournalFeedback } from './JournalFeedback';
import {
  parseRouteLocation,
  RECORD_ROUTE_PATHS,
  ROUTE_PATHS,
} from './routeParams';
import { ROUTE_FALLBACK, SettingsSubPage } from './SettingsSubPage';
import { usePageMotion } from './usePageMotion';

const ExerciseLibrary = lazy(loadExerciseLibrary);
const ExerciseSelection = lazy(loadExerciseSelection);
const TemplateLibrary = lazy(loadTemplateLibrary);

type RoutePrefetchContext = {
  revision: number;
  date: string;
  ensureRecordDay: (date: string) => Promise<void>;
};

type RoutePrefetcher = (context: RoutePrefetchContext) => void;

const ROUTE_PREFETCHERS: Record<string, RoutePrefetcher> = {
  [ROUTE_PATHS.home]: ({ revision }) => {
    const today = localDate();

    void homeOverviewResource
      .load({ today, month: today.slice(0, 7) }, revision)
      .catch(() => undefined);
  },
  [ROUTE_PATHS.record]: ({ date, ensureRecordDay }) => {
    void ensureRecordDay(date);
  },
  [ROUTE_PATHS.history]: ({ revision }) => {
    void historyPageResource
      .load({ completion: 'all', limit: DEFAULT_HISTORY_LIMIT }, revision)
      .catch(() => undefined);
  },
};

const renderRestTimer = (props: {
  shown: boolean;
  exerciseId?: string;
  exerciseName?: string;
  exerciseRestSeconds?: number;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
  autoStartTrigger?: { id: number; seconds: number } | null;
}) => <RestTimer {...props} />;

export default function App() {
  const ready = useAtomValue(journalReadyAtom);
  const revision = useAtomValue(journalRevisionAtom);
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

  const pageContent = usePageMotion(pathname);
  const scrollArea = useRef<HTMLElement>(null);
  const navigate = useNavigate();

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
  const { date, historyView, historyMetric } = parseRouteLocation(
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
      if (!ready || !Object.hasOwn(ROUTE_PREFETCHERS, path)) {
        return;
      }

      ROUTE_PREFETCHERS[path]({ revision, date, ensureRecordDay });
    },
    [ready, revision, date, ensureRecordDay],
  );

  useLayoutEffect(() => {
    // 新しい画面を描画する前に位置を確定し、途中の位置が一瞬見えるのを防ぐ。
    const target = document.getElementById(location.hash.slice(1));

    if (target) {
      target.scrollIntoView({ block: 'start', behavior: 'instant' });
    } else {
      scrollArea.current?.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [location.key, location.hash, waitingForJournal]);

  function openSelection(value: string) {
    setDate(value);
    navigate(`${ROUTE_PATHS.recordExercises}?date=${value}`);
  }

  function selectDate(value: string) {
    setDate(value);
    navigate(`${ROUTE_PATHS.record}?date=${value}`);
  }

  const backToSettings = () => navigate(ROUTE_PATHS.settings);

  return (
    <>
      <AppHeader
        pathname={pathname}
        date={date}
        onPrefetchRoute={prefetchRoute}
      />
      <main
        ref={scrollArea}
        className="app-scroll isolate overflow-x-hidden overflow-y-auto overscroll-y-none [scrollbar-gutter:stable]"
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
          {waitingForJournal && (
            <p className="loading-message py-8 text-center text-app-ink/55">
              記録を読み込んでいます…
            </p>
          )}
          {ready && (
            <>
              {pathname === ROUTE_PATHS.home && (
                <Home
                  onSelectDate={selectDate}
                  onStartRecord={openSelection}
                  onOpenAnalytics={(metric) =>
                    navigate(
                      `${ROUTE_PATHS.history}?tab=analysis&metric=${metric}`,
                    )
                  }
                  renderMenuBoard={(today) => (
                    <MenuBoard
                      date={today}
                      onApplied={(appliedDate, firstLinkId) => {
                        setDate(appliedDate);
                        navigate(
                          `${ROUTE_PATHS.record}?date=${appliedDate}#exercise-${firstLinkId}`,
                        );
                      }}
                      onManageTemplates={() => navigate(ROUTE_PATHS.templates)}
                    />
                  )}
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
                    renderTimer={renderRestTimer}
                    renderMenuBoard={({
                      date: targetDate,
                      onApplied,
                      onClose,
                    }) => (
                      <MenuBoard
                        date={targetDate}
                        applyLabel="このメニューを追加"
                        variant="sheet"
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
                <Suspense fallback={ROUTE_FALLBACK}>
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
                <History
                  onSelectDate={selectDate}
                  initialView={historyView}
                  initialMetric={historyMetric}
                />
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
    </>
  );
}
