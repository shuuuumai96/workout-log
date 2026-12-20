import {
  findSupersetPartner,
  type SupersetPair,
} from '../../../../shared/superset';
import type { RecordExercise } from './recordDay';

export type IndexedRecordExercise = {
  entry: RecordExercise;
  index: number;
};

export type RecordDisplayBlock =
  | { kind: 'single'; item: IndexedRecordExercise }
  | {
      kind: 'superset';
      pair: [IndexedRecordExercise, IndexedRecordExercise];
    };

/** 実施種目一覧をスーパーセット設定に従って単体ブロックとペアブロックへ編成する。 */
export function groupRecordDisplayBlocks(
  entries: readonly RecordExercise[],
  supersetPairs: readonly SupersetPair[],
): RecordDisplayBlock[] {
  const indexedById = new Map<string, IndexedRecordExercise>(
    entries.map((entry, index) => [entry.link.id, { entry, index }]),
  );
  const consumed = new Set<string>();
  const blocks: RecordDisplayBlock[] = [];

  for (const [index, entry] of entries.entries()) {
    const linkId = entry.link.id;

    if (consumed.has(linkId)) {
      continue;
    }

    consumed.add(linkId);
    const partnerId = findSupersetPartner(supersetPairs, linkId);
    const partner = partnerId ? indexedById.get(partnerId) : undefined;

    if (!partner || consumed.has(partner.entry.link.id)) {
      blocks.push({ kind: 'single', item: { entry, index } });
      continue;
    }

    consumed.add(partner.entry.link.id);
    blocks.push({ kind: 'superset', pair: [{ entry, index }, partner] });
  }

  return blocks;
}
