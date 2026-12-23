import { Block, Button } from 'konsta/react';
import { useMemo } from 'react';
import type { HomeOverviewData } from '../../../../shared/schemas';
import { dateLabel } from '../../lib/dates';
import { useSwipePaging } from '../../lib/useSwipePaging';

const DAYS_PER_WEEK = 7;
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const MONTH_PREFIX_LENGTH = 7;
const MONTH_NUMBER_START = 5;
const LOCALE_JA = 'ja-JP';
const NOON_SUFFIX = 'T12:00:00';
const MONTH_FIRST_DAY_SUFFIX = '-01';
const DAY_PAD_LENGTH = 2;
const DAY_PAD_CHAR = '0';

const monthFormatter = new Intl.DateTimeFormat(LOCALE_JA, {
  year: 'numeric',
  month: 'long',
});

type DayRecordState = 'completed' | 'draft' | 'empty';

const DAY_MARKERS: Record<
  DayRecordState,
  { className: string; suffix: string }
> = {
  completed: {
    className:
      'home-day-completed after:absolute after:bottom-1 after:size-1 after:rounded-full after:bg-current',
    suffix: ' 記録あり',
  },
  draft: {
    className:
      'home-day-draft after:absolute after:bottom-1 after:size-1 after:rounded-full after:bg-amber-500',
    suffix: ' 入力途中',
  },
  empty: { className: '', suffix: '' },
};

const dayRecordState = (
  summary?: HomeOverviewData['monthSummaries'][number],
): DayRecordState =>
  summary?.completed ? 'completed' : summary ? 'draft' : 'empty';

const monthLabel = (value: string) =>
  monthFormatter.format(
    new Date(`${value}${MONTH_FIRST_DAY_SUFFIX}${NOON_SUFFIX}`),
  );

export function HomeCalendar({
  today,
  month,
  direction,
  selectedDate,
  overview,
  onSelectDate,
  onChangeMonth,
  onMoveMonth,
  onOpenDate,
  onStartRecord,
}: {
  today: string;
  month: string;
  direction: 'none' | 'forward' | 'backward';
  selectedDate: string;
  overview: HomeOverviewData;
  onSelectDate: (date: string) => void;
  onChangeMonth: (nextMonth: string) => void;
  onMoveMonth: (offset: number) => void;
  onOpenDate: (date: string) => void;
  onStartRecord: (date: string) => void;
}) {
  const currentMonth = today.slice(0, MONTH_PREFIX_LENGTH);
  const summaryByDate = useMemo(
    () =>
      new Map(
        overview.monthSummaries.map((summary) => [summary.date, summary]),
      ),
    [overview.monthSummaries],
  );
  const selectedSummary = summaryByDate.get(selectedDate);
  const displayedMonthLabel =
    month === currentMonth
      ? '今月'
      : `${Number(month.slice(MONTH_NUMBER_START))}月`;
  const firstDay = new Date(`${month}${MONTH_FIRST_DAY_SUFFIX}${NOON_SUFFIX}`);
  const monthEnd = new Date(firstDay.getFullYear(), firstDay.getMonth() + 1, 0);
  const calendarDays = Array.from(
    { length: monthEnd.getDate() },
    (_, index) => {
      const date = `${month}-${String(index + 1).padStart(DAY_PAD_LENGTH, DAY_PAD_CHAR)}`;
      const marker = DAY_MARKERS[dayRecordState(summaryByDate.get(date))];

      return (
        <Button
          rounded
          large
          inline
          clear
          key={date}
          type="button"
          className={[
            'home-day text-app-ink relative h-11! w-full! flex-col! gap-0! p-0! text-sm!',
            date === today ? 'home-day-today font-bold!' : '',
            date === selectedDate
              ? 'home-day-selected bg-primary! text-white!'
              : '',
            marker.className,
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label={`${date}${marker.suffix}`}
          aria-pressed={date === selectedDate}
          aria-current={date === today ? 'date' : undefined}
          onClick={() => onSelectDate(date)}
        >
          <span>{index + 1}</span>
        </Button>
      );
    },
  );
  const calendarCellCount = firstDay.getDay() + calendarDays.length;
  const trailingDays =
    (DAYS_PER_WEEK - (calendarCellCount % DAYS_PER_WEEK)) % DAYS_PER_WEEK;

  const calendarSwipe = useSwipePaging({
    onPrevious: () => onMoveMonth(-1),
    onNext: () => onMoveMonth(1),
  });

  return (
    <details className="home-calendar-disclosure mt-6">
      <summary className="flex min-h-12 list-none cursor-pointer items-center justify-between gap-2 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span className="inline-flex items-center gap-1.5">
          記録カレンダー
          <svg
            viewBox="0 0 12 12"
            aria-hidden="true"
            className="disclosure-chevron size-3.5 text-app-ink/50"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 4.5 6 7.5 9 4.5" />
          </svg>
        </span>
        <span className="text-xs font-normal text-app-ink/60 tabular-nums">
          今月 {overview.currentMonthDaysCount}日 · 累計{' '}
          {overview.completedDaysCount}日
        </span>
      </summary>
      <Block
        component="section"
        strong
        inset
        className="home-calendar-section mx-0! my-3! rounded-2xl! border-0 p-3! ring-1 ring-app-ink/[0.06]"
        aria-label="トレーニングカレンダー"
      >
        <div className="home-month-heading flex items-center justify-between gap-2 px-1">
          <h2>{monthLabel(month)}</h2>
          <div className="home-month-controls flex items-center [&>button]:size-11 [&>button]:p-0">
            <Button
              rounded
              large
              inline
              clear
              type="button"
              onClick={() => {
                onChangeMonth(currentMonth);
                onSelectDate(today);
              }}
            >
              今日
            </Button>
            <Button
              rounded
              large
              inline
              clear
              type="button"
              aria-label="前月"
              onClick={() => onMoveMonth(-1)}
            >
              ‹
            </Button>
            <Button
              rounded
              large
              inline
              clear
              type="button"
              aria-label="翌月"
              onClick={() => onMoveMonth(1)}
            >
              ›
            </Button>
          </div>
        </div>
        <div
          className="overflow-x-clip touch-pan-y touch-pinch-zoom"
          {...calendarSwipe.handlers}
        >
          <div ref={calendarSwipe.surfaceRef}>
            <div
              key={month}
              data-direction={direction}
              className="home-calendar date-calendar-grid grid grid-cols-7"
              aria-label={monthLabel(month)}
            >
              {WEEKDAYS.map((day) => (
                <span
                  className="home-weekday py-2 text-center text-xs text-app-ink/55"
                  key={day}
                >
                  {day}
                </span>
              ))}
              {Array.from({ length: firstDay.getDay() }, (_, index) => (
                <span
                  className="home-day-empty min-h-11"
                  key={`before-${index}`}
                />
              ))}
              {calendarDays}
              {Array.from({ length: trailingDays }, (_, index) => (
                <span
                  className="home-day-empty min-h-11"
                  key={`after-${index}`}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="home-calendar-footer my-2 flex justify-center gap-4 text-xs text-app-ink/55 [&>span]:flex [&>span]:items-center [&>span]:gap-1">
          <span>
            <span className="home-legend-dot inline-block size-1.5 rounded-full bg-primary" />
            実施済み{' '}
            <span className="home-legend-dot inline-block size-1.5 rounded-full bg-primary home-legend-draft bg-amber-500" />
            入力途中
          </span>
          <span>
            {displayedMonthLabel} {overview.displayedMonthDaysCount}日 · 累計{' '}
            {overview.completedDaysCount}日
          </span>
        </div>
        <div className="home-selected-summary mt-3 space-y-2 border-t border-app-ink/5 pt-3 [&_strong]:block">
          <div>
            <h3>
              {dateLabel(selectedDate)}
              {selectedDate === today && (
                <span className="home-today-label ml-2 text-xs font-semibold text-primary">
                  今日
                </span>
              )}
            </h3>
            {selectedSummary ? (
              selectedSummary.exerciseCount > 0 ? (
                <>
                  <p>{selectedSummary.names.join('、')}</p>
                  <span>
                    {selectedSummary.exerciseCount}種目 ·{' '}
                    {selectedSummary.completed} / {selectedSummary.total}
                    セット完了
                  </span>
                </>
              ) : (
                <p>{selectedSummary.notes}</p>
              )
            ) : (
              <p className="home-muted text-xs text-app-ink/55">
                まだ記録がありません
              </p>
            )}
          </div>
          <Button
            rounded
            large
            inline
            clear
            type="button"
            className="home-record-button w-full! justify-between!"
            onClick={() =>
              selectedSummary
                ? onOpenDate(selectedDate)
                : onStartRecord(selectedDate)
            }
          >
            {selectedSummary ? '記録を開く' : '種目を記録'}
            <span aria-hidden="true">→</span>
          </Button>
        </div>
      </Block>
    </details>
  );
}
