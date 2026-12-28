import type {
  AppState,
  JournalChanges,
  MutationInspectPayload,
} from './schemas.js';
import { emptyState, RECORD_KEYS } from './state.js';

export type JournalPatch = typeof JournalChanges.static;

type Row = { id: string } & Record<string, string | number | boolean | null>;

function settingValue(settings: AppState['settings'], key: string) {
  return Object.hasOwn(settings, key) ? settings[key] : undefined;
}

/** 平坦な記録行の値を、プロパティの順序に依存せず比較する（配列アロケーションなし）。 */
export function sameRecord(left: Row | undefined, right: Row | undefined) {
  if (left === right) {
    return true;
  }

  if (!left || !right) {
    return false;
  }

  let leftCount = 0;

  for (const key in left) {
    if (!Object.hasOwn(left, key)) {
      continue;
    }

    leftCount += 1;
    if (!Object.hasOwn(right, key) || left[key] !== right[key]) {
      return false;
    }
  }

  let rightCount = 0;

  for (const key in right) {
    if (Object.hasOwn(right, key)) {
      rightCount += 1;
    }
  }

  return leftCount === rightCount;
}

function differentRows<T extends Row>(before: T[], after: T[]) {
  if (before === after) {
    return { before: [], after: [] };
  }

  const previous = new Map<string, T>();
  const changed: T[] = [];

  for (const row of before) {
    previous.set(row.id, row);
  }

  for (const row of after) {
    if (sameRecord(previous.get(row.id), row)) {
      previous.delete(row.id);
    } else {
      changed.push(row);
    }
  }

  return { before: [...previous.values()], after: changed };
}

/**
 * 2つの `AppState` から変更・追加・削除された行と設定だけを抽出する。
 * 参照が同一のコレクションは比較を省略し、編集直後の自動保存コストを抑える。
 */
export function journalChanges(
  before: AppState,
  after: AppState,
): JournalPatch {
  const settings = (a: AppState, b: AppState) =>
    Object.fromEntries(
      Object.entries(a.settings).filter(
        ([key, value]) => settingValue(b.settings, key) !== value,
      ),
    );
  const changes = { before: emptyState(), after: emptyState() };

  for (const key of RECORD_KEYS) {
    const rows = differentRows<Row>(before[key], after[key]);

    Object.assign(changes.before, { [key]: rows.before });
    Object.assign(changes.after, { [key]: rows.after });
  }

  changes.before.settings = settings(before, after);
  changes.after.settings = settings(after, before);

  return changes;
}

export function hasJournalChanges({ before, after }: JournalPatch) {
  return [before, after].some(
    (state) =>
      RECORD_KEYS.some((key) => state[key].length > 0) ||
      Object.keys(state.settings).length > 0,
  );
}

function applyRows<T extends Row>(
  rows: T[],
  before: T[],
  after: T[],
  overwrite: boolean,
) {
  if (before.length === 0 && after.length === 0) {
    return rows;
  }

  const current = new Map(rows.map((row) => [row.id, row]));
  const expected = new Map(before.map((row) => [row.id, row]));
  const ids = new Set([...before, ...after].map((row) => row.id));

  for (const id of ids) {
    if (!overwrite && !sameRecord(current.get(id), expected.get(id))) {
      return undefined;
    }

    current.delete(id);
  }

  for (const row of after) {
    current.set(row.id, row);
  }

  return [...current.values()];
}

/**
 * 差分パッチを `state` へ適用する。
 * `overwrite = false` のときは現在行が `before` と一致する場合のみ反映し、
 * 他端末・別タブの変更を検出したら一切書き換えずに `false` を返して競合扱いとする。
 */
export function applyJournalChanges(
  state: AppState,
  { before, after }: JournalPatch,
  overwrite = false,
) {
  const next = { ...state };

  for (const key of RECORD_KEYS) {
    const rows = applyRows<Row>(state[key], before[key], after[key], overwrite);

    if (!rows) {
      return false;
    }

    Object.assign(next, { [key]: rows });
  }

  const keys = new Set([
    ...Object.keys(before.settings),
    ...Object.keys(after.settings),
  ]);

  if (
    !overwrite &&
    [...keys].some(
      (key) =>
        settingValue(state.settings, key) !==
        settingValue(before.settings, key),
    )
  ) {
    return false;
  }

  next.settings = {
    ...Object.fromEntries(
      Object.entries(state.settings).filter(([key]) => !keys.has(key)),
    ),
    ...after.settings,
  };
  Object.assign(state, next);

  return true;
}

/** 複数の変更パッチから競合照会・差分統合の対象IDと日付スコープを重複なしで抽出する。 */
export function collectChangesScope(
  ...patches: ReadonlyArray<JournalPatch | undefined>
): MutationInspectPayload {
  const exercises = new Set<string>();
  const workouts = new Set<string>();
  const workoutExercises = new Set<string>();
  const sets = new Set<string>();
  const workoutTemplates = new Set<string>();
  const templateExercises = new Set<string>();
  const settings = new Set<string>();
  const dates = new Set<string>();

  for (const patch of patches) {
    if (!patch) {
      continue;
    }

    for (const side of [patch.before, patch.after]) {
      for (const row of side.exercises) {
        exercises.add(row.id);
      }

      for (const row of side.workouts) {
        workouts.add(row.id);
        dates.add(row.local_date);
      }

      for (const row of side.workout_exercises) {
        workoutExercises.add(row.id);
      }

      for (const row of side.sets) {
        sets.add(row.id);
      }

      for (const row of side.workout_templates) {
        workoutTemplates.add(row.id);
      }

      for (const row of side.template_exercises) {
        templateExercises.add(row.id);
      }

      for (const key of Object.keys(side.settings)) {
        settings.add(key);
      }
    }
  }

  return {
    exercises: [...exercises],
    workouts: [...workouts],
    workout_exercises: [...workoutExercises],
    sets: [...sets],
    workout_templates: [...workoutTemplates],
    template_exercises: [...templateExercises],
    settings: [...settings],
    dates: [...dates],
  };
}
