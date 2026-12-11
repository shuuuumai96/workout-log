import { GRAMS_PER_KG, METERS_PER_KM } from './domain.js';
import type { JournalPatch } from './journalChanges.js';
import type { AppState, SetData } from './schemas.js';
import type { SetField } from './setFields.js';

const WHOLE_SECONDS = 1;

/** API単位1あたりの保存単位の数。重量は整数グラム、距離は整数メートル、時間は整数秒で保存する。 */
export const STORAGE_SCALES = {
  weight_kg: GRAMS_PER_KG,
  assistance_kg: GRAMS_PER_KG,
  distance_km: METERS_PER_KM,
  duration_seconds: WHOLE_SECONDS,
} satisfies Partial<Record<SetField, number>>;

const SCALED_FIELDS = Object.entries(STORAGE_SCALES) as [
  keyof typeof STORAGE_SCALES,
  number,
][];

export const toStorageUnits = (value: number, scale: number) =>
  Math.round(value * scale);

/** 保存と読み直しを経た値と一致するよう、API単位のまま保存精度へ丸める。 */
export const roundToStorage = (value: number, scale: number) =>
  toStorageUnits(value, scale) / scale;

/**
 * セットの数値を保存精度に揃える。未入力の `null` と省略された項目はそのまま残す。
 * lbs入力などで生じる端数を保存前に落とし、保存済みの値との照合を一致させる。
 */
export function normalizeSetValues<T extends Partial<SetData>>(values: T): T {
  let copy: T | undefined;

  for (const [field, scale] of SCALED_FIELDS) {
    const value = values[field];

    if (typeof value === 'number') {
      const rounded = roundToStorage(value, scale);

      if (rounded !== value) {
        copy ??= { ...values };
        (copy as Partial<SetData>)[field] = rounded;
      }
    }
  }

  return copy ?? values;
}

const normalizeState = (state: AppState): AppState => {
  let changed = false;
  const sets = state.sets.map((set) => {
    const normalized = normalizeSetValues(set);

    if (normalized !== set) {
      changed = true;
    }

    return normalized;
  });

  return changed ? { ...state, sets } : state;
};

/** 差分の旧値と新値を保存精度に揃え、保存済みの行と照合できるようにする。 */
export const normalizePatch = ({
  before,
  after,
}: JournalPatch): JournalPatch => ({
  before: normalizeState(before),
  after: normalizeState(after),
});
