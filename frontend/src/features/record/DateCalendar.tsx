import { Button } from 'konsta/react';
import { useState } from 'react';
import { localDate } from '../../../../shared/domain';
import { ChevronIcon } from '../../components/Icons';
import { useSwipePaging } from '../../lib/useSwipePaging';

const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
const MONTHS_PER_YEAR = 12;
const FIRST_YEAR = 1900;
const LAST_YEAR = 2100;

/** ブラウザーの日付ポップアップを使わず、選択日と記録日を同じ面に表示する。 */
export function DateCalendar({
  value,
  onChange,
  recordedDates = [],
  onMonthChange,
}: {
  value: string;
  onChange: (date: string) => void;
  recordedDates?: string[];
  onMonthChange?: (month: string) => void;
}) {
  const [{ month, direction }, setCalendar] = useState({
    month: value.slice(0, 7),
    direction: 'none',
  });
  const first = new Date(`${month}-01T12:00:00`);
  const year = first.getFullYear();
  const monthIndex = first.getMonth();
  const count = new Date(year, monthIndex + 1, 0).getDate();
  const today = localDate();

  function setMonth(next: string) {
    setCalendar({
      month: next,
      direction: next > month ? 'forward' : 'backward',
    });
    onMonthChange?.(next);
  }

  function changeMonth(offset: number) {
    setMonth(localDate(new Date(year, monthIndex + offset, 1)).slice(0, 7));
  }

  const calendarSwipe = useSwipePaging({
    onPrevious: () => changeMonth(-1),
    onNext: () => changeMonth(1),
  });

  return (
    <section className="rounded-2xl bg-app-panel p-3" aria-label="移動先の日付">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1">
          <label className="sr-only" htmlFor="move-calendar-year">
            年
          </label>
          <select
            id="move-calendar-year"
            className="w-auto! border-0! px-1! font-semibold"
            value={year}
            onChange={(event) =>
              setMonth(
                `${event.target.value}-${String(monthIndex + 1).padStart(2, '0')}`,
              )
            }
          >
            {Array.from(
              { length: LAST_YEAR - FIRST_YEAR + 1 },
              (_, i) => FIRST_YEAR + i,
            ).map((item) => (
              <option key={item} value={item}>
                {item}年
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="move-calendar-month">
            月
          </label>
          <select
            id="move-calendar-month"
            className="w-auto! border-0! px-1! font-semibold"
            value={monthIndex}
            onChange={(event) =>
              setMonth(
                `${year}-${String(Number(event.target.value) + 1).padStart(2, '0')}`,
              )
            }
          >
            {Array.from({ length: MONTHS_PER_YEAR }, (_, i) => (
              <option key={i} value={i}>
                {i + 1}月
              </option>
            ))}
          </select>
        </div>
        <div className="flex">
          <Button
            rounded
            large
            inline
            clear
            className="size-11! p-0!"
            aria-label="前の月"
            onClick={() => changeMonth(-1)}
          >
            <ChevronIcon direction="left" className="size-4.5" />
          </Button>
          <Button
            rounded
            large
            inline
            clear
            className="size-11! p-0!"
            aria-label="次の月"
            onClick={() => changeMonth(1)}
          >
            <ChevronIcon direction="right" className="size-4.5" />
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
            className="date-calendar-grid grid grid-cols-7 gap-y-1"
          >
            {WEEK.map((day) => (
              <span
                key={day}
                className="pb-2 text-center text-xs text-app-ink/45"
              >
                {day}
              </span>
            ))}
            {Array.from({ length: first.getDay() }, (_, i) => (
              <span key={`blank-${i}`} />
            ))}
            {Array.from({ length: count }, (_, i) => {
              const date = `${month}-${String(i + 1).padStart(2, '0')}`;

              return (
                <Button
                  key={date}
                  rounded
                  large
                  clear={date !== value}
                  className={`relative h-11! w-full! p-0! text-base! ${date === value ? '' : 'text-app-ink!'} ${date === today && date !== value ? 'bg-primary/10! font-semibold!' : ''}`}
                  aria-label={date}
                  aria-pressed={date === value}
                  aria-current={date === today ? 'date' : undefined}
                  onClick={() => onChange(date)}
                >
                  {i + 1}
                  {recordedDates.includes(date) && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 size-1 rounded-full bg-current opacity-60"
                    />
                  )}
                </Button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-app-ink/5 pt-1">
        <span className="text-xs text-app-ink/45">● 記録がある日</span>
        <Button
          rounded
          large
          inline
          clear
          onClick={() => {
            setMonth(today.slice(0, 7));
            onChange(today);
          }}
        >
          今日
        </Button>
      </div>
    </section>
  );
}
