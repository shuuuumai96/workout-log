import { createContext, use, type Ref } from 'react';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import type { SetField } from '../../../../shared/setFields';
import type { UpdateJournal, UpdateSet } from '../../journal';
import { NumberInput } from './NumberInput';
import { buildSetFieldSpec } from './recordMutations';
import type { TimeUnit, WeightUnit } from './setPresentation';

export type RecordEditorMeta = {
  unit: WeightUnit;
  timeUnit: TimeUnit;
  factor: number;
};

export type ActiveRecordSheet =
  | { kind: 'menuBoard' }
  | { kind: 'moveWorkout' }
  | { kind: 'saveTemplate' }
  | { kind: 'deleteWorkout' }
  | { kind: 'setDetail'; setId: string }
  | { kind: 'plateCalc'; setId: string }
  | { kind: 'swapExercise'; linkId: string }
  | { kind: 'exerciseHistory'; exercise: ExerciseRecord }
  | { kind: 'exerciseNote'; linkId: string }
  | { kind: 'deleteExercise'; linkId: string };

export type RecordEditorActions = {
  update: UpdateJournal;
  updateSet: UpdateSet;
  copySet: (linkId: string, index: number, source?: SetData) => void;
  deleteSet: (set: SetData, exercise: ExerciseRecord) => void;
  setActiveSetId: (setId: string | null) => void;
  setSwipedSetId: (setId: string | null) => void;
  openSheet: (sheet: ActiveRecordSheet) => void;
  closeSheet: () => void;
};

export type RecordEditorContextValue = {
  meta: RecordEditorMeta;
  actions: RecordEditorActions;
};

/**
 * 記録画面の編集アクションと表示単位メタ情報を React 19 Context で配信する。
 * 頻繁に変わる選択 ID（`activeSetId` / `expandedSetId` / `swipedSetId`）はこの Context に含めず、
 * 該当行へだけ狭く渡すことで `ExercisePanel` / `SetRow` の `React.memo` 性能を維持する。
 */
export const RecordEditorContext =
  createContext<RecordEditorContextValue | null>(null);

export function useRecordEditor(): RecordEditorContextValue {
  const context = use(RecordEditorContext);

  if (!context) {
    throw new Error('useRecordEditor must be used within RecordEditorContext');
  }

  return context;
}

export function SetNumberInput({
  set,
  field,
  label,
  exercise,
  enterKeyHint,
  onEnter,
  inputRef,
}: {
  set: SetData;
  field: SetField;
  label: string;
  exercise: ExerciseRecord;
  enterKeyHint?: 'next' | 'done';
  onEnter?: () => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const {
    meta: { unit, timeUnit },
    actions: { updateSet },
  } = useRecordEditor();
  const spec = buildSetFieldSpec(set, field, unit, timeUnit);
  const unitKey = field === 'duration_seconds' ? timeUnit : '';

  return (
    <NumberInput
      key={`${set.id}-${field}-${unit}-${unitKey}`}
      label={label}
      value={spec.displayValue}
      integer={spec.integer}
      max={spec.max}
      displayPrecision={spec.displayPrecision}
      enterKeyHint={enterKeyHint}
      onEnter={onEnter}
      inputRef={inputRef}
      onChange={(value) =>
        updateSet(
          set,
          { [field]: value === null ? null : spec.toStored(value) },
          exercise,
        )
      }
    />
  );
}
