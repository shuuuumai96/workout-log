import { useAtomValue, useSetAtom } from 'jotai';
import { Button } from 'konsta/react';
import { AppHeader } from './AppHeader';
import { DraftNotice } from './DraftNotice';
import { JournalFeedback } from './JournalFeedback';
import { clearRecordPreviewAtom, journalReadyAtom } from '../journal';
import {
  lazy,
  Suspense,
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
import { usePageMotion } from './usePageMotion';

const ExerciseLibrary = lazy(loadExerciseLibrary);
const ExerciseSelection = lazy(loadExerciseSelection);
const TemplateLibrary = lazy(loadTemplateLibrary);

const renderRestTimer = (props: {
  shown: boolean;
  exerciseId?: string;
  exerciseName?: string;
  exerciseRestSeconds?: number;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
  autoStartTrigger?: { id: number; seconds: number } | null;
}) => <RestTimer {...props} />;

const RECORD_PATHS = new Set(['/record', '/record/exercises']);
const ROUTE_FALLBACK = (
  <p className="loading-message py-8 text-center text-app-ink/55" role="status">
    画面を読み込んでいます…
  </p>
);

export default function App() {
  const ready = useAtomValue(journalReadyAtom);
  const clearPreview = useSetAtom(clearRecordPreviewAtom);
  const [rememberedDate, setDate] = useState(localDate);
  const location = useLocation();
  const { pathname } = location;
  const settingsVisible = pathname === '/settings';
  const waitingForJournal = !ready && !settingsVisible;
  const recordVisible = pathname === '/record';
  const [recordOpened, setRecordOpened] = useState(recordVisible);

  if (recordVisible && !recordOpened) {
    setRecordOpened(true);
  }

  const pageContent = usePageMotion(pathname);
  const scrollArea = useRef<HTMLElement>(null);
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const dateParameter = searchParams.get('date');
  const historyInitialView =
    searchParams.get('tab') === 'analysis' ? 'analysis' : 'history';
  const historyMetricParam = searchParams.get('metric');
  const historyInitialMetric =
    historyMetricParam === 'sets' ||
    historyMetricParam === 'volume' ||
    historyMetricParam === 'days' ||
    historyMetricParam === 'cardio'
      ? historyMetricParam
      : 'sets';
  const parsedDate =
    dateParameter && /^\d{4}-\d{2}-\d{2}$/.test(dateParameter)
      ? new Date(`${dateParameter}T12:00:00Z`)
      : null;
  const date =
    parsedDate &&
    Number.isFinite(parsedDate.getTime()) &&
    parsedDate.toISOString().slice(0, 10) === dateParameter
      ? dateParameter!
      : rememberedDate;

  useEffect(() => {
    if (!RECORD_PATHS.has(pathname)) {
      clearPreview();
    }
  }, [pathname, clearPreview]);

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
    navigate(`/record/exercises?date=${value}`);
  }

  function selectDate(value: string) {
    setDate(value);
    navigate(`/record?date=${value}`);
  }

  return (
    <>
      <AppHeader pathname={pathname} date={date} />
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
              onManage={() => navigate('/exercises')}
              onManageTemplates={() => navigate('/templates')}
            />
          )}
          {waitingForJournal && (
            <p className="loading-message py-8 text-center text-app-ink/55">
              記録を読み込んでいます…
            </p>
          )}
          {ready && (
            <>
              {pathname === '/' && (
                <Home
                  onSelectDate={selectDate}
                  onStartRecord={openSelection}
                  onOpenAnalytics={(metric) =>
                    navigate(`/history?tab=analysis&metric=${metric}`)
                  }
                  renderMenuBoard={(today) => (
                    <MenuBoard
                      date={today}
                      onApplied={(appliedDate, firstLinkId) => {
                        setDate(appliedDate);
                        navigate(
                          `/record?date=${appliedDate}#exercise-${firstLinkId}`,
                        );
                      }}
                      onManageTemplates={() => navigate('/templates')}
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
                      navigate(`/record?date=${value}`, { replace: true });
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
                          navigate('/templates');
                        }}
                      />
                    )}
                  />
                </div>
              )}
              {pathname === '/record/exercises' && (
                <Suspense fallback={ROUTE_FALLBACK}>
                  <ExerciseSelection
                    date={date}
                    onBack={() => selectDate(date)}
                    onSelected={(linkId) => {
                      setDate(date);
                      navigate(`/record?date=${date}#exercise-${linkId}`);
                    }}
                  />
                </Suspense>
              )}
              {pathname === '/history' && (
                <History
                  onSelectDate={selectDate}
                  initialView={historyInitialView}
                  initialMetric={historyInitialMetric}
                />
              )}
              {pathname === '/exercises' && (
                <>
                  <Button
                    rounded
                    large
                    inline
                    clear
                    className="back-link mb-3"
                    onClick={() => navigate('/settings')}
                  >
                    ‹ 設定に戻る
                  </Button>
                  <Suspense fallback={ROUTE_FALLBACK}>
                    <ExerciseLibrary />
                  </Suspense>
                </>
              )}
              {pathname === '/templates' && (
                <>
                  <Button
                    rounded
                    large
                    inline
                    clear
                    className="back-link mb-3"
                    onClick={() => navigate('/settings')}
                  >
                    ‹ 設定に戻る
                  </Button>
                  <Suspense fallback={ROUTE_FALLBACK}>
                    <TemplateLibrary />
                  </Suspense>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </>
  );
}
