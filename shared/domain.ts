export const GRAMS_PER_KG = 1000;

export const METERS_PER_KM = 1000;

export const POUNDS_PER_KG = 2.2046226218;

export const SECONDS_PER_MINUTE = 60;

export const SECONDS_PER_HOUR = 3600;

export const DEFAULT_REST_SECONDS = 180;

export const BACKUP_SCHEMA_VERSION = 1;

/** 範囲の上限を省略した場合に使う、日付比較用の番兵値。 */
export const OPEN_DATE_END = '9999';

/** O'Conner式（`weight * (1 + reps / 40)`）の分母定数。SQL/TS双方の1RM計算で共有する。 */
export const ONE_RM_DIVISOR = 40;

/** 浮動小数点誤差を避けるため、重量は内部で整数グラムへ丸めて扱う。 */
export const kgToGrams = (kg: number) => Math.round(kg * GRAMS_PER_KG);

/**
 * O'Conner式（`weight * (1 + reps / 40)`）による推定1RM。
 * 補助種目・有酸素種目には適用せず、UI上では必ず推定値であることを明示する。
 */
export const estimated1rm = (kg: number, reps: number) =>
  kg * (1 + reps / ONE_RM_DIVISOR);

/** 時速（km/h）。距離または時間が0以下の場合はゼロ除算を避け未計算（`null`）とする。 */
export const speed = (km: number, seconds: number) =>
  km > 0 && seconds > 0 ? km / (seconds / SECONDS_PER_HOUR) : null;

/** ペース（分/km）。距離または時間が0以下の場合は未計算（`null`）とする。 */
export const pace = (km: number, seconds: number) =>
  km > 0 && seconds > 0 ? seconds / SECONDS_PER_MINUTE / km : null;

/** 分/km の小数値を「M分SS秒/km」へ整形する（例: `7.2` → `7分12秒/km`）。 */
export function formatPace(value: number | null) {
  if (value === null) {
    return '—';
  }

  const seconds = Math.round(value * SECONDS_PER_MINUTE);

  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}分${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}秒/km`;
}

/**
 * ローカルタイムゾーン基準の `YYYY-MM-DD` を返す。
 * `toISOString().slice(0, 10)` を使うと UTC 変換で JST の午前0〜9時が前日へずれるため使わない。
 */
export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * ローカル日付 `YYYY-MM-DD` を日数分ずらす。
 * 正午（`T12:00:00`）基準で計算することで、タイムゾーンや夏時間境界での日付飛びを防ぐ。
 */
export function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00`);

  value.setDate(value.getDate() + days);

  return localDate(value);
}
