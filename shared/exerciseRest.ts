import type { AppState } from './schemas.js';
import { REST_SECONDS } from './setFields.js';

const REST_KEY_PREFIX = 'rest:';

export const exerciseRestSettingKey = (exerciseId: string) =>
  `${REST_KEY_PREFIX}${exerciseId}`;

/** 種目ごとに記憶された休憩秒数を取得する。範囲外や未設定なら undefined。 */
export function readExerciseRestSeconds(
  settings: AppState['settings'],
  exerciseId: string,
): number | undefined {
  const key = exerciseRestSettingKey(exerciseId);
  const raw = Object.hasOwn(settings, key) ? settings[key] : undefined;

  if (!raw) {
    return undefined;
  }

  const parsed = Number(raw);

  return Number.isInteger(parsed) &&
    parsed >= REST_SECONDS.minimum &&
    parsed <= REST_SECONDS.maximum
    ? parsed
    : undefined;
}

/** 種目ごとの休憩秒数を設定マップへ保存する。 */
export function writeExerciseRestSeconds(
  settings: AppState['settings'],
  exerciseId: string,
  seconds: number,
) {
  if (
    !Number.isInteger(seconds) ||
    seconds < REST_SECONDS.minimum ||
    seconds > REST_SECONDS.maximum
  ) {
    return;
  }

  settings[exerciseRestSettingKey(exerciseId)] = String(seconds);
}
