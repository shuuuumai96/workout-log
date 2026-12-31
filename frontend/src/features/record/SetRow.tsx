import { Button } from 'konsta/react';
import { memo, useRef } from 'react';
import { formatPace, pace } from '../../../../shared/domain';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { copyableSetValues } from '../../journal';
import { SET_TYPE_LABELS } from '../../lib/labels';
import { triggerHaptic } from '../../lib/nativeBridge';
import { prefersReducedMotion } from '../../lib/useReducedMotion';
import { SetNumberInput, useRecordEditor } from './RecordEditorContext';
import {
  stepSetReps,
  stepSetWeight,
  weightStepForUnit,
} from './recordMutations';
import { previousLabel, type InputColumn } from './setPresentation';
import { SET_SWIPE_ACTION_WIDTH, useSetSwipe } from './useSetSwipe';

const DELETE_COLLAPSE_DURATION_MS = 180;
const DELETE_COLLAPSE_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';

export const SetRow = memo(function SetRow({
  exercise,
  columns,
  previous,
  set,
  index,
  active,
  expanded,
  swipeOpen,
  isPersonalBest = false,
}: {
  exercise: ExerciseRecord;
  columns: InputColumn[];
  previous: SetData | undefined;
  set: SetData;
  index: number;
  active: boolean;
  expanded: boolean;
  swipeOpen: boolean;
  isPersonalBest?: boolean;
}) {
  const {
    meta: { unit, timeUnit, factor },
    actions: {
      updateSet,
      deleteSet: commitDeleteSet,
      setActiveSetId,
      setSwipedSetId,
      openSheet,
      closeSheet,
    },
  } = useRecordEditor();
  const rowRef = useRef<HTMLDivElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const deletingRef = useRef(false);
  const cardio = exercise.tracking_type === 'cardio';
  const barbell = exercise.equipment === 'barbell';
  const weightField: 'weight_kg' | 'assistance_kg' = exercise.uses_assistance
    ? 'assistance_kg'
    : 'weight_kg';
  const weightStepDisplay = weightStepForUnit(unit);
  const badge = SET_TYPE_LABELS[set.set_type].badge;
  const swipe = useSetSwipe(swipeOpen, (open) =>
    setSwipedSetId(open ? set.id : null),
  );
  const patch = (values: Partial<SetData>) => updateSet(set, values, exercise);

  function deleteSet() {
    if (deletingRef.current) {
      return;
    }

    deletingRef.current = true;
    setSwipedSetId(null);
    if (expanded) {
      closeSheet();
    }

    const commitDelete = () => {
      commitDeleteSet(set, exercise);
    };
    const row = rowRef.current;

    if (!row || expanded || prefersReducedMotion()) {
      commitDelete();

      return;
    }

    const animation = row.animate(
      [
        {
          opacity: 1,
          transform: 'translateX(0) scaleY(1)',
        },
        {
          opacity: 0,
          transform: 'translateX(-16px) scaleY(0.92)',
        },
      ],
      {
        duration: DELETE_COLLAPSE_DURATION_MS,
        easing: DELETE_COLLAPSE_EASING,
        fill: 'forwards',
      },
    );

    void animation.finished.finally(commitDelete);
  }

  return (
    <div
      ref={rowRef}
      data-flip-id={set.id}
      className="set-entry border-t border-app-ink/5"
    >
      <div className="relative overflow-x-clip">
        <div
          ref={swipe.actionRef}
          className="set-swipe-action absolute inset-y-0 right-0 z-0"
          style={{
            width: SET_SWIPE_ACTION_WIDTH,
            visibility: swipeOpen ? 'visible' : 'hidden',
          }}
          aria-hidden={!swipeOpen}
          inert={!swipeOpen}
        >
          <Button
            large
            inline
            className="h-full! w-full! bg-red-700! px-0! text-sm! text-white!"
            aria-label={`セット${index + 1}を削除`}
            onClick={deleteSet}
          >
            削除
          </Button>
        </div>
        <div
          ref={swipe.contentRef}
          className="set-swipe-content relative z-10 touch-pan-y touch-pinch-zoom bg-app-panel"
          data-dragging="false"
          style={{ translate: `${-swipe.offset}px` }}
          {...swipe.handlers}
        >
          <div
            className={`set-grid grid grid-cols-[1.75rem_3rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2 border-l-2 px-3 py-1.5 set-row min-h-16 tabular-nums ${active ? 'border-primary bg-primary/[0.035] dark:bg-primary/[0.09]' : 'border-transparent'} ${set.is_completed ? 'is-complete' : ''}`}
            role="group"
            aria-label={`${index + 1}セット目`}
            data-active={active}
            onFocusCapture={() => {
              setActiveSetId(set.id);
              if (swipeOpen) {
                setSwipedSetId(null);
              }
            }}
          >
            <span className="set-number text-center text-sm text-app-ink/60 [&_small]:block [&_small]:text-[10px]">
              {index + 1}
              {set.is_completed && (
                <>
                  <span
                    className="set-recorded block text-xs text-emerald-700 dark:text-emerald-300"
                    aria-hidden="true"
                  >
                    ✓
                  </span>
                  <span className="sr-only">実施済み</span>
                </>
              )}
              {isPersonalBest && (
                <small className="set-pr font-semibold text-emerald-700 dark:text-emerald-300">
                  ★PR
                </small>
              )}
              {badge && <small>{badge}</small>}
            </span>
            <Button
              rounded
              large
              inline
              clear
              className="previous-value w-full! min-w-0! px-0! text-xs! font-normal! text-app-ink/60! whitespace-normal!"
              disabled={!previous}
              title="前回の値をこのセットにコピー"
              onClick={() => {
                if (previous) {
                  triggerHaptic('selection');
                  patch(copyableSetValues(previous));
                }
              }}
            >
              {previousLabel(previous, exercise, factor, timeUnit)}
            </Button>
            {columns.map(({ field, label }, columnIndex) => {
              const isFirstOfPair = columnIndex === 0 && columns.length > 1;
              const isLast = columnIndex === columns.length - 1;

              return (
                <SetNumberInput
                  key={field}
                  set={set}
                  field={field}
                  label={label}
                  exercise={exercise}
                  enterKeyHint={isFirstOfPair ? 'next' : 'done'}
                  inputRef={isLast ? secondInputRef : undefined}
                  onEnter={
                    isFirstOfPair
                      ? () => secondInputRef.current?.focus()
                      : () => secondInputRef.current?.blur()
                  }
                />
              );
            })}

            <Button
              rounded
              large
              inline
              clear
              className="row-more icon-button size-11! shrink-0 p-0! text-xl!"
              aria-label={`セット${index + 1}の詳細`}
              aria-expanded={expanded}
              onClick={() =>
                expanded
                  ? closeSheet()
                  : openSheet({ kind: 'setDetail', setId: set.id })
              }
            >
              ⋯
            </Button>
          </div>
          {active && !cardio && (
            <div
              className="quick-adjust-bar flex flex-wrap items-center justify-between gap-2 border-t border-app-ink/5 px-3 py-2"
              role="group"
              aria-label={`セット${index + 1}のクイック調整`}
            >
              <div className="flex items-center gap-1.5">
                <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/8">
                  <button
                    type="button"
                    aria-label={`−${weightStepDisplay}${unit}`}
                    className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/8"
                    onClick={() => {
                      triggerHaptic('selection');
                      patch({
                        [weightField]: stepSetWeight(
                          set,
                          weightField,
                          -1,
                          unit,
                        ),
                      });
                    }}
                  >
                    −{weightStepDisplay}
                  </button>
                  <button
                    type="button"
                    aria-label={`+${weightStepDisplay}${unit}`}
                    className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/8"
                    onClick={() => {
                      triggerHaptic('selection');
                      patch({
                        [weightField]: stepSetWeight(set, weightField, 1, unit),
                      });
                    }}
                  >
                    +{weightStepDisplay}
                  </button>
                </div>
                {barbell && (
                  <button
                    type="button"
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-primary/10 px-2.5 text-xs font-semibold text-primary active:bg-primary/18"
                    onClick={() =>
                      openSheet({ kind: 'plateCalc', setId: set.id })
                    }
                  >
                    <svg
                      viewBox="0 0 20 20"
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                    >
                      <path d="M2 10h16M5 6v8M7.5 7.5v5M15 6v8M12.5 7.5v5" />
                    </svg>
                    <span>プレート</span>
                  </button>
                )}
              </div>
              <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/8">
                <button
                  type="button"
                  aria-label="−1レップ"
                  className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/8"
                  onClick={() => {
                    triggerHaptic('selection');
                    patch({ reps: stepSetReps(set, -1) });
                  }}
                >
                  −1回
                </button>
                <button
                  type="button"
                  aria-label="+1レップ"
                  className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/8"
                  onClick={() => {
                    triggerHaptic('selection');
                    patch({ reps: stepSetReps(set, 1) });
                  }}
                >
                  +1回
                </button>
              </div>
            </div>
          )}
          {set.notes.trim() && (
            <Button
              rounded
              large
              clear
              className="set-note h-auto! min-h-11! w-full! justify-start! gap-2! px-4! py-2! text-left! text-sm! leading-relaxed! font-normal! whitespace-pre-wrap! text-app-ink/65!"
              onClick={() => openSheet({ kind: 'setDetail', setId: set.id })}
            >
              <svg
                className="mt-1 size-4 shrink-0 self-start text-app-ink/35"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M14 4H4v16h16V10M10 14l1-4 8-8 3 3-8 8-4 1Z" />
              </svg>
              <span className="min-w-0 wrap-break-word wrap-anywhere">
                {set.notes}
              </span>
              <span className="sr-only">セット{index + 1}のメモを編集</span>
            </Button>
          )}
          {cardio && set.duration_seconds && set.distance_km ? (
            <small className="pace-label block px-4 pb-2">
              ペース {formatPace(pace(set.distance_km, set.duration_seconds))}
            </small>
          ) : null}
        </div>
      </div>
    </div>
  );
});
