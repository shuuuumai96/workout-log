import { Button } from 'konsta/react';
import { memo, useRef, useState } from 'react';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import {
  INCLINE_UNITS,
  SET_FIELDS,
  type SetField,
} from '../../../../shared/setFields';
import {
  roundToStorage,
  STORAGE_SCALES,
} from '../../../../shared/storagePrecision';
import { formatPace, pace } from '../../../../shared/domain';
import { PlateCalculatorSheet } from './PlateCalculatorSheet';
import { SetFeedback } from './SetFeedback';
import { previousLabel, type InputColumn } from './setPresentation';
import type { SetEditor } from './useSetEditor';
import { copyableSetValues } from '../../journal';
import { SET_TYPE_LABELS } from '../../lib/labels';
import { BottomSheet } from '../../components/BottomSheet';
import { prefersReducedMotion } from '../../lib/useReducedMotion';
import { SET_SWIPE_ACTION_WIDTH, useSetSwipe } from './useSetSwipe';

const SET_TYPE_OPTIONS = Object.entries(SET_TYPE_LABELS);
const DELETE_COLLAPSE_DURATION_MS = 180;
const DELETE_COLLAPSE_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';
const WEIGHT_STEP_KG = 2.5;
const WEIGHT_STEP_LBS = 5;
const REPS_STEP = 1;

export const SetRow = memo(function SetRow({
  exercise,
  columns,
  previous,
  set,
  index,
  count,
  nextSetIndex,
  editor,
  active,
  best,
  expanded,
  swipeOpen,
  onBeforeReorder,
}: {
  exercise: ExerciseRecord;
  columns: InputColumn[];
  previous: SetData | undefined;
  set: SetData;
  index: number;
  count: number;
  nextSetIndex: number;
  editor: SetEditor;
  active: boolean;
  best: boolean;
  expanded: boolean;
  swipeOpen: boolean;
  onBeforeReorder?: () => void;
}) {
  const { setExpanded, copySet, factor, update } = editor;
  const [plateCalcOpen, setPlateCalcOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const secondInputRef = useRef<HTMLInputElement>(null);
  const deletingRef = useRef(false);
  const cardio = exercise.tracking_type === 'cardio';
  const barbell = exercise.equipment === 'barbell';
  const weightField: 'weight_kg' | 'assistance_kg' = exercise.uses_assistance
    ? 'assistance_kg'
    : 'weight_kg';
  const weightStepDisplay =
    editor.unit === 'lbs' ? WEIGHT_STEP_LBS : WEIGHT_STEP_KG;
  const linkId = set.workout_exercise_id;
  const badge = SET_TYPE_LABELS[set.set_type].badge;
  const swipe = useSetSwipe(swipeOpen, (open) =>
    editor.setSwipedSetId(open ? set.id : null),
  );
  const patch = (values: Partial<SetData>) =>
    editor.updateSet(set, values, exercise);
  const numeric = (
    field: SetField,
    label: string,
    options?: Parameters<SetEditor['numeric']>[4],
  ) => editor.numeric(set, field, label, exercise, options);

  function stepWeight(direction: -1 | 1) {
    const currentKg = set[weightField] ?? 0;
    const currentDisplay = currentKg * factor;
    const nextDisplay = Math.max(
      0,
      currentDisplay + direction * weightStepDisplay,
    );
    const nextKg = Math.min(
      SET_FIELDS[weightField].maximum,
      roundToStorage(nextDisplay / factor, STORAGE_SCALES[weightField]),
    );

    patch({ [weightField]: nextKg });
  }

  function stepReps(direction: -1 | 1) {
    const current = set.reps ?? 0;
    const next = Math.max(
      0,
      Math.min(SET_FIELDS.reps.maximum, current + direction * REPS_STEP),
    );

    patch({ reps: next });
  }

  function deleteSet() {
    if (deletingRef.current) {
      return;
    }

    deletingRef.current = true;
    editor.setSwipedSetId(null);
    if (expanded) {
      setExpanded(null);
    }

    const commitDelete = () => {
      editor.deleteSet(set, exercise);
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

  function moveSet(offset: number) {
    onBeforeReorder?.();
    update((draft) => {
      const sets = draft.sets
        .filter((row) => row.workout_exercise_id === linkId)
        .sort((a, b) => a.set_index - b.set_index);
      const neighbor = index + offset;

      [sets[neighbor], sets[index]] = [sets[index], sets[neighbor]];
      sets.forEach((row, setIndex) => {
        row.set_index = setIndex;
      });
    });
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
          className="set-swipe-content relative z-10 touch-pan-y touch-pinch-zoom bg-app-panel motion-safe:data-[dragging=false]:transition-[translate] motion-safe:duration-200 motion-safe:ease-[var(--motion-ease-out)]"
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
              editor.setActiveSetId(set.id);
              if (swipeOpen) {
                editor.setSwipedSetId(null);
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
              onClick={() => previous && patch(copyableSetValues(previous))}
            >
              {previousLabel(previous, exercise, factor, editor.timeUnit)}
            </Button>
            {columns.map(({ field, label }, columnIndex) =>
              numeric(
                field,
                label,
                columnIndex === 0 && columns.length > 1
                  ? {
                      enterKeyHint: 'next',
                      onEnter: () => secondInputRef.current?.focus(),
                    }
                  : {
                      enterKeyHint: 'done',
                      inputRef:
                        columnIndex === columns.length - 1
                          ? secondInputRef
                          : undefined,
                      onEnter: () => secondInputRef.current?.blur(),
                    },
              ),
            )}

            <Button
              rounded
              large
              inline
              clear
              className="row-more icon-button size-11! shrink-0 p-0! text-xl!"
              aria-label={`セット${index + 1}の詳細`}
              aria-expanded={expanded}
              onClick={() => setExpanded(expanded ? null : set.id)}
            >
              ⋯
            </Button>
          </div>
          {active && !cardio && (
            <div
              className="quick-adjust-bar flex flex-wrap items-center justify-between gap-2 border-t border-app-ink/[0.05] px-3 py-2"
              role="group"
              aria-label={`セット${index + 1}のクイック調整`}
            >
              <div className="flex items-center gap-1.5">
                <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/[0.08]">
                  <button
                    type="button"
                    aria-label={`−${weightStepDisplay}${editor.unit}`}
                    className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/[0.08]"
                    onClick={() => stepWeight(-1)}
                  >
                    −{weightStepDisplay}
                  </button>
                  <button
                    type="button"
                    aria-label={`+${weightStepDisplay}${editor.unit}`}
                    className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/[0.08]"
                    onClick={() => stepWeight(1)}
                  >
                    +{weightStepDisplay}
                  </button>
                </div>
                {barbell && (
                  <button
                    type="button"
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-primary/10 px-2.5 text-xs font-semibold text-primary active:bg-primary/18"
                    onClick={() => setPlateCalcOpen(true)}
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
              <div className="inline-flex h-8 items-center divide-x divide-app-ink/10 overflow-hidden rounded-lg bg-app-panel ring-1 ring-app-ink/[0.08]">
                <button
                  type="button"
                  aria-label="−1レップ"
                  className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/[0.08]"
                  onClick={() => stepReps(-1)}
                >
                  −1回
                </button>
                <button
                  type="button"
                  aria-label="+1レップ"
                  className="h-full cursor-pointer px-2.5 text-xs font-semibold text-app-ink tabular-nums active:bg-app-ink/[0.08]"
                  onClick={() => stepReps(1)}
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
              onClick={() => setExpanded(set.id)}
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
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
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
      {plateCalcOpen && (
        <PlateCalculatorSheet
          weightKg={set.weight_kg}
          unit={editor.unit}
          onApplyWeightKg={(weightKg) => patch({ weight_kg: weightKg })}
          onClose={() => setPlateCalcOpen(false)}
        />
      )}
      {expanded && (
        <BottomSheet
          title={`${exercise.name}・セット${index + 1}`}
          onClose={() => setExpanded(null)}
        >
          <div className="set-details space-y-4">
            <SetFeedback
              exercise={exercise}
              set={set}
              previous={previous}
              best={best}
              unit={editor.unit}
            />
            <div className="fields grid grid-cols-2 gap-4">
              <label>
                セット種別
                <select
                  value={set.set_type}
                  onChange={(e) =>
                    patch({
                      set_type: e.target.value as SetData['set_type'],
                    })
                  }
                >
                  {SET_TYPE_OPTIONS.map(([type, { option }]) => (
                    <option key={type} value={type}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
              {!cardio && (
                <label>
                  残り可能回数（任意）
                  {numeric('rir', 'RIR 0〜10')}
                </label>
              )}
              {cardio && (
                <>
                  <label>傾斜{numeric('incline_value', '傾斜')}</label>
                  <label>
                    傾斜の単位
                    <select
                      value={set.incline_unit}
                      onChange={(e) =>
                        patch({
                          incline_unit: e.target
                            .value as SetData['incline_unit'],
                        })
                      }
                    >
                      <option value={INCLINE_UNITS.PERCENT}>勾配 %</option>
                      <option value={INCLINE_UNITS.DEGREES}>角度 °</option>
                    </select>
                  </label>
                </>
              )}
            </div>
            <label>
              メモ
              <textarea
                aria-label="セットメモ"
                value={set.notes}
                onChange={(e) => patch({ notes: e.target.value })}
              />
            </label>
            <div className="actions flex flex-wrap items-center gap-2">
              <Button
                rounded
                large
                inline
                clear
                onClick={() => copySet(linkId, nextSetIndex, set)}
              >
                このセットをコピー
              </Button>
              <Button
                rounded
                large
                inline
                clear
                disabled={!index}
                onClick={() => moveSet(-1)}
              >
                上へ
              </Button>
              <Button
                rounded
                large
                inline
                clear
                disabled={index === count - 1}
                onClick={() => moveSet(1)}
              >
                下へ
              </Button>
              <Button
                rounded
                large
                inline
                clear
                className="danger-text text-red-600! dark:text-red-300!"
                onClick={deleteSet}
              >
                削除
              </Button>
            </div>
          </div>
        </BottomSheet>
      )}
    </div>
  );
});
