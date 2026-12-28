import { inArray } from 'drizzle-orm';
import type { SetData } from '../../shared/schemas.js';
import { fromStoredSet } from './codecs.js';
import { cardioSets, strengthSets, type StoredSetRow } from './schema.js';
import { queryInSqliteChunks, type DbExecutor } from './sqliteBatches.js';

export type StoredSetQueryResult = {
  readonly strength: readonly StoredSetRow[];
  readonly cardio: readonly StoredSetRow[];
  readonly all: SetData[];
};

/**
 * `strength_sets` と `cardio_sets` の2テーブルを透過的に横断読み取りするゲートウェイ。
 */
export class SetTableGateway {
  constructor(private readonly db: DbExecutor) {}

  findByLinkIds(linkIds: readonly string[]): SetData[] {
    return this.findStoredByLinkIds(linkIds).all;
  }

  findStoredByLinkIds(linkIds: readonly string[]): StoredSetQueryResult {
    const strength = queryInSqliteChunks(linkIds, (ids) =>
      this.db
        .select()
        .from(strengthSets)
        .where(inArray(strengthSets.workout_exercise_id, ids))
        .all(),
    );
    const cardio = queryInSqliteChunks(linkIds, (ids) =>
      this.db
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

  findByIds(setIds: readonly string[]): StoredSetQueryResult {
    const strength = queryInSqliteChunks(setIds, (ids) =>
      this.db
        .select()
        .from(strengthSets)
        .where(inArray(strengthSets.id, ids))
        .all(),
    );
    const cardio = queryInSqliteChunks(setIds, (ids) =>
      this.db
        .select()
        .from(cardioSets)
        .where(inArray(cardioSets.id, ids))
        .all(),
    );

    return {
      strength,
      cardio,
      all: [...strength, ...cardio].map(fromStoredSet),
    };
  }
}
