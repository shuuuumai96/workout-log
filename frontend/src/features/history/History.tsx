import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import { DisclosureChevron } from '../../components/Icons';
import { PageHeading } from '../../components/PageHeading';
import { RetryAlert } from '../../components/RetryAlert';
import {
  copyDayMenuToDate,
  exercisesAtom,
  fetchHistoryPage,
  historyPageResource,
  journalRevisionAtom,
  stageRecordAtom,
  useViewResource,
  type DayMenuCopyEntry,
} from '../../journal';
import { DEFAULT_HISTORY_LIMIT } from '../../lib/earlyFetch';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import type { OverviewMetric } from './analyticsModel';
import {
  buildHistoryDayEntries,
  EMPTY_HISTORY_PAGE,
  mergeHistoryPage,
} from './historyIndex';
import { HistoryList } from './HistoryList';

const loadAnalysisPanel = () => import('./AnalysisPanel');
const loadHistoryChart = () => import('./HistoryChart');
const AnalysisPanel = lazy(loadAnalysisPanel);

export function preloadAnalysisChunks() {
  void loadAnalysisPanel().catch(() => undefined);
  void loadHistoryChart().catch(() => undefined);
}

export type Props = {
  onSelectDate: (date: string) => void;
  initialView?: View;
  initialMetric?: OverviewMetric;
};

type View = 'history' | 'analysis';

type HistoryPeriod = 'all' | 'month' | 'custom';

const HISTORY_RANGE_RESOLVERS: Record<
  HistoryPeriod,
  (state: { month: string; start: string; end: string }) => {
    start: string;
    end: string;
  }
> = {
  all: () => ({ start: '', end: OPEN_DATE_END }),
  month: ({ month }) => {
    if (!month) {
      return { start: '', end: OPEN_DATE_END };
    }

    const [year, monthNumber] = month.split('-').map(Number);

    return {
      start: `${month}-01`,
      end: `${month}-${new Date(year, monthNumber, 0).getDate()}`,
    };
  },
  custom: ({ start, end }) => ({ start, end: end || OPEN_DATE_END }),
};

export default function History({
  onSelectDate,
  initialView = 'history',
  initialMetric = 'sets',
}: Props) {
  const exercises = useAtomValue(exercisesAtom);
  const revision = useAtomValue(journalRevisionAtom);
  const stageRecord = useSetAtom(stageRecordAtom);
  const [view, setView] = useState<View>(initialView);
  const [period, setPeriod] = useState<HistoryPeriod>('all');
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [exerciseId, setExerciseId] = useState('');
  const [muscle, setMuscle] = useState('');
  const [historyCompletion, setHistoryCompletion] = useState('all');
  const [noteQuery, setNoteQuery] = useState('');
  const [debouncedNoteQuery, setDebouncedNoteQuery] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const trimmed = noteQuery.trim();

    if (!trimmed) {
      setDebouncedNoteQuery('');

      return;
    }

    const timer = window.setTimeout(() => {
      setDebouncedNoteQuery(trimmed);
    }, 250);

    return () => window.clearTimeout(timer);
  }, [noteQuery]);

  const { start: rangeStart, end: rangeEnd } = HISTORY_RANGE_RESOLVERS[period]({
    month,
    start,
    end,
  });

  const invalidRange = rangeStart > rangeEnd;

  const historyParams = useMemo(
    () => ({
      start: rangeStart || undefined,
      end: rangeEnd === OPEN_DATE_END ? undefined : rangeEnd,
      exercise_id: exerciseId || undefined,
      muscle: muscle || undefined,
      completion: historyCompletion,
      q: debouncedNoteQuery || undefined,
      limit: DEFAULT_HISTORY_LIMIT,
    }),
    [
      rangeStart,
      rangeEnd,
      exerciseId,
      muscle,
      historyCompletion,
      debouncedNoteQuery,
    ],
  );

  const historyResource = useViewResource(historyPageResource, historyParams, {
    enabled: view === 'history' && !invalidRange,
    revision,
    fallback: EMPTY_HISTORY_PAGE,
    errorMessage: '履歴を読み込めませんでした。',
    logLabel: '履歴一覧の取得に失敗しました',
  });

  const historyData = useMemo(
    () =>
      invalidRange
        ? {
            ...EMPTY_HISTORY_PAGE,
            totalRecordedDays: historyResource.data.totalRecordedDays,
          }
        : historyResource.data,
    [invalidRange, historyResource.data],
  );
  const historyLoaded = invalidRange || historyResource.loaded;
  const exercisesById = useMemo(
    () => new Map(exercises.map((exercise) => [exercise.id, exercise])),
    [exercises],
  );
  const historyDays = useMemo(
    () => buildHistoryDayEntries(historyData, exercisesById),
    [historyData, exercisesById],
  );

  const { setData: setHistoryData, setError: setHistoryError } =
    historyResource;

  const loadMore = useCallback(
    async (untilDate?: string) => {
      if (invalidRange || !historyData.nextCursor || loadingMore) {
        return;
      }

      setLoadingMore(true);
      setHistoryError('');
      try {
        const nextPage = await fetchHistoryPage({
          ...historyParams,
          cursor: historyData.nextCursor,
          until_date: untilDate,
        });

        if (!nextPage) {
          return;
        }

        setHistoryData((current) => mergeHistoryPage(current, nextPage));
      } catch (error) {
        logClassifiedError(
          '履歴の追加読み込みに失敗しました',
          error,
          isExpectedRequestError,
        );
        setHistoryError('過去の記録を追加読み込みできませんでした。');
      } finally {
        setLoadingMore(false);
      }
    },
    [
      invalidRange,
      historyData.nextCursor,
      loadingMore,
      historyParams,
      setHistoryData,
      setHistoryError,
    ],
  );

  const activeFilters = Boolean(
    period !== 'all' ||
    exerciseId ||
    muscle ||
    historyCompletion !== 'all' ||
    debouncedNoteQuery,
  );

  function reset() {
    setPeriod('all');
    setExerciseId('');
    setMuscle('');
    setHistoryCompletion('all');
    setNoteQuery('');
    setDebouncedNoteQuery('');
    setStart('');
    setEnd('');
  }

  const copyDayToToday = useCallback(
    (entries: readonly DayMenuCopyEntry[]) => {
      const today = localDate();
      let firstLinkId: string | undefined;

      stageRecord(today, (draft) => {
        firstLinkId = copyDayMenuToDate(draft, entries, today);
      });
      if (firstLinkId) {
        onSelectDate(today);
      }
    },
    [onSelectDate, stageRecord],
  );

  return (
    <div className="history-page">
      <PageHeading title="履歴" className="mb-3">
        <span className="text-sm text-app-ink/65">
          {historyData.totalRecordedDays}日分
        </span>
      </PageHeading>
      <Segmented
        strong
        rounded
        className="history-tabs mb-3"
        role="tablist"
        aria-label="履歴の表示"
      >
        <SegmentedButton
          id="history-tab"
          role="tab"
          active={view === 'history'}
          aria-selected={view === 'history'}
          aria-controls="history-panel"
          onClick={() => setView('history')}
        >
          記録一覧
        </SegmentedButton>
        <SegmentedButton
          id="analysis-tab"
          role="tab"
          active={view === 'analysis'}
          aria-selected={view === 'analysis'}
          aria-controls="analysis-panel"
          onPointerEnter={preloadAnalysisChunks}
          onFocus={preloadAnalysisChunks}
          onTouchStart={preloadAnalysisChunks}
          onClick={() => {
            preloadAnalysisChunks();
            setView('analysis');
          }}
        >
          分析
        </SegmentedButton>
      </Segmented>

      {view === 'history' ? (
        <>
          <details className="mb-3">
            <summary className="flex min-h-11 list-none items-center justify-between gap-2 rounded-xl px-1 text-sm font-medium text-app-ink/75 [&::-webkit-details-marker]:hidden">
              <span>絞り込み{activeFilters ? '（指定あり）' : ''}</span>
              <DisclosureChevron />
            </summary>
            <div className="history-filters mb-5 space-y-3 rounded-2xl border border-app-ink/[0.07] bg-app-panel p-4">
              <label className="block">
                メモを検索
                <input
                  type="search"
                  aria-label="メモをキーワード検索"
                  placeholder="日別メモ・種目メモ・セットメモから検索"
                  value={noteQuery}
                  onChange={(event) => setNoteQuery(event.target.value)}
                />
              </label>
              <div className="history-basic-filters grid grid-cols-2 gap-3">
                <label>
                  期間
                  <select
                    value={period}
                    onChange={(event) =>
                      setPeriod(event.target.value as HistoryPeriod)
                    }
                  >
                    <option value="all">すべて</option>
                    <option value="month">月を選ぶ</option>
                    <option value="custom">期間を指定</option>
                  </select>
                </label>
                <label>
                  種目
                  <select
                    value={exerciseId}
                    onChange={(event) => setExerciseId(event.target.value)}
                  >
                    <option value="">すべての種目</option>
                    {exercises.map((exercise) => (
                      <option key={exercise.id} value={exercise.id}>
                        {exercise.name}
                        {exercise.is_archived ? '（非表示）' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  部位
                  <select
                    value={muscle}
                    onChange={(event) => setMuscle(event.target.value)}
                  >
                    <option value="">すべての部位</option>
                    {[
                      ...new Set(
                        exercises.map((exercise) => exercise.muscle_group),
                      ),
                    ].map((group) => (
                      <option key={group}>{group}</option>
                    ))}
                  </select>
                </label>
                <label>
                  セットの状態
                  <select
                    value={historyCompletion}
                    onChange={(event) =>
                      setHistoryCompletion(event.target.value)
                    }
                  >
                    <option value="all">すべて</option>
                    <option value="completed">完了済み</option>
                    <option value="incomplete">未完了</option>
                  </select>
                </label>
              </div>
              {period === 'month' && (
                <label className="history-month max-w-xs">
                  対象月
                  <input
                    aria-label="履歴の対象月"
                    type="month"
                    value={month}
                    onChange={(event) => setMonth(event.target.value)}
                  />
                </label>
              )}
              {period === 'custom' && (
                <div className="history-date-filters grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="min-w-0">
                    開始日
                    <input
                      type="date"
                      className="h-11 max-w-full appearance-none"
                      value={start}
                      onChange={(event) => setStart(event.target.value)}
                    />
                  </label>
                  <label className="min-w-0">
                    終了日
                    <input
                      type="date"
                      className="h-11 max-w-full appearance-none"
                      value={end}
                      onChange={(event) => setEnd(event.target.value)}
                    />
                  </label>
                </div>
              )}
              {invalidRange && (
                <p
                  className="history-range-error text-sm text-red-600 dark:text-red-300"
                  role="alert"
                >
                  終了日は開始日以降を選んでください。
                </p>
              )}
            </div>
          </details>

          <div
            role="tabpanel"
            id="history-panel"
            aria-labelledby="history-tab"
            className="history-list space-y-4"
          >
            {historyResource.error && (
              <RetryAlert
                message={historyResource.error}
                className="rounded-xl"
                onRetry={historyResource.reload}
              />
            )}
            {!historyLoaded ? null : !historyData.workouts.length ? (
              historyResource.error ? null : (
                <div className="history-empty space-y-4 py-10 text-center">
                  <h2>
                    {historyData.totalRecordedDays
                      ? '条件に合う記録がありません'
                      : 'まだ記録がありません'}
                  </h2>
                  <p>
                    {historyData.totalRecordedDays
                      ? '期間や種目を変えてください。'
                      : 'トレーニングを記録すると、ここで日付から振り返れます。'}
                  </p>
                  {historyData.totalRecordedDays ? (
                    <Button rounded large inline clear onClick={reset}>
                      条件をリセット
                    </Button>
                  ) : (
                    <Button
                      rounded
                      large
                      inline
                      className="primary"
                      onClick={() => onSelectDate(localDate())}
                    >
                      今日の記録を開く
                    </Button>
                  )}
                </div>
              )
            ) : (
              <HistoryList
                dates={historyData.dates}
                days={historyDays}
                loadingMore={loadingMore}
                onLoadMore={loadMore}
                onSelectDate={onSelectDate}
                onCopyToToday={copyDayToToday}
              />
            )}
          </div>
        </>
      ) : (
        <div role="tabpanel" id="analysis-panel" aria-labelledby="analysis-tab">
          <Suspense
            fallback={
              <p
                role="status"
                className="py-10 text-center text-sm text-app-ink/55"
              >
                分析画面を読み込んでいます…
              </p>
            }
          >
            <AnalysisPanel
              exercises={exercises}
              exercisesById={exercisesById}
              revision={revision}
              initialMetric={initialMetric}
              onSelectDate={onSelectDate}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
}
