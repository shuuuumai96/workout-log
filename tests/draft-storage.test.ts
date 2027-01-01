import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearDraft,
  createDraftStore,
  DRAFT_PREFIX,
  keepDraft,
  readDrafts,
  restoreDraft,
  resumeDraft,
} from '../frontend/src/journal/draftStorage';
import {
  BOOTSTRAP_CACHE_KEY,
  createDeferredBootstrapCache,
  localStorageBootstrapCache,
} from '../frontend/src/journal/bootstrapCache';
import { fixture } from './helpers/fixture';
import { journalChanges } from '../shared/journalChanges';
import { replaceRow, withRowEdit } from '../frontend/src/journal/setEdits';

test('同じセットの連続編集では保存済みの値を照合に使い、新規行や別の編集を保持する', () => {
  const base = fixture();
  const saved = base.sets[0];
  const added = { ...saved, id: crypto.randomUUID(), set_index: 1 };
  const draft = {
    ...base,
    sets: [saved, added],
    workouts: [{ ...base.workouts[0], notes: '編集済み' }],
  };
  const first = withRowEdit(journalChanges(base, draft), 'sets', saved, {
    ...saved,
    reps: 11,
  });
  const latest = { ...saved, reps: 12 };
  const second = withRowEdit(first, 'sets', saved, latest);
  const editedNew = { ...added, reps: 13 };
  const combined = withRowEdit(second, 'sets', undefined, editedNew);
  const current = replaceRow(
    replaceRow(draft, 'sets', latest)!,
    'sets',
    editedNew,
  )!;

  assert.deepEqual(combined, journalChanges(base, current));
  assert.deepEqual(
    withRowEdit(combined, 'sets', saved, saved),
    journalChanges(base, replaceRow(current, 'sets', saved)!),
  );
  assert.equal(current.workouts, draft.workouts);
  assert.equal(draft.sets[0], saved);
});

test('二つのタブの下書きは独立し、変更した行だけを端末に保持する', (context) => {
  const values = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => values.set(key, text),
      removeItem: (key: string) => values.delete(key),
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  const base = fixture();

  base.workouts[0].notes = '編集中のセットとは無関係な過去のメモ';
  const first = structuredClone(base);
  const second = structuredClone(base);

  first.sets[0].reps = 12;
  second.sets[0].reps = 15;
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const firstDraft = keepDraft(journalChanges(base, first), firstId);
  const secondDraft = keepDraft(journalChanges(base, second), secondId);
  const updatedFirst = keepDraft(
    journalChanges(base, second),
    firstId,
    firstDraft,
  );

  assert.equal(readDrafts().length, 2);
  assert.equal(updatedFirst.key, firstDraft.key);
  assert.ok(!firstDraft.text.includes(base.workouts[0].notes));
  clearDraft(firstDraft);
  assert.ok(readDrafts().some(({ text }) => text === updatedFirst.text));
  clearDraft(updatedFirst);
  assert.deepEqual(readDrafts(), [secondDraft]);
  assert.deepEqual(resumeDraft(secondDraft.text, base)?.data, second);
  assert.equal(resumeDraft(secondDraft.text, first), null);
  assert.deepEqual(resumeDraft(secondDraft.text, second)?.data, second);

  const unsupported = JSON.stringify({ data: second, base, revision: 1 });

  localStorage.setItem('workout-log-draft', unsupported);
  assert.equal(
    readDrafts().some(({ text }) => text === unsupported),
    false,
  );
  assert.equal(resumeDraft(unsupported, base), null);

  const bootstrap = {
    revision: 3,
    exercises: base.exercises,
    workout_templates: base.workout_templates,
    template_exercises: base.template_exercises,
    settings: base.settings,
  };

  assert.equal(localStorageBootstrapCache.read(), undefined);
  localStorageBootstrapCache.write(bootstrap);
  assert.deepEqual(localStorageBootstrapCache.read(), bootstrap);
  localStorage.setItem(BOOTSTRAP_CACHE_KEY, '{broken');
  assert.equal(localStorageBootstrapCache.read(), undefined);
  localStorage.setItem(
    BOOTSTRAP_CACHE_KEY,
    JSON.stringify({ revision: -1, exercises: [] }),
  );
  assert.equal(localStorageBootstrapCache.read(), undefined);

  const deferred = createDeferredBootstrapCache(localStorageBootstrapCache);

  deferred.write(bootstrap);
  assert.deepEqual(deferred.read(), bootstrap);
  deferred.flush?.();
  assert.deepEqual(localStorageBootstrapCache.read(), bootstrap);

  const updatedWorkout = { ...base.workouts[0], notes: 'メモ追記' };
  const replaced = replaceRow(base, 'workouts', updatedWorkout)!;

  assert.equal(replaced.sets, base.sets);
  assert.deepEqual(
    withRowEdit(undefined, 'workouts', base.workouts[0], updatedWorkout),
    journalChanges(base, replaced),
  );
});

test('localStorageの容量が逼迫してもマスターキャッシュを破棄して下書きを保存できる', (context) => {
  const values = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => {
        if (key.startsWith(DRAFT_PREFIX) && values.has(BOOTSTRAP_CACHE_KEY)) {
          throw new Error('QuotaExceededError');
        }

        values.set(key, text);
      },
      removeItem: (key: string) => values.delete(key),
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  const base = fixture();
  const edited = structuredClone(base);

  edited.sets[0].reps = 15;
  localStorageBootstrapCache.write({
    revision: 1,
    exercises: base.exercises,
    workout_templates: base.workout_templates,
    template_exercises: base.template_exercises,
    settings: base.settings,
  });
  assert.ok(values.has(BOOTSTRAP_CACHE_KEY));

  const draft = keepDraft(journalChanges(base, edited), crypto.randomUUID());

  assert.equal(values.has(BOOTSTRAP_CACHE_KEY), false);
  assert.equal(localStorageBootstrapCache.read(), undefined);
  assert.equal(values.get(draft.key), draft.text);
});

test('bootstrapキャッシュはgetItemのアクセス制限では削除せず、JSON破損・スキーマ不整合のみ破棄する', (context) => {
  const values = new Map<string, string>();
  let removedCount = 0;
  let throwSecurityOnGet = false;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => {
        if (throwSecurityOnGet) {
          throw new DOMException('Blocked', 'SecurityError');
        }

        return values.get(key) ?? null;
      },
      setItem: (key: string, text: string) => {
        values.set(key, text);
      },
      removeItem: (key: string) => {
        removedCount += 1;
        values.delete(key);
      },
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  // 1. アクセス制限（SecurityError）時は removeItem を呼ばない
  values.set(BOOTSTRAP_CACHE_KEY, '{"revision":1}');
  throwSecurityOnGet = true;
  assert.equal(localStorageBootstrapCache.read(), undefined);
  assert.equal(removedCount, 0);
  assert.equal(values.has(BOOTSTRAP_CACHE_KEY), true);
  throwSecurityOnGet = false;

  // 2. JSON破損（SyntaxError）時は自動破棄する
  values.set(BOOTSTRAP_CACHE_KEY, '{broken-json');
  assert.equal(localStorageBootstrapCache.read(), undefined);
  assert.equal(values.has(BOOTSTRAP_CACHE_KEY), false);

  // 3. パース可能でもスキーマ不整合時は自動破棄する
  values.set(BOOTSTRAP_CACHE_KEY, JSON.stringify({ revision: 'old-format' }));
  assert.equal(localStorageBootstrapCache.read(), undefined);
  assert.equal(values.has(BOOTSTRAP_CACHE_KEY), false);
});

test('createDraftStore の遅延保存がストレージ制限で失敗したとき onWriteError リスナーへ通知する', async (context) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      length: 0,
      key: () => null,
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: () => undefined,
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  const store = createDraftStore(5);
  const errors: unknown[] = [];
  const unsubscribe = store.onWriteError((error) => {
    errors.push(error);
  });
  const base = fixture();
  const edited = structuredClone(base);

  edited.sets[0].reps = 20;
  store.scheduleEdit({
    changes: journalChanges(base, edited),
    mutationId: crypto.randomUUID(),
  });

  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(errors.length, 1);

  unsubscribe();
  store.scheduleEdit({
    changes: journalChanges(base, edited),
    mutationId: crypto.randomUUID(),
  });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(errors.length, 1);
  store.cancel();
});

test('restoreDraft は破棄直後の下書きを復元し、既存キー上書き防止・容量逼迫時キャッシュ退避・想定外例外再送出を行う', (context) => {
  const values = new Map<string, string>();
  let failOnceWithQuota = false;
  let throwUnexpected = false;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => {
        if (throwUnexpected) {
          throw new Error('Unexpected storage failure');
        }

        if (failOnceWithQuota) {
          failOnceWithQuota = false;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }

        values.set(key, text);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  const draft = { key: `${DRAFT_PREFIX}2026-11-01:test`, text: '{"v":3}' };

  // 1. 破棄後の復元と冪等性（既存キーは上書きしない）
  assert.equal(restoreDraft(draft), true);
  assert.equal(values.get(draft.key), draft.text);
  assert.equal(restoreDraft({ key: draft.key, text: '{"v":99}' }), false);
  assert.equal(values.get(draft.key), draft.text);

  // 2. QuotaExceededError 時は bootstrap キャッシュを退避して再試行
  values.delete(draft.key);
  values.set(BOOTSTRAP_CACHE_KEY, '{"revision":1}');
  failOnceWithQuota = true;
  assert.equal(restoreDraft(draft), true);
  assert.equal(values.has(BOOTSTRAP_CACHE_KEY), false);
  assert.equal(values.get(draft.key), draft.text);

  // 3. 想定外エラーは握りつぶさず再送出
  values.delete(draft.key);
  throwUnexpected = true;
  assert.throws(() => restoreDraft(draft), /Unexpected storage failure/);
});
