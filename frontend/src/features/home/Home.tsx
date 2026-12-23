import { Block, List, ListItem } from 'konsta/react';
import { useAtomValue } from 'jotai';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { localDate } from '../../../../shared/domain';
import type { HomeOverviewData } from '../../../../shared/schemas';
import { PageHeading } from '../../components/PageHeading';
import { RetryAlert } from '../../components/RetryAlert';
import {
  getCachedHomeOverview,
  journalDataAtom,
  journalDirtyAtom,
  journalRevisionAtom,
  loadHomeOverviewCached,
  scheduleIdleTask,
  useCachedResource,
} from '../../journal';
import { dateLabel, shiftDate } from '../../lib/dates';
import { isExpectedRequestError, logClassifiedError } from '../../lib/logger';
import { HomeCalendar } from './HomeCalendar';
import {
  formatHomeVolume,
  homeOverview,
  OVERVIEW_DAYS,
  RECENT_PERIODS,
} from './homeOverview';
import { TodayOverview } from './TodayOverview';

const MONTH_PREFIX_LENGTH = 7;
const NOON_SUFFIX = 'T12:00:00';
const MONTH_FIRST_DAY_SUFFIX = '-01';
const PREVIOUS_MONTH_PREFETCH_TIMEOUT_MS = 2500;
const PREVIOUS_MONTH_PREFETCH_FALLBACK_MS = 900;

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
  const fallbackOverview = useMemo(() => emptyOverview(today), [today]);

  const overviewResource = useCachedResource<HomeOverviewData>({
    cacheKey: `${today}:${month}`,
    revision,
    readCache: () => getCachedHomeOverview(today, month)?.data,
    load: () => loadHomeOverviewCached(today, month, revision),
    fallback: fallbackOverview,
    errorMessage: '最新の記録概要を読み込めませんでした。',
    logLabel: 'ホーム概要の取得に失敗しました',
  });

  useEffect(
    () =>
      scheduleIdleTask(
        () => {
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
        },
        PREVIOUS_MONTH_PREFETCH_TIMEOUT_MS,
        PREVIOUS_MONTH_PREFETCH_FALLBACK_MS,
      ),
    [today, month, revision],
  );

  // 未保存の下書きがある当日分だけはクライアント上の作業データを即時オーバーレイする。
  const serverOverview = overviewResource.data;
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
    changeMonth(shiftMonth(month, offset));
  }

  return (
    <div className="home-view">
      <PageHeading title="ホーム">
        <span className="text-sm text-app-ink/60">{dateLabel(today)}</span>
      </PageHeading>

      {overviewResource.error && (
        <RetryAlert
          message={overviewResource.error}
          onRetry={overviewResource.reload}
        />
      )}

      <TodayOverview
        overview={overview}
        onOpen={() =>
          overview.today ? onSelectDate(today) : onStartRecord(today)
        }
        onOpenAnalytics={onOpenAnalytics}
      />

      {renderMenuBoard?.(today)}

      <HomeCalendar
        today={today}
        month={month}
        direction={direction}
        selectedDate={selectedDate}
        overview={overview}
        onSelectDate={setSelectedDate}
        onChangeMonth={changeMonth}
        onMoveMonth={moveMonth}
        onOpenDate={onSelectDate}
        onStartRecord={onStartRecord}
      />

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
