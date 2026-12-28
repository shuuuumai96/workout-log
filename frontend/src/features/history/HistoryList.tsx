import { Block, Button } from 'konsta/react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SET_TYPES } from '../../../../shared/setFields';
import type { AppState, ExerciseRecord } from '../../../../shared/schemas';
import { ArrowIcon, ChevronIcon } from '../../components/Icons';
import { SET_TYPE_LABELS } from '../../lib/labels';
import { dateLabel } from '../../lib/dates';
import { exerciseOccurrences } from '../../lib/exerciseOccurrences';
import { notebookSet } from './notebook';
import { NotebookIndex } from './NotebookIndex';
import { useReducedMotion } from '../../lib/useReducedMotion';

const INTERSECTION_ROOT_MARGIN = '400px 0px';
const NOTEBOOK_DAY_PREFIX = 'notebook-';
const NOTEBOOK_EXERCISE_PREFIX = 'notebook-exercise-';

const EMPTY_LINKS: AppState['workout_exercises'] = [];

const HistoryDayCard = memo(
  function HistoryDayCard({
    workout,
    month,
    newMonth,
    links,
    exercisesById,
    setsByLink,
    previousByLink,
    onScrollToElement,
    onSelectDate,
  }: {
    workout: AppState['workouts'][number];
    month: string;
    newMonth: boolean;
    links: AppState['workout_exercises'];
    exercisesById: ReadonlyMap<string, ExerciseRecord>;
    setsByLink: ReadonlyMap<string, AppState['sets']>;
    previousByLink: ReadonlyMap<string, { linkId: string; date: string }>;
    onScrollToElement: (elementId: string, targetDate: string) => void;
    onSelectDate: (date: string) => void;
  }) {
    const occurrences = useMemo(() => exerciseOccurrences(links), [links]);

    return (
      <div>
        {newMonth && (
          <h2 className="history-month-heading mt-6 mb-3 px-1 text-sm font-medium text-app-ink/65">
            {Number(month.slice(0, 4))}年{Number(month.slice(5))}月
          </h2>
        )}
        <Block
          component="article"
          strong
          inset
          className="history-day mx-0! my-0! rounded-2xl! border border-app-ink/[0.07] bg-app-panel! px-4! pt-2! pb-4! sm:px-5!"
          id={`${NOTEBOOK_DAY_PREFIX}${workout.local_date}`}
          aria-label={`${workout.local_date}のノート`}
        >
          <h3>
            <Button
              rounded
              large
              clear
              className="mb-2 h-auto! min-h-11! w-full! justify-between! gap-2 px-0! text-left! text-app-ink!"
              onClick={() => onSelectDate(workout.local_date)}
            >
              <span className="text-lg font-semibold">
                {dateLabel(workout.local_date)}
              </span>{' '}
              <span className="inline-flex shrink-0 items-center gap-0.5 text-sm font-medium text-app-action">
                編集
                <ChevronIcon
                  direction="right"
                  className="size-3.5 opacity-75"
                />
              </span>
            </Button>
          </h3>
          {workout.notes.trim() && (
            <p className="mt-0! mb-4! rounded-xl bg-app-ink/4 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-app-ink/75 [overflow-wrap:anywhere]">
              {workout.notes}
            </p>
          )}
          <div className="divide-y divide-app-ink/10">
            {links.map((link) => {
              const exercise = exercisesById.get(link.exercise_id);

              if (!exercise) {
                return null;
              }

              const sets = setsByLink.get(link.id) ?? [];
              const older = previousByLink.get(link.id);
              const olderLabel = older ? dateLabel(older.date) : '';
              const occurrence = occurrences.get(link.id);

              return (
                <section
                  key={link.id}
                  id={`${NOTEBOOK_EXERCISE_PREFIX}${link.id}`}
                  className="history-exercise py-4 first:pt-0 last:pb-0"
                >
                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <h4 className="text-base font-semibold [overflow-wrap:anywhere]">
                        {exercise.name}
                      </h4>
                      {occurrence && (
                        <span className="text-xs font-normal text-app-ink/55">
                          {occurrence}
                        </span>
                      )}
                    </div>
                    {older && (
                      <Button
                        rounded
                        inline
                        clear
                        className="h-auto! min-h-8! shrink-0 gap-1 px-0! text-xs! font-medium! tabular-nums"
                        colors={{ textIos: 'text-app-action' }}
                        aria-label={`前回 ${olderLabel}の${exercise.name}へ移動`}
                        onClick={() =>
                          onScrollToElement(
                            `${NOTEBOOK_EXERCISE_PREFIX}${older.linkId}`,
                            older.date,
                          )
                        }
                      >
                        <span>
                          前回 {Number(older.date.slice(5, 7))}/
                          {Number(older.date.slice(8, 10))}
                        </span>
                        <ArrowIcon
                          direction="down"
                          className="size-3.5 opacity-80"
                        />
                      </Button>
                    )}
                  </div>
                  {link.notes.trim() && (
                    <p className="my-2! text-sm whitespace-pre-wrap text-app-ink/65 [overflow-wrap:anywhere]">
                      {link.notes}
                    </p>
                  )}
                  <ol className="space-y-2">
                    {sets.map((set) => (
                      <li
                        key={set.id}
                        className="notebook-set grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2"
                      >
                        <span className="pt-0.5 text-sm text-app-ink/55 tabular-nums">
                          {set.set_index + 1}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            <span className="text-base font-medium tabular-nums">
                              {notebookSet(set, exercise)}
                            </span>
                            {set.set_type !== SET_TYPES.NORMAL && (
                              <span className="text-xs text-app-ink/65">
                                {SET_TYPE_LABELS[set.set_type].badge}
                              </span>
                            )}
                            {!set.is_completed && (
                              <span className="text-xs text-amber-700 dark:text-amber-300">
                                入力途中
                              </span>
                            )}
                            {set.rir !== null && (
                              <span className="text-xs text-app-ink/65">
                                RIR {set.rir}
                              </span>
                            )}
                          </div>
                          {set.notes.trim() && (
                            <p className="mt-1! mb-0! text-sm leading-relaxed whitespace-pre-wrap text-app-ink/65 [overflow-wrap:anywhere]">
                              {set.notes}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              );
            })}
          </div>
        </Block>
      </div>
    );
  },
  (prev, next) => {
    if (
      prev.workout !== next.workout ||
      prev.month !== next.month ||
      prev.newMonth !== next.newMonth ||
      prev.links !== next.links ||
      prev.exercisesById !== next.exercisesById ||
      prev.onScrollToElement !== next.onScrollToElement ||
      prev.onSelectDate !== next.onSelectDate
    ) {
      return false;
    }

    for (const link of next.links) {
      if (
        prev.setsByLink.get(link.id) !== next.setsByLink.get(link.id) ||
        prev.previousByLink.get(link.id) !== next.previousByLink.get(link.id)
      ) {
        return false;
      }
    }

    return true;
  },
);

export function HistoryList({
  exercisesById,
  dates,
  workouts,
  linksByWorkout,
  setsByLink,
  previousByLink,
  loadingMore,
  onLoadMore,
  onSelectDate,
}: {
  exercisesById: ReadonlyMap<string, ExerciseRecord>;
  dates: readonly string[];
  workouts: AppState['workouts'];
  linksByWorkout: ReadonlyMap<string, AppState['workout_exercises']>;
  setsByLink: ReadonlyMap<string, AppState['sets']>;
  previousByLink: ReadonlyMap<string, { linkId: string; date: string }>;
  loadingMore: boolean;
  onLoadMore: (untilDate?: string) => Promise<void>;
  onSelectDate: (date: string) => void;
}) {
  const reduced = useReducedMotion();
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadedDates = useMemo(
    () => new Set(workouts.map((workout) => workout.local_date)),
    [workouts],
  );
  const remainingCount = Math.max(0, dates.length - workouts.length);
  const scrollContextRef = useRef({
    loadedDates,
    dates,
    onLoadMore,
    reduced,
  });

  useLayoutEffect(() => {
    scrollContextRef.current = { loadedDates, dates, onLoadMore, reduced };
  }, [loadedDates, dates, onLoadMore, reduced]);

  // 追加読み込み時に既存カードの再レンダリングを避けるため、ハンドラ参照を固定する。
  const scrollToElement = useCallback(
    (elementId: string, targetDate: string) => {
      const current = scrollContextRef.current;

      if (
        !current.loadedDates.has(targetDate) &&
        current.dates.includes(targetDate)
      ) {
        setPendingScrollId(elementId);
        void current.onLoadMore(targetDate);

        return;
      }

      document.getElementById(elementId)?.scrollIntoView({
        block: 'start',
        behavior: current.reduced ? 'instant' : 'smooth',
      });
    },
    [],
  );

  const jumpToDate = useCallback(
    (date: string) => scrollToElement(`${NOTEBOOK_DAY_PREFIX}${date}`, date),
    [scrollToElement],
  );

  useLayoutEffect(() => {
    if (!pendingScrollId) {
      return;
    }

    const element = document.getElementById(pendingScrollId);

    if (!element) {
      return;
    }

    element.scrollIntoView({
      block: 'start',
      behavior: reduced ? 'instant' : 'smooth',
    });
    setPendingScrollId(null);
  }, [pendingScrollId, workouts.length, reduced]);

  useEffect(() => {
    const sentinel = sentinelRef.current;

    if (
      !sentinel ||
      remainingCount === 0 ||
      loadingMore ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void onLoadMore();
        }
      },
      { rootMargin: INTERSECTION_ROOT_MARGIN },
    );

    observer.observe(sentinel);

    return () => observer.disconnect();
  }, [remainingCount, loadingMore, onLoadMore]);

  return (
    <>
      <NotebookIndex dates={dates} onJumpDate={jumpToDate} />
      {workouts.map((workout, index) => {
        const month = workout.local_date.slice(0, 7);
        const newMonth =
          index === 0 || workouts[index - 1].local_date.slice(0, 7) !== month;

        return (
          <HistoryDayCard
            key={workout.id}
            workout={workout}
            month={month}
            newMonth={newMonth}
            links={linksByWorkout.get(workout.id) ?? EMPTY_LINKS}
            exercisesById={exercisesById}
            setsByLink={setsByLink}
            previousByLink={previousByLink}
            onScrollToElement={scrollToElement}
            onSelectDate={onSelectDate}
          />
        );
      })}
      {remainingCount > 0 && (
        <div ref={sentinelRef} className="pt-2 text-center">
          <Button
            rounded
            large
            inline
            clear
            disabled={loadingMore}
            onClick={() => void onLoadMore()}
          >
            過去の記録をさらに表示（残り{remainingCount}日）
          </Button>
        </div>
      )}
    </>
  );
}
