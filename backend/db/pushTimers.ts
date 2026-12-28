import { asc, eq, inArray } from 'drizzle-orm';
import type { OrmDatabase } from './sqliteBatches.js';
import { meta, pushTimers } from './schema.js';

export type StoredPushTimer = {
  endpoint: string;
  fire_at_ms: number;
};

export function readMetaValue(orm: OrmDatabase, key: string) {
  const row = orm
    .select({ value: meta.value })
    .from(meta)
    .where(eq(meta.key, key))
    .get();

  return typeof row?.value === 'string' ? row.value : undefined;
}

export function upsertMetaValue(orm: OrmDatabase, key: string, value: string) {
  orm
    .insert(meta)
    .values({ key, value })
    .onConflictDoUpdate({ target: meta.key, set: { value } })
    .run();
}

export function listPushTimers(orm: OrmDatabase): StoredPushTimer[] {
  return orm
    .select()
    .from(pushTimers)
    .orderBy(asc(pushTimers.fire_at_ms))
    .all();
}

export function upsertPushTimer(
  orm: OrmDatabase,
  endpoint: string,
  fireAtMs: number,
) {
  orm
    .insert(pushTimers)
    .values({ endpoint, fire_at_ms: fireAtMs })
    .onConflictDoUpdate({
      target: pushTimers.endpoint,
      set: { fire_at_ms: fireAtMs },
    })
    .run();
}

export function deletePushTimer(orm: OrmDatabase, endpoint: string) {
  orm.delete(pushTimers).where(eq(pushTimers.endpoint, endpoint)).run();
}

export function deletePushTimers(orm: OrmDatabase, endpoints: string[]) {
  if (endpoints.length === 0) {
    return;
  }

  orm.delete(pushTimers).where(inArray(pushTimers.endpoint, endpoints)).run();
}
