import { atom } from 'jotai';
import { isStorageConstraintError, logRecoverable } from '../lib/logger';

const KEEP_AWAKE_STORAGE_KEY = 'workout-log.keep-awake';
const TRUE_FLAG = '1';
const FALSE_FLAG = '0';

function readKeepAwake(): boolean {
  if (typeof localStorage === 'undefined') {
    return false;
  }

  try {
    return localStorage.getItem(KEEP_AWAKE_STORAGE_KEY) === TRUE_FLAG;
  } catch (error) {
    if (isStorageConstraintError(error)) {
      logRecoverable(
        '画面消灯防止設定の読み込みがストレージ制限でスキップされました',
        error,
      );

      return false;
    }

    throw error;
  }
}

const storedKeepAwakeAtom = atom(readKeepAwake());

/** 記録画面表示中・休憩タイマー稼働中の画面消灯防止設定（端末別保存・既定OFF）。 */
export const keepAwakeAtom = atom((get) => get(storedKeepAwakeAtom));

export const changeKeepAwakeAtom = atom(null, (_get, set, enabled: boolean) => {
  set(storedKeepAwakeAtom, enabled);
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.setItem(
      KEEP_AWAKE_STORAGE_KEY,
      enabled ? TRUE_FLAG : FALSE_FLAG,
    );
  } catch (error) {
    if (isStorageConstraintError(error)) {
      logRecoverable(
        '画面消灯防止設定の保存がストレージ制限でスキップされました',
        error,
      );

      return;
    }

    throw error;
  }
});

/** 休憩タイマーが現在カウントダウン稼働中か（画面消灯防止の判定に共用する）。 */
export const restTimerRunningAtom = atom(false);
