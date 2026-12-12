import type { AppState, RecordCollection } from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import type { Store } from '../db/store.js';
import { notFoundError, validationError } from '../errors.js';

const RESOURCE_NOT_FOUND = '記録がありません';
const DUPLICATE_ID = 'IDが重複しています';
const CONFLICT_MESSAGE = '記録が更新されています';

export type ResourceKey = RecordCollection;

const stamped = () => ({ updated_at: new Date().toISOString() });
const unstamped = () => ({});

/** 更新日時を持つ記録だけに付ける。定義にない項目を保存データへ混ぜない。 */
const UPDATE_TIMESTAMP = {
  exercises: stamped,
  workouts: stamped,
  workout_exercises: stamped,
  workout_templates: stamped,
  template_exercises: unstamped,
  sets: stamped,
} satisfies Record<ResourceKey, () => object>;

/** 種目・記録・テンプレート・セットの個別CRUDを扱うサービス。 */
export class ResourceService {
  constructor(private readonly store: Store) {}

  list<K extends ResourceKey>(key: K, workoutExerciseId?: string) {
    if (key === 'sets' && workoutExerciseId) {
      return this.store.readSetsByLink(workoutExerciseId);
    }

    return this.store.readCollection(key);
  }

  find<K extends ResourceKey>(key: K, id: string) {
    const row = this.store.readById(key, id);

    if (!row) {
      throw notFoundError(RESOURCE_NOT_FOUND);
    }

    return row;
  }

  create(key: ResourceKey, body: Record<string, unknown>) {
    if (this.store.readById(key, String(body.id))) {
      throw validationError(DUPLICATE_ID);
    }

    this.store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: emptyState(),
        after: {
          ...emptyState(),
          [key]: [body as AppState[ResourceKey][number]],
        },
      },
      CONFLICT_MESSAGE,
    );

    return this.store.readById(key, String(body.id)) ?? body;
  }

  update(key: ResourceKey, id: string, body: Record<string, unknown>) {
    const current = this.find(key, id);
    const updated = {
      ...current,
      ...body,
      ...UPDATE_TIMESTAMP[key](),
    } as AppState[ResourceKey][number];

    this.store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), [key]: [current] },
        after: { ...emptyState(), [key]: [updated] },
      },
      CONFLICT_MESSAGE,
    );

    return this.store.readById(key, id) ?? updated;
  }

  delete(key: ResourceKey, id: string) {
    return this.store.deleteResource(key, id);
  }
}
