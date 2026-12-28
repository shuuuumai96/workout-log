import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { useMemo, useRef, useState } from 'react';
import { ChevronIcon } from '../../components/Icons';
import { dateLabel, shiftDate } from '../../lib/dates';
import { notebookWeek } from './notebook';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { useSwipePaging } from '../../lib/useSwipePaging';

const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];
const PERIODS = ['week', 'month'] as const;
const PAGE_DIRECTIONS = [
  { label: '前', iconDirection: 'left', offset: 1 },
  { label: '次', iconDirection: 'right', offset: -1 },
] as const;

type NotebookPeriod = (typeof PERIODS)[number];

const monthOf = (date: string) => date.slice(0, 7);
const weekDates = (start: string) =>
  WEEKDAYS.map((_, index) => shiftDate(start, index));

function monthDates(month: string) {
  const first = `${month}-01`;
  const dates: string[] = [];

  for (let date = first; monthOf(date) === month; date = shiftDate(date, 1)) {
    dates.push(date);
  }

  const last = dates[dates.length - 1];

  return {
    dates,
    leadingDates: weekDates(notebookWeek(first)).filter((date) => date < first),
    trailingDates: weekDates(notebookWeek(last)).filter((date) => date > last),
  };
}

const CALENDAR = {
  week: {
    label: '週',
    periodOf: notebookWeek,
    title: (start: string) =>
      `${Number(start.slice(0, 4))}年 ${Number(start.slice(5, 7))}/${Number(start.slice(8, 10))}〜`,
    grid: (start: string) => ({
      dates: weekDates(start),
      leadingDates: [],
      trailingDates: [],
    }),
    navClass: 'sticky top-0 z-20',
  },
  month: {
    label: '月',
    periodOf: monthOf,
    title: (month: string) =>
      `${Number(month.slice(0, 4))}年${Number(month.slice(5))}月`,
    grid: monthDates,
    navClass: '',
  },
};

export function NotebookIndex({
  dates,
  onJumpDate,
}: {
  dates: readonly string[];
  onJumpDate?: (date: string) => void;
}) {
  const [period, setPeriod] = useState<NotebookPeriod>('week');
  const dateKey = useMemo(() => dates.join(','), [dates]);

  return (
    <NotebookCalendar
      key={dateKey}
      dates={dates}
      period={period}
      onChangePeriod={setPeriod}
      onJumpDate={onJumpDate}
    />
  );
}

function NotebookCalendar({
  dates,
  period,
  onChangePeriod,
  onJumpDate,
}: {
  dates: readonly string[];
  period: NotebookPeriod;
  onChangePeriod: (period: NotebookPeriod) => void;
  onJumpDate?: (date: string) => void;
}) {
  const [selected, setSelected] = useState(dates[0]);
  const [direction, setDirection] = useState<'none' | 'forward' | 'backward'>(
    'none',
  );
  const nav = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const calendar = CALENDAR[period];
  const { periodOf } = calendar;
  const { periods, firstDateByPeriod, recordedDates } = useMemo(() => {
    const firstDateByPeriod = new Map<string, string>();

    for (const date of dates) {
      const key = periodOf(date);

      if (!firstDateByPeriod.has(key)) {
        firstDateByPeriod.set(key, date);
      }
    }

    return {
      periods: Array.from(firstDateByPeriod.keys()),
      firstDateByPeriod,
      recordedDates: new Set(dates),
    };
  }, [dates, periodOf]);
  const current = periodOf(selected);
  const index = periods.indexOf(current);
  const previousTarget = periods[index + 1];
  const nextTarget = periods[index - 1];
  const grid = calendar.grid(current);
  const selectPageDate = period === 'week' ? jump : setSelected;

  const calendarSwipe = useSwipePaging({
    onPrevious: previousTarget ? () => turnPage(previousTarget) : undefined,
    onNext: nextTarget ? () => turnPage(nextTarget) : undefined,
  });

  function jump(date: string) {
    setSelected(date);
    if (onJumpDate) {
      onJumpDate(date);

      return;
    }

    document.getElementById(`notebook-${date}`)?.scrollIntoView({
      behavior: reduced ? 'instant' : 'smooth',
      block: 'start',
    });
  }

  function turnPage(next: string | undefined) {
    const date = next && firstDateByPeriod.get(next);

    if (date && next) {
      setDirection(next > current ? 'forward' : 'backward');
      selectPageDate(date);
    }
  }

  function changePeriod(next: NotebookPeriod) {
    setDirection('none');
    onChangePeriod(next);

    if (next === 'month') {
      // 固定表示を外した後も、切り替えたカレンダーを見える位置に置く。
      requestAnimationFrame(() =>
        nav.current?.scrollIntoView({ block: 'nearest' }),
      );
    }
  }

  return (
    <nav
      ref={nav}
      aria-label="ノートの日付索引"
      data-period={period}
      className={`notebook-index -mx-4 bg-app-surface px-4 pb-2 ${calendar.navClass}`}
    >
      <div className="rounded-2xl border border-app-ink/[0.07] bg-app-panel px-3 pt-2 pb-2.5 sm:px-5">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-0.5">
            {PAGE_DIRECTIONS.map(({ label, iconDirection, offset }) => {
              const target = periods[index + offset];

              return (
                <Button
                  key={label}
                  rounded
                  large
                  inline
                  clear
                  className={`${offset === 1 ? 'order-1' : 'order-3'} size-9! shrink-0 p-0! text-app-ink/75!`}
                  aria-label={`${label}の記録${calendar.label}`}
                  disabled={!target}
                  onClick={() => turnPage(target)}
                >
                  <ChevronIcon direction={iconDirection} className="size-4.5" />
                </Button>
              );
            })}
            <span className="order-2 truncate px-1 text-base leading-tight font-semibold tabular-nums">
              {calendar.title(current)}
            </span>
          </div>
          <Segmented
            strong
            rounded
            role="group"
            aria-label="日付索引の表示単位"
            className="w-24! shrink-0"
          >
            {PERIODS.map((option) => {
              const active = option === period;
              const { label } = CALENDAR[option];

              return (
                <SegmentedButton
                  key={option}
                  className="min-h-8! text-xs! font-medium!"
                  active={active}
                  aria-pressed={active}
                  aria-label={`${label}表示`}
                  onClick={() => changePeriod(option)}
                >
                  {label}
                </SegmentedButton>
              );
            })}
          </Segmented>
        </div>
        <div
          className="overflow-x-clip touch-pan-y touch-pinch-zoom"
          {...calendarSwipe.handlers}
        >
          <div ref={calendarSwipe.surfaceRef}>
            <div
              key={`${period}-${current}`}
              data-direction={direction}
              className="date-calendar-grid mt-2.5 grid grid-cols-7"
            >
              {WEEKDAYS.map((day) => (
                <span
                  key={day}
                  className="pb-2 text-center text-sm font-medium text-app-ink/65"
                >
                  {day}
                </span>
              ))}
              {grid.leadingDates.map((date) => (
                <span
                  key={date}
                  aria-hidden="true"
                  className="border-t border-app-ink/8"
                />
              ))}
              {grid.dates.map((date) => (
                <div key={date} className="border-t border-app-ink/8">
                  <Button
                    rounded
                    clear
                    disabled={!recordedDates.has(date)}
                    className="group h-11! w-full! px-0! text-app-ink! disabled:text-app-ink/55! disabled:opacity-100!"
                    aria-label={`${dateLabel(date)}のノートへ移動`}
                    aria-pressed={date === selected}
                    onClick={() => jump(date)}
                  >
                    <span className="relative grid size-9 max-w-full place-items-center rounded-full text-base font-medium tabular-nums group-aria-pressed:bg-primary/18 group-aria-pressed:font-semibold group-aria-pressed:ring-1 group-aria-pressed:ring-primary/45">
                      {Number(date.slice(-2))}
                      <span
                        aria-hidden="true"
                        className="absolute bottom-0.5 size-1 rounded-full bg-primary group-disabled:invisible"
                      />
                    </span>
                  </Button>
                </div>
              ))}
              {grid.trailingDates.map((date) => (
                <span
                  key={date}
                  aria-hidden="true"
                  className="border-t border-app-ink/8"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
