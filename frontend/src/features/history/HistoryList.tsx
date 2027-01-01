import { Button } from 'konsta/react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { localDate } from '../../../../shared/domain';
import { SET_TYPES } from '../../../../shared/setFields';
import { ArrowIcon, ChevronIcon } from '../../components/Icons';
import { ItemMenu } from '../../components/ItemMenu';
import type { DayMenuCopyEntry } from '../../journal';
import { dateLabel } from '../../lib/dates';
import { SET_TYPE_LABELS } from '../../lib/labels';
import { useReducedMotion } from '../../lib/useReducedMotion';
import type { HistoryDayEntry } from './historyIndex';
import { notebookSet } from './notebook';
import { NotebookIndex } from './NotebookIndex';

const INTERSECTION_ROOT_MARGIN = '400px 0px';
const NOTEBOOK_DAY_PREFIX = 'notebook-';
const NOTEBOOK_EXERCISE_PREFIX = 'notebook-exercise-';

const HistoryDayCard = memo(function HistoryDayCard({
  day,
  today,
  onScrollToElement,
  onSelectDate,
  onCopyToToday,
}: {
  day: HistoryDayEntry;
  today: string;
  onScrollToElement: (elementId: string, targetDate: string) => void;
  onSelectDate: (date: string) => void;
  onCopyToToday?: (entries: readonly DayMenuCopyEntry[]) => void;
}) {
  const { workout, month, newMonth, entries } = day;
  const canCopyToToday =
    Boolean(onCopyToToday) &&
    workout.local_date !== today &&
    entries.length > 0;

  return (
    <div>
      {newMonth && (
        <h2 className="history-month-heading mt-6 mb-3 px-1 text-sm font-medium text-app-ink/65">
          {Number(month.slice(0, 4))}年{Number(month.slice(5))}月
        </h2>
      )}
      {/* 高頻度リスト内の Konsta Block/Button の tailwind-merge 実行コストを避けるため素の要素で描画する */}
      <article
        className="history-day rounded-2xl border border-app-ink/[0.07] bg-app-panel px-4 pt-2 pb-4 sm:px-5"
        id={`${NOTEBOOK_DAY_PREFIX}${workout.local_date}`}
        aria-label={`${workout.local_date}のノート`}
      >
        <div className="mb-2 flex items-center justify-between gap-1">
          <h3 className="min-w-0 flex-1">
            <button
              type="button"
              className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-0 text-left text-app-ink active:opacity-70"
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
            </button>
          </h3>
          {canCopyToToday && (
            <ItemMenu label={`${workout.local_date}の操作`}>
              <button
                type="button"
                className="flex min-h-11 w-full cursor-pointer items-center rounded-lg px-3 text-left text-sm font-medium text-primary active:bg-primary/12"
                onClick={() =>
                  onCopyToToday?.(
                    entries.map((entry) => ({
                      exerciseId: entry.link.exercise_id,
                      setCount: Math.max(1, entry.sets.length),
                    })),
                  )
                }
              >
                この構成で今日記録する
              </button>
            </ItemMenu>
          )}
        </div>
        {workout.notes.trim() && (
          <p className="mt-0! mb-4! rounded-xl bg-app-ink/4 px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap text-app-ink/75 wrap-anywhere">
            {workout.notes}
          </p>
        )}
        <div className="divide-y divide-app-ink/10">
          {entries.map(({ link, exercise, sets, previous, occurrence }) => {
            const olderLabel = previous ? dateLabel(previous.date) : '';

            return (
              <section
                key={link.id}
                id={`${NOTEBOOK_EXERCISE_PREFIX}${link.id}`}
                className="history-exercise py-4 first:pt-0 last:pb-0"
              >
                <div className="mb-2 flex items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <h4 className="text-base font-semibold wrap-anywhere">
                      {exercise.name}
                    </h4>
                    {occurrence && (
                      <span className="text-xs font-normal text-app-ink/55">
                        {occurrence}
                      </span>
                    )}
                  </div>
                  {previous && (
                    <button
                      type="button"
                      className="inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg px-0 text-xs font-medium text-app-action tabular-nums active:opacity-70"
                      aria-label={`前回 ${olderLabel}の${exercise.name}へ移動`}
                      onClick={() =>
                        onScrollToElement(
                          `${NOTEBOOK_EXERCISE_PREFIX}${previous.linkId}`,
                          previous.date,
                        )
                      }
                    >
                      <span>
                        前回 {Number(previous.date.slice(5, 7))}/
                        {Number(previous.date.slice(8, 10))}
                      </span>
                      <ArrowIcon
                        direction="down"
                        className="size-3.5 opacity-80"
                      />
                    </button>
                  )}
                </div>
                {link.notes.trim() && (
                  <p className="my-2! text-sm whitespace-pre-wrap text-app-ink/65 wrap-anywhere">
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
                          <p className="mt-1! mb-0! text-sm leading-relaxed whitespace-pre-wrap text-app-ink/65 wrap-anywhere">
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
      </article>
    </div>
  );
});

export function HistoryList({
  dates,
  days,
  loadingMore,
  onLoadMore,
  onSelectDate,
  onCopyToToday,
}: {
  dates: readonly string[];
  days: readonly HistoryDayEntry[];
  loadingMore: boolean;
  onLoadMore: (untilDate?: string) => Promise<void>;
  onSelectDate: (date: string) => void;
  onCopyToToday?: (entries: readonly DayMenuCopyEntry[]) => void;
}) {
  const today = localDate();
  const reduced = useReducedMotion();
  const [pendingScrollId, setPendingScrollId] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const loadedDates = useMemo(
    () => new Set(days.map((day) => day.workout.local_date)),
    [days],
  );
  const remainingCount = Math.max(0, dates.length - days.length);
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
  }, [pendingScrollId, days.length, reduced]);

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
      {days.map((day) => (
        <HistoryDayCard
          key={day.workout.id}
          day={day}
          today={today}
          onScrollToElement={scrollToElement}
          onSelectDate={onSelectDate}
          onCopyToToday={onCopyToToday}
        />
      ))}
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
