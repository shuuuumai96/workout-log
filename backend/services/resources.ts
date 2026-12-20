import type {
  AppState,
  MutationPayload,
  RecordCollection,
  SetData,
} from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import { notFoundError, validationError } from '../errors.js';

const RESOURCE_NOT_FOUND = '記録がありません';
const DUPLICATE_ID = 'IDが重複しています';
const CONFLICT_MESSAGE = '記録が更新されています';

export type ResourceKey = RecordCollection;

/** 個別リソースCRUDのための永続化リポジトリ境界。 */
export interface ResourceRepository {
  readCollection<K extends ResourceKey>(key: K): AppState[K];
  readById<K extends ResourceKey>(
    key: K,
    id: string,
  ): AppState[K][number] | undefined;
  readSetsByLink(workoutExerciseId: string): SetData[];
  applyMutations(batch: MutationPayload, conflictMessage: string): number;
  deleteResource(key: ResourceKey, id: string): { ok: boolean };
}

export interface ResourceServicePort {
  list<K extends ResourceKey>(
    key: K,
    workoutExerciseId?: string,
  ): AppState[K] | SetData[];
  find<K extends ResourceKey>(key: K, id: string): AppState[K][number];
  create(
    key: ResourceKey,
    body: Record<string, unknown>,
  ): AppState[ResourceKey][number] | Record<string, unknown>;
  update(
    key: ResourceKey,
    id: string,
    body: Record<string, unknown>,
  ): AppState[ResourceKey][number];
  delete(key: ResourceKey, id: string): { ok: boolean };
}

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
export class ResourceService implements ResourceServicePort {
  constructor(private readonly repository: ResourceRepository) {}

  list<K extends ResourceKey>(key: K, workoutExerciseId?: string) {
    if (key === 'sets' && workoutExerciseId) {
      return this.repository.readSetsByLink(workoutExerciseId);
    }

    return this.repository.readCollection(key);
  }

  find<K extends ResourceKey>(key: K, id: string) {
    const row = this.repository.readById(key, id);

    if (!row) {
      throw notFoundError(RESOURCE_NOT_FOUND);
    }

    return row;
  }

  create(key: ResourceKey, body: Record<string, unknown>) {
    if (this.repository.readById(key, String(body.id))) {
      throw validationError(DUPLICATE_ID);
    }

    this.repository.applyMutations(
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

    return this.repository.readById(key, String(body.id)) ?? body;
  }

  update(key: ResourceKey, id: string, body: Record<string, unknown>) {
    const current = this.find(key, id);
    const updated = {
      ...current,
      ...body,
      ...UPDATE_TIMESTAMP[key](),
    } as AppState[ResourceKey][number];

    this.repository.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), [key]: [current] },
        after: { ...emptyState(), [key]: [updated] },
      },
      CONFLICT_MESSAGE,
    );

    return this.repository.readById(key, id) ?? updated;
  }

  delete(key: ResourceKey, id: string) {
    return this.repository.deleteResource(key, id);
  }
}
