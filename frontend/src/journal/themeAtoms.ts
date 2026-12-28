import { atom } from 'jotai';
import { isStorageConstraintError, logRecoverable } from '../lib/logger';

export const themes = [
  ['system', 'システム'],
  ['light', 'ライト'],
  ['dark', 'ダーク'],
] as const;

export type Theme = (typeof themes)[number][0];

const storageKey = 'workout-log.theme';

function readTheme(): Theme {
  if (typeof localStorage === 'undefined') {
    return 'system';
  }

  let saved: string | null = null;

  try {
    saved = localStorage.getItem(storageKey);
  } catch (error) {
    if (isStorageConstraintError(error)) {
      logRecoverable(
        '表示テーマの読み込みがストレージ制限でスキップされました',
        error,
      );

      return 'system';
    }

    throw error;
  }

  if (saved === 'light' || saved === 'dark') {
    return saved;
  }

  return 'system';
}

const storedThemeAtom = atom(readTheme());

export const themeAtom = atom((get) => get(storedThemeAtom));

export const changeThemeAtom = atom(null, (_get, set, theme: Theme) => {
  set(storedThemeAtom, theme);
  if (typeof localStorage === 'undefined') {
    return;
  }

  try {
    localStorage.setItem(storageKey, theme);
  } catch (error) {
    if (isStorageConstraintError(error)) {
      logRecoverable(
        '表示テーマの保存がストレージ制限でスキップされました',
        error,
      );

      return;
    }

    throw error;
  }
});
