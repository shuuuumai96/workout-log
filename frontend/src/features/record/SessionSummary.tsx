import { Button } from 'konsta/react';
import { ChevronIcon } from '../../components/Icons';
import { exerciseKind } from '../../../../shared/exerciseRules';
import type { SetData } from '../../../../shared/schemas';
import { dateLabel } from '../../lib/dates';
import { exerciseOccurrences } from '../../lib/exerciseOccurrences';
import type { RecordExercise } from './recordDay';
import {
  durationValue,
  formatPersonalBestLabel,
  WEIGHT_UNITS,
  type TimeUnit,
  type WeightUnit,
} from './setPresentation';

const ROW_DELAY_MS = 45;
const MAX_DELAYED_ROWS = 6;
const WEIGHT_FRACTION_DIGITS = 2;

const weightFormat = new Intl.NumberFormat('ja-JP', {
  maximumFractionDigits: WEIGHT_FRACTION_DIGITS,
});

const formatWeight = (kg: number, unit: WeightUnit) => {
  const { factor, label } = WEIGHT_UNITS[unit];

  return `${weightFormat.format(kg * factor)}${label}`;
};

const totalReps = (rows: readonly SetData[]) =>
  rows.reduce((sum, row) => sum + (row.reps ?? 0), 0);

const maxWeight = (rows: readonly SetData[]) =>
  rows.reduce((max, row) => Math.max(max, row.weight_kg ?? 0), 0);

const EXERCISE_RESULT = {
  cardio: (rows, _unit, timeUnit) =>
    durationValue(
      rows.reduce((sum, row) => sum + (row.duration_seconds ?? 0), 0),
      timeUnit,
    ),
  weighted: (rows, unit) => formatWeight(maxWeight(rows), unit),
  bodyweight: (rows, unit) =>
    rows.some((row) => row.weight_kg !== null)
      ? formatWeight(maxWeight(rows), unit)
      : `${totalReps(rows)}回`,
  assisted: () => '',
} satisfies Record<
  ReturnType<typeof exerciseKind>,
  (rows: readonly SetData[], unit: WeightUnit, timeUnit: TimeUnit) => string
>;

export function SessionSummary({
  entries,
  date,
  onBack,
  unit,
  timeUnit,
}: {
  entries: RecordExercise[];
  date: string;
  onBack: () => void;
  unit: WeightUnit;
  timeUnit: TimeUnit;
}) {
  const exercises = entries
    .filter((entry) => entry.completeCount > 0)
    .map((entry) => ({
      ...entry,
      sets: entry.sets.filter((set) => set.is_completed),
    }));
  const occurrences = exerciseOccurrences(exercises.map(({ link }) => link));
  const sets = exercises.flatMap((entry) => entry.sets);
  const reps = totalReps(sets);

  return (
    <div className="session-receipt space-y-5">
      <Button
        rounded
        large
        inline
        clear
        className="back-link mb-3 gap-0.5"
        onClick={onBack}
      >
        <ChevronIcon direction="left" className="size-4" />
        <span>入力に戻る</span>
      </Button>
      <div className="receipt-top space-y-5 text-center">
        <p>{dateLabel(date)}</p>
        <h1>今日の記録</h1>
        <div className="receipt-count flex items-baseline justify-center gap-3 [&>strong]:text-7xl [&>strong]:font-semibold [&>strong]:tabular-nums [&>span]:text-app-ink/55">
          <strong>{sets.length}</strong>
          <span>セットを記録</span>
        </div>
        <p>
          {exercises.length}種目
          {reps > 0 && (
            <>
              {' '}
              <span>・</span> 合計{reps}回
            </>
          )}
        </p>
      </div>
      <div className="receipt-list divide-y divide-black/10 [&>div]:flex [&>div]:items-center [&>div]:justify-between [&>div]:gap-4 [&>div]:py-4 [&_small]:block">
        {exercises.map(({ link, exercise, sets: rows, bestKinds }, index) => {
          const bestLabel =
            bestKinds.length > 0
              ? formatPersonalBestLabel(bestKinds, exercise)
              : '';
          const occurrence = occurrences.get(link.id);
          const result = EXERCISE_RESULT[exerciseKind(exercise)](
            rows,
            unit,
            timeUnit,
          );

          return (
            <div
              key={link.id}
              style={{
                animationDelay: `${Math.min(index, MAX_DELAYED_ROWS) * ROW_DELAY_MS}ms`,
              }}
            >
              <div>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <strong>{exercise.name}</strong>
                  {occurrence && (
                    <span className="text-xs font-normal text-app-ink/55">
                      {occurrence}
                    </span>
                  )}
                </div>
                <small>
                  {rows.length}セット{bestLabel ? ` ・ ★ ${bestLabel}` : ''}
                </small>
              </div>
              <b>{result}</b>
            </div>
          );
        })}
      </div>
      <Button
        rounded
        large
        inline
        className="primary full-width w-full!"
        onClick={onBack}
      >
        記録に戻る
      </Button>
    </div>
  );
}
