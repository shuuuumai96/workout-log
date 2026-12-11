export const GRAMS_PER_KG = 1000;

export const METERS_PER_KM = 1000;

export const POUNDS_PER_KG = 2.2046226218;

export const SECONDS_PER_MINUTE = 60;

export const SECONDS_PER_HOUR = 3600;

export const DEFAULT_REST_SECONDS = 180;

/** 範囲の上限を省略した場合に使う、日付比較用の番兵値。 */
export const OPEN_DATE_END = '9999';

const ONE_RM_DIVISOR = 40;

export const kgToGrams = (kg: number) => Math.round(kg * GRAMS_PER_KG);

/** O'Conner式（weight * (1 + reps / 40)）による推定1RM。 */
export const estimated1rm = (kg: number, reps: number) =>
  kg * (1 + reps / ONE_RM_DIVISOR);

export const speed = (km: number, seconds: number) =>
  km > 0 && seconds > 0 ? km / (seconds / SECONDS_PER_HOUR) : null;

export const pace = (km: number, seconds: number) =>
  km > 0 && seconds > 0 ? seconds / SECONDS_PER_MINUTE / km : null;

export function formatPace(value: number | null) {
  if (value === null) {
    return '—';
  }

  const seconds = Math.round(value * SECONDS_PER_MINUTE);

  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}分${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}秒/km`;
}

export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00`);

  value.setDate(value.getDate() + days);

  return localDate(value);
}
