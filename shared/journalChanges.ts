import type { AppState, JournalChanges } from './schemas.js';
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

/** 変更対象が読み込み時から更新されていない場合に差分を適用する。競合時は全体を維持する。 */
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
