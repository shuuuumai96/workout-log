import { PLATE_PRESETS } from '../../../shared/plateCalculator';

export type StoredWeightUnit = 'kg' | 'lbs';

export type StoredTimeUnit = 'minutes' | 'seconds';

const WEIGHT_UNIT_KEY = 'workout-log.unit.weight';
const TIME_UNIT_KEY = 'workout-log.unit.time';
const BAR_WEIGHT_KEY_PREFIX = 'workout-log.plate.bar.';

function readStorage(key: string): string | null {
  try {
    return typeof localStorage === 'undefined'
      ? null
      : localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // プライベートブラウジング等のストレージ制限時は既定値のまま動作させる。
  }
}

export function readWeightUnit(): StoredWeightUnit {
  return readStorage(WEIGHT_UNIT_KEY) === 'lbs' ? 'lbs' : 'kg';
}

export function writeWeightUnit(unit: StoredWeightUnit): void {
  writeStorage(WEIGHT_UNIT_KEY, unit);
}

export function readTimeUnit(): StoredTimeUnit {
  return readStorage(TIME_UNIT_KEY) === 'seconds' ? 'seconds' : 'minutes';
}

export function writeTimeUnit(unit: StoredTimeUnit): void {
  writeStorage(TIME_UNIT_KEY, unit);
}

export function readBarWeight(unit: StoredWeightUnit): number {
  const preset = PLATE_PRESETS[unit];
  const raw = readStorage(`${BAR_WEIGHT_KEY_PREFIX}${unit}`);
  const parsed = raw === null ? Number.NaN : Number(raw);

  return preset.barOptions.includes(parsed) ? parsed : preset.defaultBar;
}

export function writeBarWeight(unit: StoredWeightUnit, weight: number): void {
  if (PLATE_PRESETS[unit].barOptions.includes(weight)) {
    writeStorage(`${BAR_WEIGHT_KEY_PREFIX}${unit}`, String(weight));
  }
}
