import { Button, Segmented, SegmentedButton } from 'konsta/react';
import { memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import { localDate } from '../../../../shared/domain';
import { ChevronIcon } from '../../components/Icons';
import { ItemMenu } from '../../components/ItemMenu';
import { dateLabel, shiftDate } from '../../lib/dates';
import type { TimeUnit, WeightUnit } from './setPresentation';

export type RecordTimerProps = {
  shown: boolean;
  exerciseId?: string;
  exerciseName?: string;
  exerciseRestSeconds?: number;
  onChangeExerciseRestSeconds?: (seconds: number) => void;
  autoStartTrigger?: { id: number; seconds: number } | null;
};

export const RecordControls = memo(function RecordControls({
  date,
  onDateChange,
  onPickExercise,
  shown,
  recordVisible,
  exerciseCount,
  completeCount,
  hasStrength,
  hasCardio,
  unit,
  timeUnit,
  setUnit,
  setTimeUnit,
  onOpenMenuBoard,
  hasWorkout = false,
  onMoveWorkout,
  onSaveTemplate,
  onDeleteWorkout,
  timerContext,
  renderTimer,
}: {
  date: string;
  onDateChange: (value: string) => void;
  onPickExercise: () => void;
  shown: boolean;
  recordVisible: boolean;
  exerciseCount: number;
  completeCount: number;
  hasStrength: boolean;
  hasCardio: boolean;
  unit: WeightUnit;
  timeUnit: TimeUnit;
  setUnit: (value: WeightUnit) => void;
  setTimeUnit: (value: TimeUnit) => void;
  onOpenMenuBoard?: () => void;
  hasWorkout?: boolean;
  onMoveWorkout?: () => void;
  onSaveTemplate?: () => void;
  onDeleteWorkout?: () => void;
  timerContext?: Omit<RecordTimerProps, 'shown'>;
  renderTimer?: (props: RecordTimerProps) => ReactNode;
}) {
  const controlsRef = useRef<HTMLDivElement>(null);
  const hasExercises = exerciseCount > 0;
  const isToday = date === localDate();

  useLayoutEffect(() => {
    const controls = controlsRef.current;
    const page = controls?.parentElement;

    if (!shown || !recordVisible || !controls || !page) {
      return;
    }

    // 固定部分の実寸を使い、種目への移動や入力欄のフォーカスで隠れないようにする。
    const measure = () => {
      const height = controls.getBoundingClientRect().height;

      if (height > 0) {
        page.style.setProperty('--record-controls-height', `${height}px`);
      }
    };

    measure();
    const observer = new ResizeObserver(measure);

    observer.observe(controls);

    return () => observer.disconnect();
  }, [shown, recordVisible, hasExercises]);

  return (
    <div
      className="record-controls sticky top-0 z-20 -mx-4 border-b border-app-ink/8 bg-app-surface px-4 pb-2"
      ref={controlsRef}
      hidden={!shown}
      role="region"
      aria-label="記録の操作"
    >
      <div className="record-toolbar flex min-h-12 items-center justify-between gap-1">
        <h1 className="visually-hidden sr-only">日別の記録</h1>
        <div className="record-date flex min-w-0 items-center">
          <Button
            rounded
            large
            inline
            clear
            className="icon-button size-9! shrink-0 p-0!"
            aria-label="前日"
            onClick={() => onDateChange(shiftDate(date, -1))}
          >
            <ChevronIcon direction="left" className="size-4.5" />
          </Button>
          <label className="date-control relative m-0 flex h-11 items-center text-base font-semibold whitespace-nowrap text-app-ink [&>input]:absolute [&>input]:inset-0 [&>input]:m-0 [&>input]:h-full [&>input]:opacity-0">
            <span>{dateLabel(date)}</span>
            <input
              type="date"
              aria-label="記録日"
              value={date}
              onChange={(e) => {
                if (e.target.value) {
                  onDateChange(e.target.value);
                }
              }}
            />
          </label>
          <Button
            rounded
            large
            inline
            clear
            className="icon-button size-9! shrink-0 p-0!"
            aria-label="翌日"
            onClick={() => onDateChange(shiftDate(date, 1))}
          >
            <ChevronIcon direction="right" className="size-4.5" />
          </Button>
          <Button
            rounded
            large
            inline
            clear
            className={`text-button px-2! ${isToday ? 'text-app-ink/40!' : 'font-semibold!'}`}
            colors={isToday ? undefined : { textIos: 'text-app-action' }}
            onClick={() => onDateChange(localDate())}
          >
            今日
          </Button>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {hasWorkout && (
            <ItemMenu label="この日の操作">
              {onMoveWorkout && (
                <Button rounded large inline clear onClick={onMoveWorkout}>
                  記録日を変更
                </Button>
              )}
              {hasExercises && onSaveTemplate && (
                <Button rounded large inline clear onClick={onSaveTemplate}>
                  テンプレートとして保存
                </Button>
              )}
              {onDeleteWorkout && (
                <Button
                  rounded
                  large
                  inline
                  clear
                  className="danger-text text-red-600! dark:text-red-300!"
                  onClick={onDeleteWorkout}
                >
                  この日の記録を削除
                </Button>
              )}
            </ItemMenu>
          )}
          <Button
            rounded
            large
            inline
            className="primary record-add size-10! shrink-0 p-0! text-xl!"
            aria-label="種目を追加"
            onClick={onPickExercise}
          >
            <span aria-hidden="true">＋</span>
          </Button>
        </div>
      </div>
      <div className="record-summary flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 py-1 text-xs text-app-ink/60">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="whitespace-nowrap tabular-nums">
            {exerciseCount}種目 · {completeCount}セット
          </span>
          {onOpenMenuBoard && (
            <button
              type="button"
              aria-label="メニュー表を開く"
              className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-app-ink/[0.06] px-2 text-xs font-medium text-app-ink/80 active:bg-app-ink/12"
              onClick={onOpenMenuBoard}
            >
              <svg
                viewBox="0 0 16 16"
                aria-hidden="true"
                className="size-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              >
                <path d="M3 4.5h10M3 8h10M3 11.5h6.5" />
              </svg>
              <span>メニュー</span>
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center justify-end gap-1.5 [&_button[aria-pressed=false]]:text-app-ink/75!">
          {(hasStrength || !hasCardio) && (
            <Segmented
              strong
              className={
                hasCardio ? 'unit-switch w-[4.75rem]' : 'unit-switch w-24'
              }
              aria-label="重量の表示単位"
            >
              <SegmentedButton
                active={unit === 'kg'}
                aria-pressed={unit === 'kg'}
                onClick={() => setUnit('kg')}
              >
                kg
              </SegmentedButton>
              <SegmentedButton
                active={unit === 'lbs'}
                aria-pressed={unit === 'lbs'}
                onClick={() => setUnit('lbs')}
              >
                lbs
              </SegmentedButton>
            </Segmented>
          )}
          {hasCardio && (
            <Segmented
              strong
              className="time-unit-switch w-[4.25rem]"
              aria-label="時間の入力単位"
            >
              <SegmentedButton
                active={timeUnit === 'minutes'}
                aria-pressed={timeUnit === 'minutes'}
                onClick={() => setTimeUnit('minutes')}
              >
                分
              </SegmentedButton>
              <SegmentedButton
                active={timeUnit === 'seconds'}
                aria-pressed={timeUnit === 'seconds'}
                onClick={() => setTimeUnit('seconds')}
              >
                秒
              </SegmentedButton>
            </Segmented>
          )}
        </div>
      </div>
      {renderTimer?.({ shown: shown && hasExercises, ...timerContext })}
    </div>
  );
});
