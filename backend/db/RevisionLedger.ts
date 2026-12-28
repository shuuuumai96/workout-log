import { eq } from 'drizzle-orm';
import { Revision } from '../domain/values/Revision.js';
import { meta } from './schema.js';
import type { DbExecutor } from './sqliteBatches.js';

const STALE_REVISION_MESSAGE =
  '別の端末で更新されています。入力を退避して再読込してください。';

/**
 * `meta.revision` の読み取りと楽観ロック付きの採番を担うゲートウェイ。
 */
export class RevisionLedger {
  constructor(private readonly db: DbExecutor) {}

  read(): Revision {
    const row = this.db
      .select({ value: meta.value })
      .from(meta)
      .where(eq(meta.key, 'revision'))
      .get();

    return Revision.fromStored(row?.value);
  }

  advance(
    expected?: Revision,
    conflictMessage = STALE_REVISION_MESSAGE,
  ): Revision {
    const current = this.read();

    if (expected !== undefined) {
      current.assertMatches(expected, conflictMessage);
    }

    const next = current.next();

    this.db
      .insert(meta)
      .values({ key: 'revision', value: String(next.value) })
      .onConflictDoUpdate({
        target: meta.key,
        set: { value: String(next.value) },
      })
      .run();

    return next;
  }
}
