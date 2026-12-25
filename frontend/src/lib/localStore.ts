import { emptyState } from '../../../shared/state';
import type { LocalSnapshot } from './inMemoryApiEngine';

const DB_NAME = 'workout-log-local-v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'current';
const INITIAL_REVISION = 1;

let cachedSnapshot: LocalSnapshot | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function isValidLocalSnapshot(value: unknown): value is LocalSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<LocalSnapshot>;

  if (
    typeof candidate.revision !== 'number' ||
    typeof candidate.state !== 'object' ||
    candidate.state === null ||
    !Array.isArray(candidate.state.exercises) ||
    !Array.isArray(candidate.state.workouts) ||
    !Array.isArray(candidate.state.workout_exercises) ||
    !Array.isArray(candidate.state.sets)
  ) {
    return false;
  }

  const exerciseIds = new Set(candidate.state.exercises.map((item) => item.id));
  const workoutIds = new Set(candidate.state.workouts.map((item) => item.id));
  const linkIds = new Set(
    candidate.state.workout_exercises.map((item) => item.id),
  );

  return (
    candidate.state.workout_exercises.every(
      (link) =>
        exerciseIds.has(link.exercise_id) && workoutIds.has(link.session_id),
    ) &&
    candidate.state.sets.every((set) => linkIds.has(set.workout_exercise_id))
  );
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  dbPromise ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

async function readFromIndexedDb(): Promise<LocalSnapshot | null> {
  const db = await openDatabase();

  if (!db) {
    return null;
  }

  return new Promise<LocalSnapshot | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(SNAPSHOT_KEY);

      request.onsuccess = () => {
        const value: unknown = request.result;

        resolve(isValidLocalSnapshot(value) ? value : null);
      };

      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIndexedDb(snapshot: LocalSnapshot): Promise<void> {
  const db = await openDatabase();

  if (!db) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      store.put(snapshot, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('IndexedDBへの保存に失敗しました'));
    } catch (error) {
      reject(error);
    }
  });
}

function createInitialSnapshot(): LocalSnapshot {
  return {
    revision: INITIAL_REVISION,
    state: emptyState(),
  };
}

export async function loadLocalSnapshot(): Promise<LocalSnapshot> {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }

  const stored = await readFromIndexedDb();

  if (stored) {
    cachedSnapshot = stored;

    return stored;
  }

  const initial = createInitialSnapshot();

  cachedSnapshot = initial;
  await saveLocalSnapshot(initial);

  return initial;
}

export async function saveLocalSnapshot(
  snapshot: LocalSnapshot,
): Promise<void> {
  cachedSnapshot = snapshot;
  const serialized = structuredClone(snapshot);
  const nextWrite = writeQueue
    .catch(() => undefined)
    .then(() => writeToIndexedDb(serialized));

  writeQueue = nextWrite;
  await nextWrite;
}

export function resetLocalSnapshotMemoryCache() {
  cachedSnapshot = null;
}
