import type { AppState, RecordCollection } from '../../shared/schemas.js';
import { emptyState } from '../../shared/state.js';
import type { Store } from '../db/store.js';
import { HTTP_STATUS } from '../../shared/httpStatus.js';
import { DomainError } from '../errors.js';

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

export function findResource(store: Store, key: ResourceKey, id: string) {
  const row = store.readById(key, id);

  if (!row) {
    throw new DomainError(RESOURCE_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
  }

  return row;
}

export function createResource(
  store: Store,
  key: ResourceKey,
  body: Record<string, unknown>,
) {
  if (store.readById(key, String(body.id))) {
    throw new DomainError(DUPLICATE_ID);
  }

  store.applyMutations(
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

  return store.readById(key, String(body.id)) ?? body;
}

export function updateResource(
  store: Store,
  key: ResourceKey,
  id: string,
  body: Record<string, unknown>,
) {
  const current = findResource(store, key, id);
  const updated = {
    ...current,
    ...body,
    ...UPDATE_TIMESTAMP[key](),
  } as AppState[ResourceKey][number];

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: { ...emptyState(), [key]: [current] },
      after: { ...emptyState(), [key]: [updated] },
    },
    CONFLICT_MESSAGE,
  );

  return store.readById(key, id) ?? updated;
}

export function deleteResource(store: Store, key: ResourceKey, id: string) {
  return store.deleteResource(key, id);
}
