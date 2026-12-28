import type { Database } from 'bun:sqlite';
import { eq, inArray } from 'drizzle-orm';
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { SetData } from '../../shared/schemas.js';
import { conflictError } from '../errors.js';
import { fromStoredSet } from './codecs.js';
import * as schema from './schema.js';
import { cardioSets, meta, strengthSets, type StoredSetRow } from './schema.js';

export type OrmDatabase = BunSQLiteDatabase<typeof schema> & {
  $client: Database;
};

export type DbExecutor = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

const CHUNK_SIZE = 500;
const STALE_REVISION_MESSAGE =
  '別の端末で更新されています。入力を退避して再読込してください。';

export function chunked<T, R>(
  items: readonly T[],
  queryChunk: (slice: T[]) => R[],
): R[] {
  if (items.length === 0) {
    return [];
  }

  if (items.length <= CHUNK_SIZE) {
    return queryChunk([...items]);
  }

  const results: R[] = [];

  for (let offset = 0; offset < items.length; offset += CHUNK_SIZE) {
    results.push(...queryChunk(items.slice(offset, offset + CHUNK_SIZE)));
  }

  return results;
}

export function readRevision(db: DbExecutor): number {
  const row = db
    .select({ value: meta.value })
    .from(meta)
    .where(eq(meta.key, 'revision'))
    .get();

  return Number(row?.value ?? 0);
}

export function bumpRevision(
  tx: DbExecutor,
  expected?: number,
  conflictMessage = STALE_REVISION_MESSAGE,
): number {
  const current = readRevision(tx);

  if (expected !== undefined && expected !== current) {
    throw conflictError(conflictMessage);
  }

  const next = current + 1;

  tx.insert(meta)
    .values({ key: 'revision', value: String(next) })
    .onConflictDoUpdate({
      target: meta.key,
      set: { value: String(next) },
    })
    .run();

  return next;
}

export function readSetsByLinkIds(
  db: DbExecutor,
  linkIds: readonly string[],
): SetData[] {
  return readStoredSetsByLinkIds(db, linkIds).all;
}

export function readStoredSetsByLinkIds(
  db: DbExecutor,
  linkIds: readonly string[],
): { strength: StoredSetRow[]; cardio: StoredSetRow[]; all: SetData[] } {
  const strength = chunked(linkIds, (ids) =>
    db
      .select()
      .from(strengthSets)
      .where(inArray(strengthSets.workout_exercise_id, ids))
      .all(),
  );
  const cardio = chunked(linkIds, (ids) =>
    db
      .select()
      .from(cardioSets)
      .where(inArray(cardioSets.workout_exercise_id, ids))
      .all(),
  );

  return {
    strength,
    cardio,
    all: [...strength, ...cardio].map(fromStoredSet),
  };
}

export function readSetsByIds(
  db: DbExecutor,
  setIds: readonly string[],
): { strength: StoredSetRow[]; cardio: StoredSetRow[]; all: SetData[] } {
  const strength = chunked(setIds, (ids) =>
    db.select().from(strengthSets).where(inArray(strengthSets.id, ids)).all(),
  );
  const cardio = chunked(setIds, (ids) =>
    db.select().from(cardioSets).where(inArray(cardioSets.id, ids)).all(),
  );

  return {
    strength,
    cardio,
    all: [...strength, ...cardio].map(fromStoredSet),
  };
}
