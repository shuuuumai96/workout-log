import { POUNDS_PER_KG } from './domain.js';
import type { SetData } from './schemas.js';
import { SET_FIELDS, SET_TYPES } from './setFields.js';
import { roundToStorage, STORAGE_SCALES } from './storagePrecision.js';

export type WarmupUnit = 'kg' | 'lbs';

export type WarmupStep = {
  weight_kg: number;
  reps: number;
};

type WarmupRatioSpec = {
  ratio: number;
  reps: number;
};

const WARMUP_STEPS: readonly WarmupRatioSpec[] = [
  { ratio: 0.4, reps: 8 },
  { ratio: 0.6, reps: 5 },
  { ratio: 0.8, reps: 3 },
];

const STEP_SIZE_KG = 2.5;
const STEP_SIZE_LBS = 5;

function roundDisplayWeight(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * メイン重量から段階的なウォームアップセット（40%×8 / 60%×5 / 80%×3）を生成する。
 * 表示単位の一般的なプレート刻み（2.5kg / 5lbs）へ丸め、0以下・メイン重量以上・重複段は省く。
 */
export function buildWarmupSets(
  workingWeightKg: number,
  unit: WarmupUnit = 'kg',
): WarmupStep[] {
  if (!Number.isFinite(workingWeightKg) || workingWeightKg <= 0) {
    return [];
  }

  const factor = unit === 'lbs' ? POUNDS_PER_KG : 1;
  const step = unit === 'lbs' ? STEP_SIZE_LBS : STEP_SIZE_KG;
  const workingDisplay = workingWeightKg * factor;
  const result: WarmupStep[] = [];
  let lastWeightKg = 0;

  for (const spec of WARMUP_STEPS) {
    const roundedDisplay = roundDisplayWeight(
      workingDisplay * spec.ratio,
      step,
    );

    if (roundedDisplay <= 0 || roundedDisplay >= workingDisplay) {
      continue;
    }

    const weightKg = Math.min(
      SET_FIELDS.weight_kg.maximum,
      roundToStorage(roundedDisplay / factor, STORAGE_SCALES.weight_kg),
    );

    if (weightKg <= lastWeightKg || weightKg >= workingWeightKg) {
      continue;
    }

    lastWeightKg = weightKg;
    result.push({ weight_kg: weightKg, reps: spec.reps });
  }

  return result;
}

function maxNonWarmupWeight(sets: readonly SetData[]): number | null {
  let max: number | null = null;

  for (const set of sets) {
    if (set.set_type === SET_TYPES.WARMUP) {
      continue;
    }

    if (set.weight_kg !== null && set.weight_kg > 0) {
      if (max === null || set.weight_kg > max) {
        max = set.weight_kg;
      }
    }
  }

  return max;
}

/**
 * ウォームアップ算出の基準重量（kg）を決める。
 * 今日の非ウォームアップ重量 → 前回セットの非ウォームアップ重量 → 過去最高重量の順で参照する。
 */
export function resolveWarmupTargetWeight(
  currentSets: readonly SetData[],
  previousSets: readonly SetData[],
  previousMaximum?: number | null,
): number | null {
  const fromCurrent = maxNonWarmupWeight(currentSets);

  if (fromCurrent !== null) {
    return fromCurrent;
  }

  const fromPrevious = maxNonWarmupWeight(previousSets);

  if (fromPrevious !== null) {
    return fromPrevious;
  }

  return previousMaximum != null && previousMaximum > 0
    ? previousMaximum
    : null;
}
