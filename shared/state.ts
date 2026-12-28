import type { AppState, RecordCollection } from './schemas.js';

function emptyRecords(): Pick<AppState, RecordCollection> {
  return {
    exercises: [],
    workouts: [],
    workout_exercises: [],
    sets: [],
    workout_templates: [],
    template_exercises: [],
  };
}

export const RECORD_KEYS = Object.keys(emptyRecords()) as RecordCollection[];

const RECORD_KEY_SET = new Set<string>(RECORD_KEYS);
const SETTINGS_KEY = 'settings';

export const emptyState = (): AppState => ({ ...emptyRecords(), settings: {} });

/** 記録行と設定はプリミティブ値だけを持つため、編集用コピーは行単位で分離できる。 */
export function cloneState(state: AppState): AppState {
  const copy = { ...state, settings: { ...state.settings } };

  for (const key of RECORD_KEYS) {
    Object.assign(copy, { [key]: state[key].map((row) => ({ ...row })) });
  }

  return copy;
}

/**
 * コピーオンライトで `AppState` を更新する。
 * 未変更コレクションの配列参照をそのまま保つことで、Jotai の購読通知と
 * `journalChanges` の差分抽出（参照一致スキップ）の双方を高速化する。
 */
export function draftState(
  state: AppState,
  change: (draft: AppState) => void,
): AppState {
  const next: AppState = { ...state };
  const cloned = new Set<string>();
  const proxy = new Proxy(next, {
    get(target, property, receiver) {
      if (typeof property === 'string' && !cloned.has(property)) {
        if (RECORD_KEY_SET.has(property)) {
          const key = property as RecordCollection;

          Object.assign(target, {
            [key]: target[key].map((row) => ({ ...row })),
          });
          cloned.add(property);
        } else if (property === SETTINGS_KEY) {
          target.settings = { ...target.settings };
          cloned.add(property);
        }
      }

      return Reflect.get(target, property, receiver);
    },
    set(target, property, value, receiver) {
      if (typeof property === 'string') {
        cloned.add(property);
      }

      return Reflect.set(target, property, value, receiver);
    },
  });

  change(proxy);

  return next;
}
