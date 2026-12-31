import { emptyState } from '../../../shared/state';
import {
  isStorageConstraintError,
  logClassifiedError,
  logUnexpectedError,
} from './logger';
import { isValidLocalSnapshot, type LocalSnapshot } from './snapshotIntegrity';

const DB_NAME = 'workout-log-local-v1';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const SNAPSHOT_KEY = 'current';
const INITIAL_REVISION = 1;

let cachedSnapshot: LocalSnapshot | null = null;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  dbPromise ??= new Promise<IDBDatabase | null>((resolve, reject) => {
    const fail = (cause: unknown) => {
      dbPromise = null;
      logUnexpectedError('端末内データベースを開けませんでした', cause);
      reject(new Error('端末内のデータベースを開けませんでした。', { cause }));
    };

    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;

        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };

      request.onsuccess = () => {
        const db = request.result;

        db.onclose = () => {
          dbPromise = null;
        };

        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };

        resolve(db);
      };

      request.onerror = () =>
        fail(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () => fail(new Error('IndexedDB open blocked'));
    } catch (error) {
      fail(error);
    }
  });

  return dbPromise;
}

async function readFromIndexedDb(): Promise<LocalSnapshot | null> {
  const db = await openDatabase();

  if (!db) {
    return null;
  }

  return new Promise<LocalSnapshot | null>((resolve, reject) => {
    const fail = (cause: unknown) => {
      logUnexpectedError('端末内データベースの読み取りに失敗しました', cause);
      reject(new Error('端末内の記録を読み込めませんでした。', { cause }));
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(SNAPSHOT_KEY);

      request.onsuccess = () => {
        const value: unknown = request.result;

        if (value === undefined) {
          resolve(null);

          return;
        }

        if (isValidLocalSnapshot(value)) {
          resolve(value);

          return;
        }

        logUnexpectedError(
          '端末内の記録データが破損しています',
          new Error('Invalid snapshot'),
        );
        reject(
          new Error(
            '端末内の記録データが破損しているため読み込めませんでした。',
          ),
        );
      };

      request.onerror = () =>
        fail(request.error ?? new Error('IndexedDB read failed'));
      tx.onerror = () =>
        fail(tx.error ?? new Error('IndexedDB read transaction failed'));
      tx.onabort = () =>
        fail(tx.error ?? new Error('IndexedDB read transaction aborted'));
    } catch (error) {
      fail(error);
    }
  });
}

async function writeToIndexedDb(snapshot: LocalSnapshot): Promise<void> {
  const db = await openDatabase();

  if (!db) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const fail = (cause: unknown) => {
      logClassifiedError(
        '端末内データベースへの保存に失敗しました',
        cause,
        isStorageConstraintError,
      );
      reject(cause);
    };

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      store.put(snapshot, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        fail(tx.error ?? new Error('IndexedDBへの保存に失敗しました'));
      tx.onabort = () =>
        fail(
          tx.error ?? new Error('端末内データベースへの保存が中断されました'),
        );
    } catch (error) {
      fail(error);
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

  await saveLocalSnapshot(initial);

  return cachedSnapshot ?? initial;
}

export async function saveLocalSnapshot(
  snapshot: LocalSnapshot,
): Promise<void> {
  const serialized = structuredClone(snapshot);
  const nextWrite = writeQueue
    .catch(() => undefined)
    .then(async () => {
      await writeToIndexedDb(serialized);
      cachedSnapshot = serialized;
    });

  writeQueue = nextWrite;
  await nextWrite;
}

export function resetLocalSnapshotMemoryCache() {
  cachedSnapshot = null;
  dbPromise = null;
}
