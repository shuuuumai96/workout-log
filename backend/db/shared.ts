import type { Database } from 'bun:sqlite';
import { eq, gt, inArray, or, sql } from 'drizzle-orm';
import type { BunSQLiteDatabase } from 'drizzle-orm/bun-sqlite';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';
import type { SetData } from '../../shared/schemas.js';
import { conflictError } from '../errors.js';
import { fromStoredSet } from './codecs.js';
import * as schema from './schema.js';
import {
  SET_HAS_INPUT_SQL,
  cardioSets,
  linkMetrics,
  meta,
  strengthSets,
  workoutSessions,
  type StoredSetRow,
} from './schema.js';

export type OrmDatabase = BunSQLiteDatabase<typeof schema> & {
  $client: Database;
};

export type DbExecutor = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

const CHUNK_SIZE = 500;
const STALE_REVISION_MESSAGE =
  '別の端末で更新されています。入力を退避して再読込してください。';

export const SET_HAS_INPUT = sql.raw(SET_HAS_INPUT_SQL);

export const SESSION_RECORDED = sql`(
  (TRIM(${workoutSessions.notes}) != '') = 1
  OR EXISTS (
    SELECT 1 FROM link_metrics lm
    WHERE lm.session_id = ${workoutSessions.id}
      AND (lm.has_notes = 1 OR lm.input_sets > 0)
  )
)`;

export function linkMetricsFilter(allSets: boolean, wantCompleted: number) {
  if (allSets) {
    return or(eq(linkMetrics.has_notes, 1), gt(linkMetrics.input_sets, 0))!;
  }

  return wantCompleted === 1
    ? gt(linkMetrics.completed_sets, 0)
    : gt(linkMetrics.incomplete_input_sets, 0);
}

export function linkMetricsSqlFilter(allSets: boolean, wantCompleted: number) {
  if (allSets) {
    return '(has_notes = 1 OR input_sets > 0)';
  }

  return wantCompleted === 1
    ? 'completed_sets > 0'
    : 'incomplete_input_sets > 0';
}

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

export function bumpRevision(tx: DbExecutor, expected?: number): number {
  const current = readRevision(tx);

  if (expected !== undefined && expected !== current) {
    throw conflictError(STALE_REVISION_MESSAGE);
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
