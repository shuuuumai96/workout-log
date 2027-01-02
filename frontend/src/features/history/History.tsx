import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { localDate, OPEN_DATE_END } from '../../../../shared/domain';
import { ChevronIcon, DisclosureChevron } from '../../components/Icons';
import { HistoryListSkeleton } from '../../components/LoadingSkeleton';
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
import { ExercisePickerSheet } from './ExercisePickerSheet';
import {
  buildHistoryDayEntries,
  EMPTY_HISTORY_PAGE,
  mergeHistoryPage,
} from './historyIndex';
import { HistoryList } from './HistoryList';

export type Props = {
  onSelectDate: (date: string) => void;
};

type HistoryPeriod = 'all' | 'month' | 'custom';
type CompletionFilter = 'all' | 'completed' | 'incomplete';

const PERIOD_OPTIONS: ReadonlyArray<{ key: HistoryPeriod; label: string }> = [
  { key: 'all', label: 'すべて' },
  { key: 'month', label: '月別' },
  { key: 'custom', label: '期間指定' },
];

const COMPLETION_OPTIONS: ReadonlyArray<{
  key: CompletionFilter;
  label: string;
}> = [
  { key: 'all', label: 'すべて' },
  { key: 'completed', label: '完了済み' },
  { key: 'incomplete', label: '未完了' },
];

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

export default function History({ onSelectDate }: Props) {
  const exercises = useAtomValue(exercisesAtom);
  const revision = useAtomValue(journalRevisionAtom);
  const stageRecord = useSetAtom(stageRecordAtom);
  const [period, setPeriod] = useState<HistoryPeriod>('all');
  const [month, setMonth] = useState(() => localDate().slice(0, 7));
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [exerciseId, setExerciseId] = useState('');
  const [muscle, setMuscle] = useState('');
  const [historyCompletion, setHistoryCompletion] =
    useState<CompletionFilter>('all');
  const [noteQuery, setNoteQuery] = useState('');
  const [debouncedNoteQuery, setDebouncedNoteQuery] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [exercisePickerOpen, setExercisePickerOpen] = useState(false);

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
    enabled: !invalidRange,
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
  const muscleOptions = useMemo(
    () => [...new Set(exercises.map((exercise) => exercise.muscle_group))],
    [exercises],
  );
  const selectedExercise = exerciseId
    ? exercisesById.get(exerciseId)
    : undefined;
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
        <span className="text-sm text-app-ink/65 tabular-nums">
          {historyData.totalRecordedDays}日分
        </span>
      </PageHeading>

      <details className="mb-3">
        <summary className="flex min-h-11 list-none items-center justify-between gap-2 rounded-xl px-1 text-sm font-medium text-app-ink/75 [&::-webkit-details-marker]:hidden">
          <span>絞り込み{activeFilters ? '（指定あり）' : ''}</span>
          <DisclosureChevron />
        </summary>
        <div className="history-filters mb-5 space-y-4 rounded-2xl border border-app-ink/[0.07] bg-app-panel p-4">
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

          <div className="space-y-1.5">
            <span className="block text-sm text-app-ink/65">種目</span>
            <button
              type="button"
              aria-label="絞り込む種目を選択"
              onClick={() => setExercisePickerOpen(true)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border border-app-ink/10 bg-app-surface/60 px-3 py-2 text-left text-sm font-medium text-app-ink active:bg-app-ink/6"
            >
              <span className="truncate">
                {selectedExercise ? selectedExercise.name : 'すべての種目'}
              </span>
              <ChevronIcon
                direction="right"
                className="size-4 shrink-0 text-app-ink/40"
              />
            </button>
          </div>

          {muscleOptions.length > 0 && (
            <div className="space-y-1.5">
              <span className="block text-sm text-app-ink/65">部位</span>
              <div
                role="group"
                aria-label="部位で絞り込み"
                className="flex flex-wrap gap-1.5"
              >
                <button
                  type="button"
                  aria-pressed={muscle === ''}
                  onClick={() => setMuscle('')}
                  className={`min-h-8 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                    muscle === ''
                      ? 'bg-app-ink text-app-panel'
                      : 'border border-app-ink/12 bg-app-panel text-app-ink/75'
                  }`}
                >
                  すべて
                </button>
                {muscleOptions.map((group) => {
                  const active = muscle === group;

                  return (
                    <button
                      key={group}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setMuscle(active ? '' : group)}
                      className={`min-h-8 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-app-ink text-app-panel'
                          : 'border border-app-ink/12 bg-app-panel text-app-ink/75'
                      }`}
                    >
                      {group}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <span className="block text-sm text-app-ink/65">期間</span>
              <Segmented
                strong
                rounded
                role="group"
                aria-label="期間の絞り込み"
              >
                {PERIOD_OPTIONS.map((option) => (
                  <SegmentedButton
                    key={option.key}
                    active={period === option.key}
                    aria-pressed={period === option.key}
                    className="min-h-8! text-xs! font-semibold!"
                    onClick={() => setPeriod(option.key)}
                  >
                    {option.label}
                  </SegmentedButton>
                ))}
              </Segmented>
            </div>
            <div className="space-y-1.5">
              <span className="block text-sm text-app-ink/65">
                セットの状態
              </span>
              <Segmented strong rounded role="group" aria-label="セットの状態">
                {COMPLETION_OPTIONS.map((option) => (
                  <SegmentedButton
                    key={option.key}
                    active={historyCompletion === option.key}
                    aria-pressed={historyCompletion === option.key}
                    className="min-h-8! text-xs! font-semibold!"
                    onClick={() => setHistoryCompletion(option.key)}
                  >
                    {option.label}
                  </SegmentedButton>
                ))}
              </Segmented>
            </div>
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
          {activeFilters && (
            <div className="flex justify-end">
              <Button
                rounded
                inline
                clear
                className="h-8! px-2.5! text-xs! font-semibold!"
                onClick={reset}
              >
                条件をリセット
              </Button>
            </div>
          )}
        </div>
      </details>

      <div className="history-list space-y-4">
        {historyResource.error && (
          <RetryAlert
            message={historyResource.error}
            className="rounded-xl"
            onRetry={historyResource.reload}
          />
        )}
        {!historyLoaded ? (
          <HistoryListSkeleton />
        ) : !historyData.workouts.length ? (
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

      {exercisePickerOpen && (
        <ExercisePickerSheet
          exercises={exercises}
          activeExercises={[]}
          selectedExerciseId={exerciseId}
          title="絞り込む種目を選択"
          allDescription="すべての種目の記録を表示"
          onSelect={setExerciseId}
          onClose={() => setExercisePickerOpen(false)}
        />
      )}
    </div>
  );
}
