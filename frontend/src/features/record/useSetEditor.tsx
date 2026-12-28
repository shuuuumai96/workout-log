import { useMemo, useState, type Ref } from 'react';
import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { SET_FIELDS, type SetField } from '../../../../shared/setFields';
import {
  roundToStorage,
  STORAGE_SCALES,
} from '../../../../shared/storagePrecision';
import {
  TIME_UNITS,
  WEIGHT_UNITS,
  type TimeUnit,
  type WeightUnit,
} from './setPresentation';
import {
  clonedSet,
  freshSet,
  type UpdateJournal,
  type UpdateSet,
} from '../../journal';
import { NumberInput } from './NumberInput';

export type { TimeUnit, WeightUnit } from './setPresentation';

type ScaledField = keyof typeof STORAGE_SCALES;

const isScaledField = (field: SetField): field is ScaledField =>
  Object.hasOwn(STORAGE_SCALES, field);

export type NumericOptions = {
  enterKeyHint?: 'next' | 'done';
  onEnter?: () => void;
  inputRef?: Ref<HTMLInputElement>;
};

export function useSetEditor(
  update: UpdateJournal,
  updateSet: UpdateSet,
  unit: WeightUnit,
  timeUnit: TimeUnit,
  onDeleteSet?: (set: SetData, exercise: ExerciseRecord) => void,
) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [swipedSetId, setSwipedSetId] = useState<string | null>(null);
  const [activeSetId, setActiveSetId] = useState<string | null>(null);
  const editor = useMemo(() => {
    const { factor } = WEIGHT_UNITS[unit];

    function numeric(
      set: SetData,
      field: SetField,
      label: string,
      exercise: ExerciseRecord,
      options?: NumericOptions,
    ) {
      const limits = SET_FIELDS[field];
      const duration =
        field === 'duration_seconds' ? TIME_UNITS[timeUnit] : undefined;
      const weight = field === 'weight_kg' || field === 'assistance_kg';
      const toDisplay = weight ? factor : 1 / (duration?.secondsPerUnit ?? 1);
      const stored = set[field];
      const scale = isScaledField(field) ? STORAGE_SCALES[field] : undefined;
      const toStored = (value: number) => {
        const raw = value / toDisplay;

        return scale === undefined ? raw : roundToStorage(raw, scale);
      };

      return (
        <NumberInput
          key={`${set.id}-${field}-${unit}-${duration ? timeUnit : ''}`}
          label={label}
          value={stored === null ? null : stored * toDisplay}
          integer={duration?.integer ?? limits.integer}
          max={limits.maximum * toDisplay}
          displayPrecision={duration?.displayPrecision}
          enterKeyHint={options?.enterKeyHint}
          onEnter={options?.onEnter}
          inputRef={options?.inputRef}
          onChange={(value) =>
            updateSet(
              set,
              { [field]: value === null ? null : toStored(value) },
              exercise,
            )
          }
        />
      );
    }

    function copySet(linkId: string, index: number, source?: SetData) {
      update((draft) => {
        draft.sets.push(
          source ? clonedSet(linkId, index, source) : freshSet(linkId, index),
        );
      });
    }

    function deleteSet(set: SetData, exercise: ExerciseRecord) {
      if (onDeleteSet) {
        onDeleteSet(set, exercise);

        return;
      }

      update((draft) => {
        draft.sets = draft.sets.filter((row) => row.id !== set.id);
      });
    }

    return {
      setExpanded,
      setSwipedSetId,
      setActiveSetId,
      update,
      updateSet,
      numeric,
      copySet,
      deleteSet,
      factor,
      unit,
      timeUnit,
    };
  }, [update, updateSet, unit, timeUnit, onDeleteSet]);

  return { expanded, swipedSetId, activeSetId, editor };
}

export type SetEditing = ReturnType<typeof useSetEditor>;

export type SetEditor = SetEditing['editor'];
