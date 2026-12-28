import type { AppState } from '../../shared/schemas.js';
import type {
  ResourceKey,
  ResourceRepository,
} from '../domain/repositories.js';
import { notFoundError } from '../errors.js';

const RESOURCE_NOT_FOUND = '記録がありません';
const DUPLICATE_ID = 'IDが重複しています';
const CONFLICT_MESSAGE = '記録が更新されています';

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
  constructor(private readonly repository: ResourceRepository) {}

  list<K extends ResourceKey>(key: K, workoutExerciseId?: string): AppState[K] {
    if (key === 'sets' && workoutExerciseId) {
      return this.repository.readSetsByLink(workoutExerciseId) as AppState[K];
    }

    return this.repository.readCollection(key);
  }

  find<K extends ResourceKey>(key: K, id: string): AppState[K][number] {
    const row = this.repository.readById(key, id);

    if (!row) {
      throw notFoundError(RESOURCE_NOT_FOUND);
    }

    return row;
  }

  create<K extends ResourceKey>(
    key: K,
    body: AppState[K][number],
  ): AppState[K][number] {
    return this.repository.createResource(key, body, {
      duplicateId: DUPLICATE_ID,
      conflict: CONFLICT_MESSAGE,
    });
  }

  update<K extends ResourceKey>(
    key: K,
    id: string,
    body: Partial<AppState[K][number]>,
  ): AppState[K][number] {
    return this.repository.updateResource(
      key,
      id,
      (current) => ({
        ...current,
        ...body,
        ...UPDATE_TIMESTAMP[key](),
      }),
      {
        notFound: RESOURCE_NOT_FOUND,
        conflict: CONFLICT_MESSAGE,
      },
    );
  }

  delete(key: ResourceKey, id: string): { ok: boolean } {
    return this.repository.deleteResource(key, id);
  }
}
