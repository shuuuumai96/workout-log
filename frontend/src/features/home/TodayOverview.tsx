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
}: {
  overview: OverviewProps;
  onOpen: () => void;
}) {
  const completed = overview.today?.completed ?? 0;
  const unfinished = (overview.today?.total ?? 0) - completed;
  const hasRecord = Boolean(overview.today);
  const volume = formatHomeVolume(overview.volume);

  return (
    <div className="grid gap-4">
      <Block
        component="section"
        strong
        inset
        aria-label="今日のトレーニング"
        className="home-today mx-0! my-0! p-5!"
        colors={{ strongBgIos: 'bg-slate-950', textIos: 'text-white' }}
      >
        <h2 className="text-base! font-medium! text-slate-200">
          今日のトレーニング
        </h2>
        <div className="my-4 flex items-baseline gap-3">
          <strong className="home-completed text-7xl leading-none font-semibold tracking-tight text-pink-400 tabular-nums">
            {completed}
          </strong>
          <span className="text-base text-slate-300">セット記録</span>
        </div>
        <p className="mb-5! text-sm text-slate-300">
          {hasRecord
            ? `${overview.today?.exerciseCount ?? 0}種目を記録`
            : '今日の最初のセットを、ここから。'}
          {unfinished > 0 && <span>・入力途中 {unfinished}セット</span>}
        </p>
        <Button
          rounded
          large
          onClick={onOpen}
          colors={{ fillBgIos: 'bg-pink-600 active:bg-pink-700' }}
        >
          {hasRecord ? '今日の記録を開く' : '今日の種目を記録'}
        </Button>
      </Block>
      <div className="grid grid-cols-2 gap-3">
        <Block
          component="section"
          strong
          inset
          aria-label="今日の総負荷量"
          className="home-volume-today mx-0! my-0! min-w-0 p-4!"
          colors={{ strongBgIos: 'bg-violet-50 dark:bg-violet-950' }}
        >
          <h2 className="text-sm!">総負荷量</h2>
          <p className="mt-3! mb-0! break-all text-3xl leading-none font-semibold text-violet-700 dark:text-violet-300 tabular-nums">
            {volume.value}
            <span className="ml-1 text-sm font-normal">{volume.unit}</span>
          </p>
          <p className="mt-2! text-xs text-violet-900 dark:text-violet-300">
            完了した通常の重量種目
          </p>
          <div className="text-violet-500">
            <ActivitySparkline
              points={overview.week}
              metric="volume"
              label="過去7日間の総負荷量"
            />
          </div>
          <span className="mt-1 block text-xs text-violet-900 dark:text-violet-300">
            過去7日間
          </span>
        </Block>
        <Block
          component="section"
          strong
          inset
          aria-label="今日の有酸素運動"
          className="home-cardio-today mx-0! my-0! min-w-0 p-4!"
          colors={{ strongBgIos: 'bg-cyan-50 dark:bg-cyan-950' }}
        >
          <h2 className="text-sm!">有酸素運動</h2>
          <p className="mt-3! mb-0! text-3xl leading-none font-semibold text-cyan-800 dark:text-cyan-300 tabular-nums">
            {durationLabel(overview.cardioSeconds)}
          </p>
          <p className="mt-2! text-xs text-cyan-900 dark:text-cyan-300">
            運動時間（分:秒）
          </p>
          <div className="text-cyan-600 dark:text-cyan-300">
            <ActivitySparkline
              points={overview.week}
              metric="duration_seconds"
              label="過去7日間の有酸素運動時間"
            />
          </div>
          <span className="mt-1 block text-xs text-cyan-900 dark:text-cyan-300">
            過去7日間
          </span>
        </Block>
      </div>
    </div>
  );
}
