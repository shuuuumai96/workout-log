import { Block, List, ListItem } from 'konsta/react';
import { useAtomValue } from 'jotai';
import { useMemo, type ReactNode } from 'react';
import { localDate } from '../../../../shared/domain';
import type { HomeOverviewData } from '../../../../shared/schemas';
import {
  HomeRecentSkeleton,
  HomeTodaySkeleton,
} from '../../components/LoadingSkeleton';
import { PageHeading } from '../../components/PageHeading';
import { RetryAlert } from '../../components/RetryAlert';
import {
  homeOverviewResource,
  journalDataAtom,
  journalDirtyAtom,
  journalRevisionAtom,
  useViewResource,
} from '../../journal';
import { dateLabel, shiftDate } from '../../lib/dates';
import { overlayTodayDraft, OVERVIEW_DAYS } from './homeOverview';
import { MuscleRecoveryStrip } from './MuscleRecoveryStrip';
import { TodayOverview } from './TodayOverview';

const MONTH_PREFIX_LENGTH = 7;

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
    muscleLastUsed: {},
  };
}

export interface HomeProps {
  onSelectDate: (date: string) => void;
  onStartRecord?: (date: string) => void;
  onOpenAnalytics?: (metric: 'volume' | 'cardio') => void;
  menuBoard?: ReactNode;
}

export default function Home({
  onSelectDate,
  onStartRecord = onSelectDate,
  onOpenAnalytics,
  menuBoard,
}: HomeProps) {
  const revision = useAtomValue(journalRevisionAtom);
  const dirty = useAtomValue(journalDirtyAtom);
  const workingData = useAtomValue(journalDataAtom);
  const today = localDate();
  const currentMonth = today.slice(0, MONTH_PREFIX_LENGTH);
  const fallbackOverview = useMemo(() => emptyOverview(today), [today]);

  const overviewParams = useMemo(
    () => ({ today, month: currentMonth }),
    [today, currentMonth],
  );
  const overviewResource = useViewResource(
    homeOverviewResource,
    overviewParams,
    {
      revision,
      fallback: fallbackOverview,
      errorMessage: '最新の記録概要を読み込めませんでした。',
      logLabel: 'ホーム概要の取得に失敗しました',
    },
  );

  // 未保存の下書きがある当日分だけはクライアント上の作業データを即時オーバーレイする。
  const serverOverview = overviewResource.data;
  const overview = useMemo<HomeOverviewData>(
    () =>
      dirty
        ? overlayTodayDraft(serverOverview, workingData, today)
        : serverOverview,
    [dirty, serverOverview, today, workingData],
  );
  const showOverviewSkeleton =
    !overviewResource.loaded && !overviewResource.error && !dirty;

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

      {showOverviewSkeleton ? (
        <HomeTodaySkeleton />
      ) : (
        <TodayOverview
          overview={overview}
          onOpen={() =>
            overview.today ? onSelectDate(today) : onStartRecord(today)
          }
          onOpenAnalytics={onOpenAnalytics}
        />
      )}

      {menuBoard}

      {!showOverviewSkeleton && (
        <MuscleRecoveryStrip
          today={today}
          muscleLastUsed={overview.muscleLastUsed}
        />
      )}

      {showOverviewSkeleton ? (
        <HomeRecentSkeleton />
      ) : (
        <Block
          component="section"
          strong
          inset
          className="home-recent-section mx-0! my-6! rounded-2xl! border-0 p-4! ring-1 ring-app-ink/6"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h2>直近の記録</h2>
            <span className="text-xs text-app-ink/50 tabular-nums">
              今月 {overview.currentMonthDaysCount}日 · 累計{' '}
              {overview.completedDaysCount}日
            </span>
          </div>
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
                    'セット'
                  }
                  onClick={() => onSelectDate(summary.date)}
                />
              ))}
            </List>
          ) : (
            <p className="home-muted text-xs text-app-ink/60 home-empty-recent py-3">
              まだ記録がありません
            </p>
          )}
        </Block>
      )}
    </div>
  );
}
