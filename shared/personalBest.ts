import { GRAMS_PER_KG, kgToGrams, ONE_RM_DIVISOR } from './domain.js';
import { exerciseKind } from './exerciseRules.js';
import type { ExerciseRecord, SetData } from './schemas.js';
import { SET_TYPES } from './setFields.js';

export type PersonalBestKind = 'weight' | 'estimated_1rm' | 'reps';

/** 重量未入力セット（自重など）の同重量別レップ集計に使うキー。 */
export const NO_WEIGHT_REPS_KEY = 'none';

/** 重量（kg）を整数グラム文字列へ正規化し、同重量での過去最多回数キーを作る。 */
export function repsBucketKey(weightKg: number | null): string {
  return weightKg === null ? NO_WEIGHT_REPS_KEY : String(kgToGrams(weightKg));
}

export type PersonalBestBaseline = {
  previousMaximum?: number | null;
  previousMaxEstimated1rm?: number | null;
  previousMaxRepsByWeight?: Readonly<Record<string, number>>;
};

const PERSONAL_BEST_ORDER: readonly PersonalBestKind[] = [
  'weight',
  'estimated_1rm',
  'reps',
];

/**
 * 1セットが過去の自己ベストを更新した項目を判定する。
 * 初回挑戦で毎回 PR 表示にならないよう、比較対象の過去実績が存在する項目のみ対象とする。
 */
export function personalBestKinds(
  set: SetData,
  exercise: Pick<
    ExerciseRecord,
    'tracking_type' | 'equipment' | 'uses_assistance'
  >,
  baseline?: PersonalBestBaseline,
): PersonalBestKind[] {
  if (!baseline || !set.is_completed || set.set_type === SET_TYPES.WARMUP) {
    return [];
  }

  const kind = exerciseKind(exercise);

  if (kind === 'cardio' || kind === 'assisted') {
    return [];
  }

  const kinds: PersonalBestKind[] = [];

  if (kind === 'weighted') {
    if (
      baseline.previousMaximum != null &&
      set.weight_kg !== null &&
      set.weight_kg > baseline.previousMaximum
    ) {
      kinds.push('weight');
    }

    if (
      baseline.previousMaxEstimated1rm != null &&
      set.weight_kg !== null &&
      set.weight_kg > 0 &&
      set.reps !== null &&
      set.reps > 0
    ) {
      const current1rmX40g =
        kgToGrams(set.weight_kg) * (ONE_RM_DIVISOR + set.reps);
      const previous1rmX40g = Math.round(
        baseline.previousMaxEstimated1rm * GRAMS_PER_KG * ONE_RM_DIVISOR,
      );

      if (current1rmX40g > previous1rmX40g) {
        kinds.push('estimated_1rm');
      }
    }
  }

  if (set.reps !== null && set.reps > 0 && baseline.previousMaxRepsByWeight) {
    const previousReps =
      baseline.previousMaxRepsByWeight[repsBucketKey(set.weight_kg)];

    if (previousReps !== undefined && set.reps > previousReps) {
      kinds.push('reps');
    }
  }

  return kinds;
}

/** 複数セットの PR 種別を重複なく表示順（重量 → 推定1RM → 回数）でまとめる。 */
export function mergePersonalBestKinds(
  setsKinds: Iterable<readonly PersonalBestKind[]>,
): PersonalBestKind[] {
  const found = new Set<PersonalBestKind>();

  for (const kinds of setsKinds) {
    for (const kind of kinds) {
      found.add(kind);
    }
  }

  return PERSONAL_BEST_ORDER.filter((kind) => found.has(kind));
}
