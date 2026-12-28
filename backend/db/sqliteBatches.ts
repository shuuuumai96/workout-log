import type { Database } from 'bun:sqlite';
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type * as schema from './schema.js';

export type OrmDatabase = BunSQLiteDatabase<typeof schema> & {
  $client: Database;
};

export type DbExecutor = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

const SQLITE_BIND_CHUNK_SIZE = 500;

/**
 * SQLite のバインド変数上限（`SQLITE_MAX_VARIABLE_NUMBER`）を超えないよう
 * 配列を一定チャンク単位で分割してクエリを実行する。
 */
export function queryInSqliteChunks<T, R>(
  items: readonly T[],
  queryChunk: (slice: T[]) => R[],
): R[] {
  if (items.length === 0) {
    return [];
  }

  if (items.length <= SQLITE_BIND_CHUNK_SIZE) {
    return queryChunk([...items]);
  }

  const results: R[] = [];

  for (
    let offset = 0;
    offset < items.length;
    offset += SQLITE_BIND_CHUNK_SIZE
  ) {
    results.push(
      ...queryChunk(items.slice(offset, offset + SQLITE_BIND_CHUNK_SIZE)),
    );
  }

  return results;
}
