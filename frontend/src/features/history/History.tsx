import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useAtomValue } from 'jotai';
import { PageHeading } from '../../components/PageHeading';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { HistoryList } from './HistoryList';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  fetchHistoryPage,
  getCachedHistoryPage,
  journalDataAtom,
  journalRevisionAtom,
  loadHistoryPageCached,
} from '../../journal';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import { groupBy } from '../../../../shared/recordIndex';
import type { HistoryPageData } from '../../../../shared/schemas';

import type { OverviewMetric } from './analyticsModel';

const AnalysisPanel = lazy(() => import('./AnalysisPanel'));

export type Props = {
  onSelectDate: (date: string) => void;
  initialView?: View;
  initialMetric?: OverviewMetric;
};

type View = 'history' | 'analysis';

const DEFAULT_PAGE_LIMIT = '40';

const EMPTY_HISTORY_PAGE: HistoryPageData = {
  revision: 0,
  totalRecordedDays: 0,
  dates: [],
  nextCursor: null,
  workouts: [],
  workout_exercises: [],
  sets: [],
  previousByLink: {},
};

type HistoryIndex = {
  linksByWorkout: Map<string, HistoryPageData['workout_exercises']>;
  setsByLink: Map<string, HistoryPageData['sets']>;
  previousByLinkMap: Map<string, { linkId: string; date: string }>;
};

function buildHistoryIndex(page: HistoryPageData): HistoryIndex {
  const setsByLink = groupBy(page.sets, (set) => set.workout_exercise_id);

  for (const rows of setsByLink.values()) {
    rows.sort((a, b) => a.set_index - b.set_index);
  }

  const linksByWorkout = groupBy(
    page.workout_exercises,
    (link) => link.session_id,
  );

  for (const rows of linksByWorkout.values()) {
    rows.sort((a, b) => a.order_index - b.order_index);
  }

  return {
    linksByWorkout,
    setsByLink,
    previousByLinkMap: new Map(Object.entries(page.previousByLink)),
  };
}

function appendHistoryIndex(
  current: HistoryIndex,
  nextPage: HistoryPageData,
): HistoryIndex {
  const addedSets = groupBy(nextPage.sets, (set) => set.workout_exercise_id);
  const setsByLink = new Map(current.setsByLink);

  for (const [linkId, rows] of addedSets) {
    const existing = setsByLink.get(linkId);
    const merged = existing ? [...existing, ...rows] : rows;

    merged.sort((a, b) => a.set_index - b.set_index);
    setsByLink.set(linkId, merged);
  }

  const addedLinks = groupBy(
    nextPage.workout_exercises,
    (link) => link.session_id,
  );
  const linksByWorkout = new Map(current.linksByWorkout);

  for (const [sessionId, rows] of addedLinks) {
    const existing = linksByWorkout.get(sessionId);
    const merged = existing ? [...existing, ...rows] : rows;

    merged.sort((a, b) => a.order_index - b.order_index);
    linksByWorkout.set(sessionId, merged);
  }

  const previousByLinkMap = new Map(current.previousByLinkMap);

  for (const [linkId, value] of Object.entries(nextPage.previousByLink)) {
    previousByLinkMap.set(linkId, value);
  }

  return { linksByWorkout, setsByLink, previousByLinkMap };
}

export default function History({
  onSelectDate,
  initialView = 'history',
  initialMetric = 'sets',
}: Props) {
  const catalogData = useAtomValue(journalDataAtom);
  const revision = useAtomValue(journalRevisionAtom);
  const [view, setView] = useState<View>(initialView);
  const [period, setPeriod] = useState('all');
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [exerciseId, setExerciseId] = useState('');
  const [muscle, setMuscle] = useState('');
  const [historyCompletion, setHistoryCompletion] = useState('all');
  const [historyState, setHistoryState] = useState<{
    data: HistoryPageData;
    index: HistoryIndex;
    loaded: boolean;
  }>(() => {
    const initial = getCachedHistoryPage({
      completion: 'all',
      limit: DEFAULT_PAGE_LIMIT,
    });
    const data = initial?.data ?? EMPTY_HISTORY_PAGE;

    return {
      data,
      index: buildHistoryIndex(data),
      loaded: initial !== undefined,
    };
  });
  const historyData = historyState.data;
  const historyLoaded = historyState.loaded;
  const { linksByWorkout, setsByLink, previousByLinkMap } = historyState.index;
  const [loadingMore, setLoadingMore] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyReloadToken, setHistoryReloadToken] = useState(0);

  let rangeStart = '';
  let rangeEnd = OPEN_DATE_END;

  if (period === 'month' && month) {
    const [year, monthNumber] = month.split('-').map(Number);

    rangeStart = `${month}-01`;
    rangeEnd = `${month}-${new Date(year, monthNumber, 0).getDate()}`;
  } else if (period === 'custom') {
    rangeStart = start;
    rangeEnd = end || OPEN_DATE_END;
  }

  const invalidRange = rangeStart > rangeEnd;

  const exercisesById = useMemo(
    () =>
      new Map(catalogData.exercises.map((exercise) => [exercise.id, exercise])),
    [catalogData.exercises],
  );

  useEffect(() => {
    if (view !== 'history') {
      return;
    }

    if (invalidRange) {
      setHistoryState((prev) => {
        const nextData = {
          ...EMPTY_HISTORY_PAGE,
          totalRecordedDays: prev.data.totalRecordedDays,
        };

        return {
          data: nextData,
          index: buildHistoryIndex(nextData),
          loaded: true,
        };
      });

      return;
    }

    let cancelled = false;
    const params = {
      start: rangeStart || undefined,
      end: rangeEnd === OPEN_DATE_END ? undefined : rangeEnd,
      exercise_id: exerciseId || undefined,
      muscle: muscle || undefined,
      completion: historyCompletion,
      limit: DEFAULT_PAGE_LIMIT,
    };
    const cached = getCachedHistoryPage(params);

    if (cached) {
      setHistoryState((prev) =>
        prev.data === cached.data && prev.loaded
          ? prev
          : {
              data: cached.data,
              index: buildHistoryIndex(cached.data),
              loaded: true,
            },
      );
    }

    setHistoryError('');
    void loadHistoryPageCached(params, revision)
      .then((page) => {
        if (!cancelled) {
          setHistoryError('');
          setHistoryState((prev) =>
            prev.data === page && prev.loaded
              ? prev
              : {
                  data: page,
                  index: buildHistoryIndex(page),
                  loaded: true,
                },
          );
        }
      })
      .catch((error) => {
        logClassifiedError(
          '履歴一覧の取得に失敗しました',
          error,
          isExpectedRequestError,
        );
        if (!cancelled) {
          setHistoryError('履歴を読み込めませんでした。');
          setHistoryState((prev) =>
            prev.loaded ? prev : { ...prev, loaded: true },
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    view,
    rangeStart,
    rangeEnd,
    exerciseId,
    muscle,
    historyCompletion,
    invalidRange,
    revision,
    historyReloadToken,
  ]);

  const loadMore = useCallback(
    async (untilDate?: string) => {
      if (invalidRange || !historyData.nextCursor || loadingMore) {
        return;
      }

      setLoadingMore(true);
      setHistoryError('');
      try {
        const nextPage = await fetchHistoryPage({
          start: rangeStart || undefined,
          end: rangeEnd === OPEN_DATE_END ? undefined : rangeEnd,
          exercise_id: exerciseId || undefined,
          muscle: muscle || undefined,
          completion: historyCompletion,
          cursor: historyData.nextCursor,
          until_date: untilDate,
          limit: DEFAULT_PAGE_LIMIT,
        });

        if (!nextPage) {
          return;
        }

        setHistoryState((current) => ({
          loaded: true,
          data: {
            revision: nextPage.revision,
            totalRecordedDays: nextPage.totalRecordedDays,
            dates: nextPage.dates,
            nextCursor: nextPage.nextCursor,
            workouts: [...current.data.workouts, ...nextPage.workouts],
            workout_exercises: [
              ...current.data.workout_exercises,
              ...nextPage.workout_exercises,
            ],
            sets: [...current.data.sets, ...nextPage.sets],
            previousByLink: {
              ...current.data.previousByLink,
              ...nextPage.previousByLink,
            },
          },
          index: appendHistoryIndex(current.index, nextPage),
        }));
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
      rangeStart,
      rangeEnd,
      exerciseId,
      muscle,
      historyCompletion,
    ],
  );

  const activeFilters = Boolean(muscle || historyCompletion !== 'all');

  function reset() {
    setPeriod('all');
    setExerciseId('');
    setMuscle('');
    setHistoryCompletion('all');
    setStart('');
    setEnd('');
  }

  return (
    <div className="history-page">
      <PageHeading title="履歴" className="mb-3">
        <span className="text-sm text-app-ink/65">
          {historyData.totalRecordedDays}日分の記録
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
          onClick={() => setView('analysis')}
        >
          分析
        </SegmentedButton>
      </Segmented>

      {view === 'history' ? (
        <>
          <details className="mb-3">
            <summary className="flex min-h-11 list-none items-center justify-between gap-2 rounded-xl px-1 text-sm font-medium text-app-ink/75 [&::-webkit-details-marker]:hidden">
              <span>
                期間・種目で絞り込む
                {activeFilters || period !== 'all' || exerciseId
                  ? '（指定あり）'
                  : ''}
              </span>
              <svg
                viewBox="0 0 12 12"
                aria-hidden="true"
                className="disclosure-chevron size-3.5 shrink-0 text-app-ink/50"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M3 4.5 6 7.5 9 4.5" />
              </svg>
            </summary>
            <div className="history-filters mb-5 space-y-3 rounded-2xl border border-app-ink/[0.07] bg-app-panel p-4">
              <div className="history-basic-filters grid grid-cols-2 gap-3">
                <label>
                  期間
                  <select
                    value={period}
                    onChange={(event) => setPeriod(event.target.value)}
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
                    {catalogData.exercises.map((exercise) => (
                      <option key={exercise.id} value={exercise.id}>
                        {exercise.name}
                        {exercise.is_archived ? '（非表示）' : ''}
                      </option>
                    ))}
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
              <details className="history-extra-filters text-sm text-app-ink/65">
                <summary className="flex min-h-10 list-none items-center justify-between gap-2 font-medium [&::-webkit-details-marker]:hidden">
                  <span>絞り込み{activeFilters && '（指定あり）'}</span>
                  <svg
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                    className="disclosure-chevron size-3.5 shrink-0 text-app-ink/50"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3 4.5 6 7.5 9 4.5" />
                  </svg>
                </summary>
                <div className="history-basic-filters grid grid-cols-2 gap-3">
                  <label>
                    部位
                    <select
                      value={muscle}
                      onChange={(event) => setMuscle(event.target.value)}
                    >
                      <option value="">すべての部位</option>
                      {[
                        ...new Set(
                          catalogData.exercises.map(
                            (exercise) => exercise.muscle_group,
                          ),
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
              </details>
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
            {historyError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300"
              >
                <span>{historyError}</span>
                <Button
                  rounded
                  large
                  inline
                  clear
                  onClick={() => setHistoryReloadToken((count) => count + 1)}
                >
                  再試行
                </Button>
              </div>
            )}
            {!historyLoaded ? null : !historyData.workouts.length ? (
              historyError ? null : (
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
                exercisesById={exercisesById}
                dates={historyData.dates}
                workouts={historyData.workouts}
                linksByWorkout={linksByWorkout}
                setsByLink={setsByLink}
                previousByLink={previousByLinkMap}
                loadingMore={loadingMore}
                onLoadMore={loadMore}
                onSelectDate={onSelectDate}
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
              exercises={catalogData.exercises}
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
