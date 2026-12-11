import { SET_TYPES } from './setFields.js';
import type { SetData } from './schemas.js';

export function personalBest(set: SetData, previousMaximum?: number) {
  return (
    previousMaximum !== undefined &&
    set.is_completed &&
    set.set_type !== SET_TYPES.WARMUP &&
    (set.weight_kg ?? 0) > previousMaximum
  );
}
