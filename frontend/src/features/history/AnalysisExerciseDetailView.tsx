import { Button } from 'konsta/react';
import { lazy, Suspense, useMemo } from 'react';
import type {
  AnalyticsExerciseDetailData,
  ExerciseRecord,
} from '../../../../shared/schemas';
import { ChevronIcon } from '../../components/Icons';
import { dateLabel } from '../../lib/dates';
import { equipmentNames } from '../../lib/labels';
import {
  buildExerciseChartPoints,
  buildPersonalRecords,
  formatNumber,
  formatPerformedSetChip,
  isLowerBetterMetric,
  metricsForExercise,
  type AnalysisPeriod,
  type ExerciseMetric,
} from './analyticsModel';
import { ACCENT_TEXT_CLASS, AnalysisCard, PeriodBar } from './AnalysisShared';

const HistoryChart = lazy(() => import('./HistoryChart'));

const INITIAL_SESSION_LIST_LIMIT = 8;

export function AnalysisExerciseDetailView({
  exercise,
  loading,
  metrics,
  metric,
  onChangeMetric,
  points,
  filteredSessions,
  allSessionsCount,
  personalRecords,
  rangeCaption,
  period,
  onSelectPeriod,
  activeChartKey,
  showAllSessions,
  onSelectChartKey,
  onToggleShowAllSessions,
  onBackToOverview,
  onSelectDate,
  onShowAllPeriod,
}: {
  exercise: ExerciseRecord;
  loading: boolean;
  metrics: ReturnType<typeof metricsForExercise>;
  metric: ExerciseMetric;
  onChangeMetric: (metric: ExerciseMetric) => void;
  points: ReturnType<typeof buildExerciseChartPoints>;
  filteredSessions: AnalyticsExerciseDetailData['sessions'];
  allSessionsCount: number;
  personalRecords: ReturnType<typeof buildPersonalRecords>;
  rangeCaption: string;
  period: AnalysisPeriod;
  onSelectPeriod: (next: AnalysisPeriod) => void;
  activeChartKey: string | null;
  showAllSessions: boolean;
  onSelectChartKey: (key: string | null) => void;
  onToggleShowAllSessions: () => void;
  onBackToOverview: () => void;
  onSelectDate: (date: string) => void;
  onShowAllPeriod: () => void;
}) {
  const descriptor = metrics.find((item) => item.key === metric) ?? metrics[0];
  const lowerBetter = isLowerBetterMetric(metric);
  const activePoint = activeChartKey
    ? points.find((item) => item.key === activeChartKey)
    : undefined;

  const bestPoint = useMemo(() => {
    if (points.length === 0) {
      return undefined;
    }

    return points.reduce((best, cur) =>
      lowerBetter
        ? cur.value < best.value
          ? cur
          : best
        : cur.value > best.value
          ? cur
          : best,
    );
  }, [points, lowerBetter]);

  const progressDelta = useMemo(() => {
    if (points.length < 2 || metric === 'pace') {
      return null;
    }

    const first = points[0].value;
    const latest = points[points.length - 1].value;
    const rawDiff = latest - first;

    if (Math.abs(rawDiff) < 0.01) {
      return null;
    }

    const improved = lowerBetter ? rawDiff < 0 : rawDiff > 0;
    const sign = rawDiff > 0 ? '+' : '';

    return {
      label: `${sign}${formatNumber(rawDiff, 1)} ${descriptor?.unit ?? ''}`,
      improved,
    };
  }, [points, metric, lowerBetter, descriptor?.unit]);

  const chartData = useMemo(
    () =>
      points.map((point) => ({
        key: point.key,
        axisLabel: point.axisLabel,
        value: point.value,
      })),
    [points],
  );

  const recentSessions = useMemo(() => {
    const reversed = [...filteredSessions].reverse();

    return showAllSessions
      ? reversed
      : reversed.slice(0, INITIAL_SESSION_LIST_LIMIT);
  }, [filteredSessions, showAllSessions]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBackToOverview}
            className="mb-1 inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
          >
            <ChevronIcon direction="left" className="size-3.5" />
            <span>全体サマリーに戻る</span>
          </button>
          <h2 className="text-xl font-bold [overflow-wrap:anywhere]">
            {exercise.name}
          </h2>
          <p className="my-0.5! text-xs text-app-ink/60">
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
            {allSessionsCount > 0 ? ` · 通算 ${allSessionsCount}日実施` : ''}
          </p>
        </div>
      </div>

      <AnalysisCard ariaLabel={`${exercise.name}の推移`}>
        <PeriodBar period={period} onSelectPeriod={onSelectPeriod} />

        {metrics.length > 1 && (
          <div
            role="group"
            aria-label="種目の指標"
            className="mb-3.5 flex gap-1.5"
          >
            {metrics.map((item) => {
              const active = item.key === metric;

              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeMetric(item.key)}
                  className={`min-h-8 flex-1 rounded-xl px-2 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-app-ink/10 text-app-ink'
                      : 'bg-transparent text-app-ink/55 hover:bg-app-ink/5'
                  }`}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>
        )}

        {loading ? (
          <p
            role="status"
            className="py-12 text-center text-sm text-app-ink/55"
          >
            データを読み込んでいます…
          </p>
        ) : points.length === 0 || !descriptor || !bestPoint ? (
          <div className="py-8 text-center">
            <p className="my-1! text-sm font-medium text-app-ink/70">
              {allSessionsCount > 0
                ? 'この期間には記録がありません'
                : 'この種目の完了済みセットがまだありません'}
            </p>
            {allSessionsCount > 0 && period !== 'all' ? (
              <Button rounded inline clear onClick={onShowAllPeriod}>
                全期間を表示
              </Button>
            ) : (
              <Button rounded inline clear onClick={onBackToOverview}>
                全体サマリーへ戻る
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="history-chart-title mb-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs! font-semibold! tracking-wide text-app-ink/55">
                  {descriptor.label}（
                  {activePoint ? '選択した記録日' : '期間ベスト'}）
                </h3>
                {activePoint ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectDate(activePoint.date)}
                      className="inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
                    >
                      <span>記録を開く</span>
                      <ChevronIcon direction="right" className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectChartKey(null)}
                      className="text-xs font-medium text-app-ink/55"
                    >
                      解除
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-app-ink/50 tabular-nums">
                    {points.length}回記録
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
                <div className="flex items-baseline gap-1.5">
                  <strong
                    className={`text-[2.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums ${ACCENT_TEXT_CLASS[descriptor.accent]}`}
                  >
                    {(activePoint ?? bestPoint).formattedValue}
                  </strong>
                  <span className="text-sm font-semibold text-app-ink/65">
                    {(activePoint ?? bestPoint).unit}
                  </span>
                </div>
                {!activePoint && progressDelta && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                      progressDelta.improved
                        ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                        : 'bg-app-ink/8 text-app-ink/65'
                    }`}
                  >
                    {progressDelta.label}
                  </span>
                )}
              </div>

              <p className="mt-1! mb-0! text-xs text-app-ink/60 tabular-nums">
                {activePoint
                  ? `${activePoint.titleLabel} · ${activePoint.detailText}`
                  : `${bestPoint.titleLabel} · ${bestPoint.detailText}（${rangeCaption}）`}
              </p>
            </div>

            <div className="history-chart h-56 min-w-0">
              <Suspense
                fallback={
                  <p
                    role="status"
                    className="py-16 text-center text-xs text-app-ink/55"
                  >
                    グラフを読み込んでいます…
                  </p>
                }
              >
                <HistoryChart
                  mode="area"
                  data={chartData}
                  accent={descriptor.accent}
                  activeKey={activeChartKey}
                  isPace={metric === 'pace'}
                  onSelectKey={onSelectChartKey}
                />
              </Suspense>
            </div>

            <p className="history-chart-note mt-2! mb-0! text-[11px] text-app-ink/50">
              完了済みのセットを集計（ウォームアップ除外）。
              {metric === 'estimated_1rm'
                ? '推定1RMは 重量×(1+回数/40) による計算上の目安です。'
                : '点をタップするとその日の実績を確認できます。'}
            </p>
          </>
        )}
      </AnalysisCard>

      {personalRecords.length > 0 && (
        <AnalysisCard ariaLabel="自己ベスト">
          <h3 className="mb-2 text-base font-semibold">自己ベスト（全期間）</h3>
          <div className="-mx-2 divide-y divide-app-ink/8">
            {personalRecords.map((record) => (
              <button
                key={record.label}
                type="button"
                onClick={() => onSelectDate(record.date)}
                className="flex min-h-13 w-full items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-ink/4"
              >
                <div className="min-w-0">
                  <span className="block text-sm font-semibold">
                    {record.label}
                  </span>
                  <span className="block text-xs text-app-ink/55 tabular-nums">
                    {record.caption}
                  </span>
                </div>
                <div className="flex shrink-0 items-baseline gap-1">
                  <strong className="text-lg font-bold tabular-nums">
                    {record.value}
                  </strong>
                  {record.unit && (
                    <span className="text-xs font-medium text-app-ink/60">
                      {record.unit}
                    </span>
                  )}
                  <ChevronIcon
                    direction="right"
                    className="ml-1 size-4 text-app-ink/35"
                  />
                </div>
              </button>
            ))}
          </div>
        </AnalysisCard>
      )}

      {recentSessions.length > 0 && (
        <AnalysisCard ariaLabel="この種目の履歴">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold">この種目の記録</h3>
            <span className="text-xs text-app-ink/55 tabular-nums">
              {filteredSessions.length}日分
            </span>
          </div>
          <div className="divide-y divide-app-ink/8">
            {recentSessions.map((session) => (
              <div key={session.date} className="py-3 first:pt-1 last:pb-0">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">
                    {dateLabel(session.date)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectDate(session.date)}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
                  >
                    <span>記録を開く</span>
                    <ChevronIcon direction="right" className="size-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {session.performed_sets.map((set, index) => (
                    <span
                      key={index}
                      className="rounded-lg bg-app-ink/6 px-2.5 py-1 text-xs font-medium tabular-nums"
                    >
                      <span className="mr-1 text-app-ink/45">{index + 1}.</span>
                      {formatPerformedSetChip(set, exercise)}
                      {set.rir !== null ? ` (RIR ${set.rir})` : ''}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {filteredSessions.length > INITIAL_SESSION_LIST_LIMIT && (
            <div className="mt-3 text-center">
              <Button rounded inline clear onClick={onToggleShowAllSessions}>
                {showAllSessions
                  ? '表示を折りたたむ'
                  : `さらに表示（全${filteredSessions.length}日）`}
              </Button>
            </div>
          )}
        </AnalysisCard>
      )}
    </div>
  );
}
