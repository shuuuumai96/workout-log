import {
  collectChangesScope,
  type JournalPatch,
} from '../../../shared/journalChanges.js';
import type {
  AppState,
  MutationInspectPayload,
} from '../../../shared/schemas.js';
import { RECORD_KEYS } from '../../../shared/state.js';
import { normalizePatch } from '../../../shared/storagePrecision.js';
import { validationError } from '../../errors.js';

function assertUniqueRecordIds(state: AppState): void {
  for (const key of RECORD_KEYS) {
    const rows = state[key];
    const seen = new Set<string>();

    for (const row of rows) {
      if (seen.has(row.id)) {
        throw validationError('IDが重複しています');
      }

      seen.add(row.id);
    }
  }
}

/**
 * 保存精度へ正規化済みで、`before` / `after` 双方のレコード ID 一意性が保証された不変な差分パッチ。
 * 対象スコープの抽出責務も自身にカプセル化する。
 */
export class NormalizedJournalPatch {
  readonly before: AppState;

  readonly after: AppState;

  private constructor(patch: JournalPatch) {
    assertUniqueRecordIds(patch.before);
    assertUniqueRecordIds(patch.after);
    this.before = patch.before;
    this.after = patch.after;
  }

  static fromRaw(raw: JournalPatch): NormalizedJournalPatch {
    return new NormalizedJournalPatch(normalizePatch(raw));
  }

  toJournalPatch(): JournalPatch {
    return {
      before: this.before,
      after: this.after,
    };
  }

  scope(): MutationInspectPayload {
    return collectChangesScope(this.toJournalPatch());
  }
}
