export function groupBy<Row, Key>(
  rows: readonly Row[],
  keyOf: (row: Row) => Key,
) {
  const groups = new Map<Key, Row[]>();

  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key) ?? [];

    group.push(row);
    groups.set(key, group);
  }

  return groups;
}
