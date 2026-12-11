import type {
  AppState,
  RecordCollection,
  SetData,
} from '../../../shared/schemas';
import { emptyState } from '../../../shared/state';
import { sameRecord, type JournalPatch } from '../../../shared/journalChanges';

type Row = { id: string } & Record<string, string | number | boolean | null>;

const positionsByArray = new WeakMap<readonly Row[], Map<string, number>>();

function rowPositions<T extends Row>(rows: readonly T[]) {
  const indexed = positionsByArray.get(rows);

  if (indexed) {
    return indexed;
  }

  const positions = new Map<string, number>();

  rows.forEach(({ id }, index) => positions.set(id, index));
  positionsByArray.set(rows, positions);

  return positions;
}

export function findRow<K extends RecordCollection>(
  state: AppState,
  collection: K,
  id: string,
): AppState[K][number] | undefined {
  const rows = state[collection] as readonly Row[];
  const index = rowPositions(rows).get(id);

  return index === undefined ? undefined : (rows[index] as AppState[K][number]);
}

/** 同じIDと位置の行を差し替え、他コレクションと位置索引を共有する。 */
export function replaceRow<K extends RecordCollection>(
  state: AppState,
  collection: K,
  row: AppState[K][number],
): AppState | undefined {
  const rows = state[collection] as readonly Row[];
  const positions = rowPositions(rows);
  const index = positions.get(row.id);

  if (index === undefined) {
    return undefined;
  }

  const nextRows = rows.slice();

  nextRows[index] = row as Row;
  positionsByArray.set(nextRows, positions);

  return { ...state, [collection]: nextRows };
}

function changedRows<T extends Row>(rows: readonly T[], id: string, value?: T) {
  const next = rows.filter((row) => row.id !== id);

  if (value) {
    next.push(value);
  }

  return next;
}

/** 保存待ちの差分に1行の変更をO(1)で合成し、比較に使う保存済みの値を保つ。 */
export function withRowEdit<K extends RecordCollection>(
  pending: JournalPatch | undefined,
  collection: K,
  saved: AppState[K][number] | undefined,
  edited: AppState[K][number],
): JournalPatch {
  const before = pending?.before ?? emptyState();
  const after = pending?.after ?? emptyState();
  const changed = !sameRecord(saved as Row | undefined, edited as Row);

  return {
    before: {
      ...before,
      [collection]: changedRows(
        before[collection] as readonly Row[],
        edited.id,
        changed ? (saved as Row | undefined) : undefined,
      ),
    },
    after: {
      ...after,
      [collection]: changedRows(
        after[collection] as readonly Row[],
        edited.id,
        changed ? (edited as Row) : undefined,
      ),
    },
  };
}

export function findSet(state: AppState, id: string) {
  return findRow(state, 'sets', id);
}

export function replaceSet(state: AppState, set: SetData) {
  return replaceRow(state, 'sets', set);
}

export function withSetEdit(
  pending: JournalPatch | undefined,
  saved: SetData | undefined,
  edited: SetData,
): JournalPatch {
  return withRowEdit(pending, 'sets', saved, edited);
}
