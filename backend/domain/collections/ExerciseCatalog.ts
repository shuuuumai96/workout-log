import type { TrackingType } from '../../../shared/exerciseRules.js';
import type { ExerciseRecord } from '../../../shared/schemas.js';
import { validationError } from '../../errors.js';

/**
 * 種目マスター群の ID 一意性と属性参照をカプセル化する不変なファーストクラスコレクション。
 */
export class ExerciseCatalog {
  readonly items: readonly ExerciseRecord[];

  private readonly byId: ReadonlyMap<string, ExerciseRecord>;

  constructor(items: readonly ExerciseRecord[]) {
    const map = new Map<string, ExerciseRecord>();

    for (const item of items) {
      if (map.has(item.id)) {
        throw validationError('IDが重複しています');
      }

      map.set(item.id, item);
    }

    this.items = [...items];
    this.byId = map;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  find(id: string): ExerciseRecord | undefined {
    return this.byId.get(id);
  }

  trackingTypeOf(id: string): TrackingType {
    return this.byId.get(id)?.tracking_type ?? 'strength';
  }

  /** 器具・記録方式・補助有無のいずれかが変化した種目 ID を抽出する。 */
  detectTraitChangedIds(previous: ExerciseCatalog): string[] {
    const changed: string[] = [];

    for (const nextEx of this.items) {
      const prevEx = previous.find(nextEx.id);

      if (
        prevEx !== undefined &&
        (prevEx.equipment !== nextEx.equipment ||
          prevEx.tracking_type !== nextEx.tracking_type ||
          prevEx.uses_assistance !== nextEx.uses_assistance)
      ) {
        changed.push(nextEx.id);
      }
    }

    return changed;
  }

  toPlain(): ExerciseRecord[] {
    return [...this.items];
  }
}
