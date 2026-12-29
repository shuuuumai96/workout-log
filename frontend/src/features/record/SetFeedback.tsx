import type { ExerciseRecord, SetData } from '../../../../shared/schemas';
import { GRAMS_PER_KG, kgToGrams } from '../../../../shared/domain';
import { exerciseKind } from '../../../../shared/exerciseRules';
import type { PersonalBestKind } from '../../../../shared/personalBest';
import {
  formatPersonalBestLabel,
  WEIGHT_UNITS,
  type WeightUnit,
} from './setPresentation';

const DELTA_PRECISION = {
  kg: GRAMS_PER_KG,
  lbs: 100,
} satisfies Record<WeightUnit, number>;

function formatWeightDelta(weightGrams: number, unit: WeightUnit) {
  const { label, factor } = WEIGHT_UNITS[unit];
  const precision = DELTA_PRECISION[unit];
  const value =
    Math.round((weightGrams / GRAMS_PER_KG) * factor * precision) / precision;

  return `${value}${label}`;
}

function previousImprovement(
  set: SetData,
  previous: SetData | undefined,
  unit: WeightUnit,
) {
  if (!previous?.is_completed) {
    return '';
  }

  const weightGrams = kgToGrams(
    (set.weight_kg ?? 0) - (previous.weight_kg ?? 0),
  );
  const reps = (set.reps ?? 0) - (previous.reps ?? 0);

  if (weightGrams > 0) {
    return `前回より ＋${formatWeightDelta(weightGrams, unit)}`;
  }

  return weightGrams === 0 && reps > 0 ? `前回より ＋${reps}回` : '';
}

export function SetFeedback({
  exercise,
  set,
  previous,
  bestKinds,
  unit = 'kg',
}: {
  exercise: ExerciseRecord;
  set: SetData;
  previous?: SetData;
  bestKinds: readonly PersonalBestKind[];
  unit?: WeightUnit;
}) {
  if (!set.is_completed) {
    return null;
  }

  const kind = exerciseKind(exercise);
  const difference =
    kind === 'weighted' || kind === 'bodyweight'
      ? previousImprovement(set, previous, unit)
      : '';
  const best = bestKinds.length > 0;

  if (!best && !difference) {
    return null;
  }

  return (
    <div
      className={`set-result flex flex-wrap items-baseline gap-2 text-sm text-app-ink/55 ${best ? 'set-best text-green-700 dark:text-green-300' : ''}`}
    >
      <span>
        {best
          ? `★ ${formatPersonalBestLabel(bestKinds, exercise)}`
          : difference || '記録しました'}
      </span>
      {best && difference && <small>{difference}</small>}
    </div>
  );
}
