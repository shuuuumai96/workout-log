import { Block, Button } from 'konsta/react';
import ActivitySparkline from './ActivitySparkline';
import {
  durationLabel,
  formatHomeVolume,
  type HomeOverview,
} from './homeOverview';
import type { HomeOverviewData } from '../../../../shared/schemas';

type OverviewProps = Pick<
  HomeOverviewData,
  'volume' | 'cardioSeconds' | 'week'
> & {
  today: HomeOverviewData['today'] | HomeOverview['today'];
};

export function TodayOverview({
  overview,
  onOpen,
  onOpenAnalytics,
}: {
  overview: OverviewProps;
  onOpen: () => void;
  onOpenAnalytics?: (metric: 'volume' | 'cardio') => void;
}) {
  const completed = overview.today?.completed ?? 0;
  const unfinished = (overview.today?.total ?? 0) - completed;
  const hasRecord = Boolean(overview.today);
  const volume = formatHomeVolume(overview.volume);

  return (
    <div className="grid gap-3.5">
      <Block
        component="section"
        strong
        inset
        aria-label="今日のトレーニング"
        className="home-today mx-0! my-0! rounded-2xl! border-0 bg-app-panel! p-5! ring-1 ring-app-ink/[0.06]"
      >
        <h2 className="text-sm! font-medium! text-app-ink/55">
          今日のトレーニング
        </h2>
        <div className="my-3.5 flex items-baseline gap-2.5">
          <strong className="home-completed text-6xl leading-none font-bold tracking-[-0.03em] text-primary tabular-nums">
            {completed}
          </strong>
          <span className="text-base font-medium text-app-ink/65">
            セット記録
          </span>
        </div>
        <p className="mt-0! mb-5! text-sm text-app-ink/60">
          {hasRecord
            ? `${overview.today?.exerciseCount ?? 0}種目を記録`
            : '今日の最初のセットを、ここから。'}
          {unfinished > 0 && <span>・入力途中 {unfinished}セット</span>}
        </p>
        <Button rounded large onClick={onOpen}>
          {hasRecord ? '今日の記録を開く' : '今日の種目を記録'}
        </Button>
      </Block>
      <div className="grid grid-cols-2 gap-3">
        <Block
          component="section"
          strong
          inset
          aria-label="今日の総負荷量"
          className="home-volume-today relative mx-0! my-0! min-w-0 rounded-2xl! border-0 bg-app-panel! p-4! ring-1 ring-app-ink/[0.06] transition-transform duration-100 motion-safe:has-[button:active]:scale-[0.98]"
        >
          <h2 className="text-sm! font-medium! text-app-ink/60">
            {onOpenAnalytics ? (
              <button
                type="button"
                aria-label="総負荷量の分析を見る"
                onClick={() => onOpenAnalytics('volume')}
                className="flex w-full cursor-pointer items-center justify-between gap-1 text-left after:absolute after:inset-0 after:rounded-2xl after:content-['']"
              >
                <span>総負荷量</span>
                <span
                  aria-hidden="true"
                  className="text-base leading-none font-normal text-app-ink/35"
                >
                  ›
                </span>
              </button>
            ) : (
              '総負荷量'
            )}
          </h2>
          <p className="mt-2.5! mb-0! break-all text-3xl leading-none font-bold tracking-[-0.02em] text-app-ink tabular-nums">
            {volume.value}
            <span className="ml-1 text-sm font-medium text-app-ink/55">
              {volume.unit}
            </span>
          </p>
          <p className="mt-1.5! mb-2.5! text-xs text-app-ink/50">過去7日間</p>
          <div className="text-primary/80">
            <ActivitySparkline
              points={overview.week}
              metric="volume"
              label="過去7日間の総負荷量"
            />
          </div>
        </Block>
        <Block
          component="section"
          strong
          inset
          aria-label="今日の有酸素運動"
          className="home-cardio-today relative mx-0! my-0! min-w-0 rounded-2xl! border-0 bg-app-panel! p-4! ring-1 ring-app-ink/[0.06] transition-transform duration-100 motion-safe:has-[button:active]:scale-[0.98]"
        >
          <h2 className="text-sm! font-medium! text-app-ink/60">
            {onOpenAnalytics ? (
              <button
                type="button"
                aria-label="有酸素運動の分析を見る"
                onClick={() => onOpenAnalytics('cardio')}
                className="flex w-full cursor-pointer items-center justify-between gap-1 text-left after:absolute after:inset-0 after:rounded-2xl after:content-['']"
              >
                <span>有酸素運動</span>
                <span
                  aria-hidden="true"
                  className="text-base leading-none font-normal text-app-ink/35"
                >
                  ›
                </span>
              </button>
            ) : (
              '有酸素運動'
            )}
          </h2>
          <p className="mt-2.5! mb-0! text-3xl leading-none font-bold tracking-[-0.02em] text-app-ink tabular-nums">
            {durationLabel(overview.cardioSeconds)}
          </p>
          <p className="mt-1.5! mb-2.5! text-xs text-app-ink/50">過去7日間</p>
          <div className="text-emerald-600/80 dark:text-emerald-400/80">
            <ActivitySparkline
              points={overview.week}
              metric="duration_seconds"
              label="過去7日間の有酸素運動時間"
            />
          </div>
        </Block>
      </div>
    </div>
  );
}
