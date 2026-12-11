import { GRAMS_PER_KG, METERS_PER_KM, kgToGrams } from '../../shared/domain.js';
import type { SetData } from '../../shared/schemas.js';
import { toStorageUnits } from '../../shared/storagePrecision.js';
import type { StoredSetRow } from './schema.js';

const toWeightGrams = (kg: number | null) =>
  kg === null ? null : kgToGrams(kg);

const toDistanceMeters = (km: number | null) =>
  km === null ? null : toStorageUnits(km, METERS_PER_KM);

const fromStoredUnits = (value: number | null, scale: number) =>
  value == null ? null : Number(value) / scale;

export function toStoredSet(set: SetData): StoredSetRow {
  const { weight_kg, assistance_kg, distance_km, ...rest } = set;

  return {
    ...rest,
    weight_g: toWeightGrams(weight_kg),
    assistance_g: toWeightGrams(assistance_kg),
    distance_m: toDistanceMeters(distance_km),
  };
}

export function fromStoredSet(row: StoredSetRow): SetData {
  const { weight_g, assistance_g, distance_m, ...rest } = row;

  return {
    ...rest,
    weight_kg: fromStoredUnits(weight_g, GRAMS_PER_KG),
    assistance_kg: fromStoredUnits(assistance_g, GRAMS_PER_KG),
    distance_km: fromStoredUnits(distance_m, METERS_PER_KM),
  };
}
