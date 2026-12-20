import { Block, Button, List, ListItem } from 'konsta/react';
import { useAtomValue } from 'jotai';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { localDate } from '../../../../shared/domain';
import type { HomeOverviewData } from '../../../../shared/schemas';
import { dateLabel, shiftDate } from '../../lib/dates';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { useSwipePaging } from '../../lib/useSwipePaging';
import {
  getCachedHomeOverview,
  journalDataAtom,
  journalDirtyAtom,
  journalRevisionAtom,
  loadHomeOverviewCached,
  scheduleIdleTask,
} from '../../journal';
import {
  formatHomeVolume,
  homeOverview,
  OVERVIEW_DAYS,
  RECENT_PERIODS,
} from './homeOverview';
import { PageHeading } from '../../components/PageHeading';
import { TodayOverview } from './TodayOverview';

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

function emptyOverview(today: string): HomeOverviewData {
  const week = Array.from({ length: OVERVIEW_DAYS }, (_, index) => ({
    date: shiftDate(today, index - OVERVIEW_DAYS + 1),
    volume: 0,
    duration_seconds: 0,
  }));

  return {
    revision: 0,
    completedDaysCount: 0,
    currentMonthDaysCount: 0,
    displayedMonthDaysCount: 0,
    monthSummaries: [],
    recent: [],
    today: null,
    volume: 0,
    cardioSeconds: 0,
    week,
    totals: [],
  };
}

function shiftMonth(month: string, offset: number) {
  const first = new Date(`${month}${MONTH_FIRST_DAY_SUFFIX}${NOON_SUFFIX}`);

  return localDate(
    new Date(first.getFullYear(), first.getMonth() + offset, 1),
  ).slice(0, MONTH_PREFIX_LENGTH);
}

export interface HomeProps {
  onSelectDate: (date: string) => void;
  onStartRecord?: (date: string) => void;
  onOpenAnalytics?: (metric: 'volume' | 'cardio') => void;
  renderMenuBoard?: (today: string) => ReactNode;
}

export default function Home({
  onSelectDate,
  onStartRecord = onSelectDate,
  onOpenAnalytics,
  renderMenuBoard,
}: HomeProps) {
  const revision = useAtomValue(journalRevisionAtom);
  const dirty = useAtomValue(journalDirtyAtom);
  const workingData = useAtomValue(journalDataAtom);
  const today = localDate();
  const currentMonth = today.slice(0, MONTH_PREFIX_LENGTH);
  const [{ month, direction }, setCalendar] = useState({
    month: currentMonth,
    direction: 'none' as 'none' | 'forward' | 'backward',
  });
  const [selectedDate, setSelectedDate] = useState(today);
  const [serverOverview, setServerOverview] = useState<HomeOverviewData>(
    () =>
      getCachedHomeOverview(today, currentMonth)?.data ?? emptyOverview(today),
  );
  const [loadError, setLoadError] = useState('');
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const cached = getCachedHomeOverview(today, month);

    if (cached) {
      setServerOverview(cached.data);
    }

    setLoadError('');
    void loadHomeOverviewCached(today, month, revision)
      .then((result) => {
        if (!cancelled) {
          setServerOverview(result);
          setLoadError('');
        }
      })
      .catch((error) => {
        logClassifiedError(
          'ホーム概要の取得に失敗しました',
          error,
          isExpectedRequestError,
        );
        if (!cancelled) {
          setLoadError('最新の記録概要を読み込めませんでした。');
        }
      });

    const cancelPrefetch = scheduleIdleTask(() => {
      const previousMonth = shiftMonth(month, -1);

      void loadHomeOverviewCached(today, previousMonth, revision).catch(
        (error) => {
          logClassifiedError(
            '前月ホーム概要の事前取得に失敗しました',
            error,
            isExpectedRequestError,
          );
        },
      );
    });

    return () => {
      cancelled = true;
      cancelPrefetch();
    };
  }, [today, month, revision, reloadToken]);

  // 未保存の下書きがある当日分だけはクライアント上の作業データを即時オーバーレイする。
  const overview = useMemo<HomeOverviewData>(() => {
    if (!dirty) {
      return serverOverview;
    }

    const hasLocalToday = workingData.workouts.some(
      (row) => row.local_date === today,
    );

    if (!hasLocalToday) {
      return serverOverview;
    }

    const local = homeOverview(workingData, today);
    const localToday: HomeOverviewData['today'] = local.today
      ? {
          ...local.today,
          names: local.today.names.filter(
            (name): name is string => name !== undefined,
          ),
        }
      : null;

    const week = serverOverview.week.map((point) =>
      point.date === today
        ? {
            date: today,
            volume: local.volume,
            duration_seconds: local.cardioSeconds,
          }
        : point,
    );
    const otherTotals = serverOverview.totals.filter(
      (point) => point.date !== today,
    );
    const totals = localToday
      ? [
          ...otherTotals,
          {
            date: today,
            volume: local.volume,
            duration_seconds: local.cardioSeconds,
          },
        ]
      : otherTotals;

    return {
      ...serverOverview,
      today: localToday,
      volume: local.volume,
      cardioSeconds: local.cardioSeconds,
      week,
      totals,
    };
  }, [dirty, serverOverview, today, workingData]);

  const summaryByDate = useMemo(
    () =>
      new Map(
        overview.monthSummaries.map((summary) => [summary.date, summary]),
      ),
    [overview.monthSummaries],
  );
  const periodVolume = useMemo(
    () =>
      RECENT_PERIODS.map((days) => {
        const startDate = shiftDate(today, -(days - 1));
        const kilograms = overview.totals
          .filter((row) => row.date >= startDate && row.date <= today)
          .reduce((sum, row) => sum + row.volume, 0);

        return formatHomeVolume(kilograms);
      }),
    [overview.totals, today],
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
          onClick={() => setSelectedDate(date)}
        >
          <span>{index + 1}</span>
        </Button>
      );
    },
  );
  const calendarCellCount = firstDay.getDay() + calendarDays.length;
  const trailingDays =
    (DAYS_PER_WEEK - (calendarCellCount % DAYS_PER_WEEK)) % DAYS_PER_WEEK;

  function changeMonth(nextMonth: string) {
    setCalendar((current) => ({
      month: nextMonth,
      direction:
        nextMonth === current.month
          ? 'none'
          : nextMonth > current.month
            ? 'forward'
            : 'backward',
    }));
  }

  function moveMonth(offset: number) {
    const next = new Date(
      firstDay.getFullYear(),
      firstDay.getMonth() + offset,
      1,
    );

    changeMonth(localDate(next).slice(0, 7));
  }

  const calendarSwipe = useSwipePaging({
    onPrevious: () => moveMonth(-1),
    onNext: () => moveMonth(1),
  });

  return (
    <div className="home-view">
      <PageHeading title="ホーム">
        <span className="text-sm text-app-ink/60">{dateLabel(today)}</span>
      </PageHeading>

      {loadError && (
        <div
          role="alert"
          className="my-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-300"
        >
          <span>{loadError}</span>
          <Button
            rounded
            large
            inline
            clear
            onClick={() => setReloadToken((count) => count + 1)}
          >
            再試行
          </Button>
        </div>
      )}

      <TodayOverview
        overview={overview}
        onOpen={() =>
          overview.today ? onSelectDate(today) : onStartRecord(today)
        }
        onOpenAnalytics={onOpenAnalytics}
      />

      {renderMenuBoard?.(today)}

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
                  changeMonth(today.slice(0, 7));
                  setSelectedDate(today);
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
                onClick={() => moveMonth(-1)}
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
                onClick={() => moveMonth(1)}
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
                  ? onSelectDate(selectedDate)
                  : onStartRecord(selectedDate)
              }
            >
              {selectedSummary ? '記録を開く' : '種目を記録'}
              <span aria-hidden="true">→</span>
            </Button>
          </div>
        </Block>
      </details>

      <Block
        component="section"
        strong
        inset
        className="home-recent-section mx-0! my-6! rounded-2xl! border-0 p-4! ring-1 ring-app-ink/[0.06]"
      >
        <h2>直近の記録</h2>
        {overview.recent.length ? (
          <List className="home-recent-list -mx-4! my-1! mb-0!">
            {overview.recent.map((summary) => (
              <ListItem
                className="home-recent-row"
                key={summary.date}
                link
                linkComponent="button"
                contentClassName="w-full text-left"
                linkProps={{ type: 'button' }}
                title={dateLabel(summary.date)}
                subtitle={summary.names.join('、') || 'トレーニングメモ'}
                text={
                  summary.exerciseCount +
                  '種目 · ' +
                  summary.completed +
                  'セット完了'
                }
                onClick={() => onSelectDate(summary.date)}
              />
            ))}
          </List>
        ) : (
          <p className="home-muted text-xs text-app-ink/60 home-empty-recent py-3">
            記録を追加すると、ここから見返せます。
          </p>
        )}
      </Block>

      <Block
        component="section"
        strong
        inset
        className="home-volume-section mx-0! my-6! rounded-2xl! border-0 p-4! ring-1 ring-app-ink/[0.06]"
      >
        <div className="home-volume-heading flex flex-wrap items-baseline justify-between gap-2 [&>span]:text-xs [&>span]:text-app-ink/60">
          <h2>総負荷量</h2>
          <span>完了済みの通常重量種目</span>
        </div>
        <dl className="home-volume-list mt-4 grid grid-cols-2 gap-4 [&_dt]:text-xs [&_dt]:text-app-ink/60 [&_dd]:text-2xl [&_dd]:font-bold [&_dd]:tracking-tight [&_dd]:tabular-nums [&_dd>span]:ml-1 [&_dd>span]:text-xs [&_dd>span]:font-medium">
          {RECENT_PERIODS.map((days, index) => (
            <div key={days}>
              <dt>過去{days}日</dt>
              <dd>
                {periodVolume[index].value}
                <span>{periodVolume[index].unit}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="home-volume-note text-xs text-app-ink/60">
          ウォームアップ、自重、アシスト、有酸素は含みません。
        </p>
      </Block>
    </div>
  );
}
