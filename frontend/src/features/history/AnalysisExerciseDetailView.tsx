import { Button } from 'konsta/react';
import { lazy, Suspense, useMemo, useState } from 'react';
import { ChevronIcon } from '../../components/Icons';
import { dateLabel } from '../../lib/dates';
import { equipmentNames } from '../../lib/labels';
import { useAnalysisContext } from './AnalysisContext';
import { AnalysisPeriodBar, AnalysisSection } from './AnalysisPeriodBar';
import {
  ACCENT_TEXT_CLASS,
  formatPerformedSetChip,
  summarizeExerciseProgress,
} from './analyticsModel';

const ExerciseTrendChart = lazy(() =>
  import('./HistoryChart').then((module) => ({
    default: module.ExerciseTrendChart,
  })),
);

const INITIAL_SESSION_LIST_LIMIT = 8;

export function AnalysisExerciseDetailView() {
  const {
    state: { period, activeChartKey, detail },
    actions: {
      selectPeriod,
      selectChartKey,
      changeExerciseMetric,
      selectExercise,
      selectDate,
    },
  } = useAnalysisContext();
  const [showAllSessions, setShowAllSessions] = useState(false);

  const descriptor = detail
    ? (detail.metrics.find((item) => item.key === detail.metric) ??
      detail.metrics[0])
    : undefined;
  const points = detail?.points;
  const detailMetric = detail?.metric;
  const filteredSessions = detail?.filteredSessions;
  const activePoint =
    activeChartKey && points
      ? points.find((item) => item.key === activeChartKey)
      : undefined;

  const { latestPoint, bestPoint, progressDelta } = useMemo(
    () =>
      points && detailMetric
        ? summarizeExerciseProgress(
            points,
            detailMetric,
            descriptor?.unit ?? '',
          )
        : { latestPoint: undefined, bestPoint: undefined, progressDelta: null },
    [points, detailMetric, descriptor?.unit],
  );

  const chartData = useMemo(
    () =>
      (points ?? []).map((point) => ({
        key: point.key,
        axisLabel: point.axisLabel,
        value: point.value,
      })),
    [points],
  );

  const recentSessions = useMemo(() => {
    const reversed = [...(filteredSessions ?? [])].reverse();

    return showAllSessions
      ? reversed
      : reversed.slice(0, INITIAL_SESSION_LIST_LIMIT);
  }, [filteredSessions, showAllSessions]);

  if (!detail) {
    return null;
  }

  const {
    exercise,
    loading,
    metrics,
    metric,
    allSessionsCount,
    personalRecords,
    rangeCaption,
  } = detail;
  const displayPoint = activePoint ?? latestPoint ?? bestPoint;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => selectExercise('')}
            className="mb-1 inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
          >
            <ChevronIcon direction="left" className="size-3.5" />
            <span>全体サマリーに戻る</span>
          </button>
          <h2 className="text-xl font-bold wrap-anywhere">{exercise.name}</h2>
          <p className="my-0.5! text-xs text-app-ink/60">
            {exercise.muscle_group} · {equipmentNames[exercise.equipment]}
            {allSessionsCount > 0 ? ` · 通算 ${allSessionsCount}日実施` : ''}
          </p>
        </div>
      </div>

      <AnalysisSection ariaLabel={`${exercise.name}の推移`}>
        <AnalysisPeriodBar period={period} onSelectPeriod={selectPeriod} />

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
                  onClick={() => changeExerciseMetric(item.key)}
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
        ) : detail.points.length === 0 ||
          !descriptor ||
          !displayPoint ||
          !bestPoint ? (
          <div className="py-8 text-center">
            <p className="my-1! text-sm font-medium text-app-ink/70">
              {allSessionsCount > 0
                ? 'この期間には記録がありません'
                : 'この種目の完了済みセットがまだありません'}
            </p>
            {allSessionsCount > 0 && period !== 'all' ? (
              <Button rounded inline clear onClick={() => selectPeriod('all')}>
                全期間を表示
              </Button>
            ) : (
              <Button rounded inline clear onClick={() => selectExercise('')}>
                全体サマリーへ戻る
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="history-chart-title mb-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs! font-semibold! tracking-wide text-app-ink/55">
                  {descriptor.label} · {activePoint ? '選択日' : '最新'}
                </h3>
                {activePoint ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => selectDate(activePoint.date)}
                      className="inline-flex items-center gap-0.5 text-xs font-semibold text-app-action"
                    >
                      <span>記録を開く</span>
                      <ChevronIcon direction="right" className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => selectChartKey(null)}
                      className="text-xs font-medium text-app-ink/55"
                    >
                      解除
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-app-ink/50 tabular-nums">
                    {detail.points.length}回記録
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-baseline gap-2">
                <div className="flex items-baseline gap-1.5">
                  <strong
                    className={`text-[2.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums ${ACCENT_TEXT_CLASS[descriptor.accent]}`}
                  >
                    {displayPoint.formattedValue}
                  </strong>
                  <span className="text-sm font-semibold text-app-ink/65">
                    {displayPoint.unit}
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
                  : `${displayPoint.titleLabel} · ${displayPoint.detailText}`}
              </p>
              {!activePoint && bestPoint.key !== displayPoint.key && (
                <p className="mt-0.5! mb-0! text-[11px] text-app-ink/50 tabular-nums">
                  期間ベスト {bestPoint.formattedValue}
                  {bestPoint.unit}（{bestPoint.titleLabel} · {rangeCaption}）
                </p>
              )}
            </div>

            <div className="history-chart h-56 min-w-0 md:h-64">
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
                <ExerciseTrendChart
                  data={chartData}
                  accent={descriptor.accent}
                  activeKey={activeChartKey}
                  bestKey={bestPoint.key}
                  isPace={metric === 'pace'}
                  onSelectKey={selectChartKey}
                />
              </Suspense>
            </div>

            {metric === 'estimated_1rm' && (
              <p className="history-chart-note mt-2! mb-0! text-[11px] text-app-ink/50">
                推定1RM = 重量×(1+回数/40)（目安）
              </p>
            )}
          </>
        )}
      </AnalysisSection>

      {personalRecords.length > 0 && (
        <AnalysisSection ariaLabel="自己ベスト">
          <h3 className="mb-2 text-base font-semibold">自己ベスト（全期間）</h3>
          <div
            className={`grid grid-cols-1 divide-y divide-app-ink/8 md:divide-y-0 md:divide-x ${
              personalRecords.length === 1
                ? 'md:grid-cols-1'
                : personalRecords.length === 2
                  ? 'md:grid-cols-2'
                  : 'md:grid-cols-3'
            }`}
          >
            {personalRecords.map((record) => (
              <button
                key={record.label}
                type="button"
                onClick={() => selectDate(record.date)}
                className="flex min-h-13 w-full items-center justify-between gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-app-ink/4 md:flex-col md:items-start md:justify-between md:rounded-none md:px-4 md:py-2 md:first:pl-1 md:last:pr-1"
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
                  <strong className="text-lg font-bold tabular-nums md:text-2xl">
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
        </AnalysisSection>
      )}

      {recentSessions.length > 0 && (
        <AnalysisSection ariaLabel="この種目の履歴">
          <div className="mb-2 flex items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold">この種目の記録</h3>
            <span className="text-xs text-app-ink/55 tabular-nums">
              {detail.filteredSessions.length}日分
            </span>
          </div>
          <div className="divide-y divide-app-ink/8">
            {recentSessions.map((session) => {
              const isBestDay = bestPoint?.date === session.date;

              return (
                <div key={session.date} className="py-3 first:pt-1 last:pb-0">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">
                        {dateLabel(session.date)}
                      </span>
                      {isBestDay && detail.filteredSessions.length > 1 && (
                        <span className="rounded-full bg-emerald-500/14 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          期間ベスト
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => selectDate(session.date)}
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
                        <span className="mr-1 text-app-ink/45">
                          {index + 1}.
                        </span>
                        {formatPerformedSetChip(set, exercise)}
                        {set.rir !== null ? ` (RIR ${set.rir})` : ''}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {detail.filteredSessions.length > INITIAL_SESSION_LIST_LIMIT && (
            <div className="mt-3 text-center">
              <Button
                rounded
                inline
                clear
                onClick={() => setShowAllSessions((current) => !current)}
              >
                {showAllSessions
                  ? '表示を折りたたむ'
                  : `さらに表示（全${detail.filteredSessions.length}日）`}
              </Button>
            </div>
          )}
        </AnalysisSection>
      )}
    </div>
  );
}
