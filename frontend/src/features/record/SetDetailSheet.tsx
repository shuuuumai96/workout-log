import { Button } from 'konsta/react';
import type { PersonalBestKind } from '../../../../shared/personalBest';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { INCLINE_UNITS } from '../../../../shared/setFields';
import { BottomSheet } from '../../components/BottomSheet';
import { SET_TYPE_LABELS } from '../../lib/labels';
import { SetNumberInput, useRecordEditor } from './RecordEditorContext';
import { SetFeedback } from './SetFeedback';
import { reorderExerciseSets } from './recordMutations';

const SET_TYPE_OPTIONS = Object.entries(SET_TYPE_LABELS);

/**
 * セット詳細編集シート。各 `SetRow` に個別マウントせず、記録画面の兄弟として単一マウントする。
 */
export function SetDetailSheet({
  exercise,
  set,
  previous,
  index,
  count,
  nextSetIndex,
  bestKinds,
  onClose,
}: {
  exercise: ExerciseRecord;
  set: SetData;
  previous: SetData | undefined;
  index: number;
  count: number;
  nextSetIndex: number;
  bestKinds: readonly PersonalBestKind[];
  onClose: () => void;
}) {
  const {
    meta: { unit },
    actions: { update, updateSet, copySet, deleteSet },
  } = useRecordEditor();
  const cardio = exercise.tracking_type === 'cardio';
  const linkId = set.workout_exercise_id;
  const patch = (values: Partial<SetData>) => updateSet(set, values, exercise);

  function moveSet(offset: -1 | 1) {
    update((draft) => {
      reorderExerciseSets(draft, linkId, index, offset);
    });
  }

  return (
    <BottomSheet
      title={`${exercise.name}・セット${index + 1}`}
      onClose={onClose}
    >
      <div className="set-details space-y-4">
        <SetFeedback
          exercise={exercise}
          set={set}
          previous={previous}
          bestKinds={bestKinds}
          unit={unit}
        />
        <div className="fields grid grid-cols-2 gap-4">
          <label>
            セット種別
            <select
              value={set.set_type}
              onChange={(event) =>
                patch({
                  set_type: event.target.value as SetData['set_type'],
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
              <SetNumberInput
                set={set}
                field="rir"
                label="RIR 0〜10"
                exercise={exercise}
              />
            </label>
          )}
          {cardio && (
            <>
              <label>
                傾斜
                <SetNumberInput
                  set={set}
                  field="incline_value"
                  label="傾斜"
                  exercise={exercise}
                />
              </label>
              <label>
                傾斜の単位
                <select
                  value={set.incline_unit}
                  onChange={(event) =>
                    patch({
                      incline_unit: event.target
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
            onChange={(event) => patch({ notes: event.target.value })}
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
            disabled={index === 0}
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
            onClick={() => {
              onClose();
              deleteSet(set, exercise);
            }}
          >
            削除
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}
