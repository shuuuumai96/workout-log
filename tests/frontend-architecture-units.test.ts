import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRouteLocation } from '../frontend/src/app/routeParams';
import {
  extractRecordDaySlice,
  hasSameDaySlice,
  hydrateInitialSnapshot,
  mergeDaySlice,
  overlayDaySlice,
} from '../frontend/src/journal/snapshotSlices';
import { createViewResource } from '../frontend/src/journal/viewResource';
import { fixture } from './helpers/fixture';

test('parseRouteLocationは日付・タブ・指標を安全に解釈し不正値は既定値へ戻す', () => {
  assert.deepEqual(
    parseRouteLocation(
      '?date=2026-11-15&tab=analysis&metric=volume',
      '2026-11-01',
    ),
    {
      date: '2026-11-15',
      historyView: 'analysis',
      historyMetric: 'volume',
    },
  );

  assert.deepEqual(
    parseRouteLocation(
      '?date=2026-02-30&tab=unknown&metric=invalid',
      '2026-11-01',
    ),
    {
      date: '2026-11-01',
      historyView: 'history',
      historyMetric: 'sets',
    },
  );
});

test('createViewResourceはリビジョン一致キャッシュ・進行中重複排除・LRU上限・破損ストレージ破棄を統一処理する', async (context) => {
  const storage = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  context.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  type Entry = { id: string; revision: number; value: string };
  let fetchCalls = 0;
  let resolveSlow: ((value: Entry) => void) | undefined;

  const resource = createViewResource<string, Entry>({
    maxEntries: 2,
    cacheKey: (id) => id,
    getRevision: (data) => data.revision,
    fetch: (id, cachedRevision) => {
      fetchCalls += 1;
      if (id === 'slow') {
        return new Promise<Entry>((resolve) => {
          resolveSlow = resolve;
        });
      }

      if (cachedRevision === 2) {
        return Promise.resolve(undefined);
      }

      return Promise.resolve({ id, revision: 2, value: `v2:${id}` });
    },
    storage: {
      key: 'test-view-resource',
      label: 'テストキャッシュ',
      shouldPersist: (id) => id === 'persisted',
      isValid: (value): value is Entry =>
        typeof value === 'object' &&
        value !== null &&
        typeof (value as Entry).id === 'string' &&
        typeof (value as Entry).revision === 'number' &&
        typeof (value as Entry).value === 'string',
      match: (stored, id) => (stored.id === id ? stored : undefined),
      serialize: (_id, data) => data,
    },
  });

  // 破損JSONは読み出し時に破棄される
  storage.set('test-view-resource', '{broken');
  assert.equal(resource.getCached('persisted'), undefined);
  assert.equal(storage.has('test-view-resource'), false);

  // 進行中リクエストは重複排除される
  const firstPending = resource.load('slow', 1);
  const secondPending = resource.load('slow', 1);

  assert.equal(fetchCalls, 1);
  resolveSlow?.({ id: 'slow', revision: 1, value: 'v1:slow' });
  const [first, second] = await Promise.all([firstPending, secondPending]);

  assert.equal(first, second);
  assert.equal(resource.getCached('slow')?.data.value, 'v1:slow');

  // リビジョン一致時はfetchをスキップする
  const hit = await resource.load('slow', 1);

  assert.equal(hit.value, 'v1:slow');
  assert.equal(fetchCalls, 1);

  // LRU上限(2件)を超えると最古エントリが追い出される
  await resource.load('a', 1);
  await resource.load('b', 1);
  assert.equal(resource.getCached('slow'), undefined);
  assert.equal(resource.getCached('a')?.revision, 2);
  assert.equal(resource.getCached('b')?.revision, 2);

  // 304相当(undefined返却)は既存キャッシュを維持する
  const unchanged = await resource.load('a', 3);

  assert.equal(unchanged.value, 'v2:a');

  resource.clear();
  assert.equal(resource.getCached('a'), undefined);
});

test('snapshotSlicesは日別スライスの合成・プレビュー上書き・初期ハイドレートを純粋に実行する', () => {
  const base = fixture();
  const date = base.workouts[0].local_date;
  const bootstrap = {
    revision: 5,
    exercises: base.exercises,
    workout_templates: base.workout_templates,
    template_exercises: base.template_exercises,
    settings: base.settings,
  };
  const slice = extractRecordDaySlice({ revision: 5, data: base }, date, {
    revision: 5,
    previous: new Map(),
    lastUsed: {},
  });

  const hydrated = hydrateInitialSnapshot(bootstrap, date, slice);

  assert.equal(hydrated.saved?.revision, 5);
  assert.equal(hydrated.loadedDays.get(date), 5);
  assert.equal(hydrated.saved?.data.workouts.length, 1);
  assert.equal(
    hasSameDaySlice(hydrated.saved!.data, hydrated.saved!.data, date),
    true,
  );

  // 別日の追加スライスを取り込んでも対象日のプレビュー参照合成が壊れない
  const preview = structuredClone(hydrated.saved!.data);

  preview.workouts[0] = { ...preview.workouts[0], notes: '下書きメモ' };
  const otherDate = '2026-11-02';
  const withOtherDay = mergeDaySlice(hydrated.saved!.data, otherDate, {
    workout: {
      ...base.workouts[0],
      id: crypto.randomUUID(),
      local_date: otherDate,
      notes: '別日の記録',
    },
    workout_exercises: [],
    sets: [],
  });

  assert.equal(hasSameDaySlice(hydrated.saved!.data, withOtherDay, date), true);
  const overlaid = overlayDaySlice(withOtherDay, preview, date);

  assert.equal(
    overlaid.workouts.find((row) => row.local_date === date)?.notes,
    '下書きメモ',
  );
  assert.equal(
    overlaid.workouts.find((row) => row.local_date === otherDate)?.notes,
    '別日の記録',
  );
});
