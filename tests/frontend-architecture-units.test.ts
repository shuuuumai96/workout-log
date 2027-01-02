import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStore } from 'jotai/vanilla';
import { localDate, shiftDate } from '../shared/domain';
import { parseRouteLocation } from '../frontend/src/app/routeParams';
import { loadJournalAtom } from '../frontend/src/journal/journalBootstrapAtoms';
import {
  journalAtom,
  loadedDaysAtom,
} from '../frontend/src/journal/journalCoreAtoms';
import {
  extractRecordDaySlice,
  hasSameDaySlice,
  hydrateInitialSnapshot,
  mergeDaySlice,
  overlayDaySlice,
  retainDaySlices,
} from '../frontend/src/journal/snapshotSlices';
import {
  analyticsOverviewResource,
  clearViewCaches,
  consumePreloadedRecordDay,
  prefetchRouteView,
  preloadInitialRoute,
} from '../frontend/src/journal/viewCache';
import {
  createViewResource,
  isRecord,
  readStoredValidated,
} from '../frontend/src/journal/viewResource';
import {
  CACHE_STORAGE_KEYS,
  consumeEarlyFetch,
  defaultAnalysisRange,
  defaultHistoryParams,
  isDefaultHistoryParams,
  resetEarlyFetches,
  resolveInitialEarlyTargets,
  startEarlyFetches,
} from '../frontend/src/lib/earlyFetch';
import { fixture } from './helpers/fixture';

test('parseRouteLocationは日付・分析指標・対象種目IDを安全に解釈し不正値は既定値へ戻す', () => {
  assert.deepEqual(
    parseRouteLocation(
      '?date=2026-11-15&metric=volume&exercise=ex-bench',
      '2026-11-01',
    ),
    {
      date: '2026-11-15',
      analysisMetric: 'volume',
      analysisExerciseId: 'ex-bench',
    },
  );

  assert.deepEqual(
    parseRouteLocation('?date=2026-02-30&metric=invalid', '2026-11-01'),
    {
      date: '2026-11-01',
      analysisMetric: 'sets',
      analysisExerciseId: '',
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

  // リビジョン一致時・より新しいリビジョンがキャッシュ済みのときはfetchをスキップする
  const hit = await resource.load('slow', 1);

  assert.equal(hit.value, 'v1:slow');
  assert.equal(fetchCalls, 1);

  // LRU上限(2件)を超えると最古エントリが追い出される
  await resource.load('a', 1);
  await resource.load('b', 1);
  assert.equal(resource.getCached('slow'), undefined);
  assert.equal(resource.getCached('a')?.revision, 2);
  assert.equal(resource.getCached('b')?.revision, 2);

  // キャッシュ済みリビジョン(2)が期待リビジョン(1)より新しい場合も再取得しない
  const callsBeforeNewerHit = fetchCalls;
  const newerHit = await resource.load('a', 1);

  assert.equal(newerHit.value, 'v2:a');
  assert.equal(fetchCalls, callsBeforeNewerHit);

  // 304相当(undefined返却)は既存キャッシュを維持する
  const unchanged = await resource.load('a', 3);

  assert.equal(unchanged.value, 'v2:a');

  resource.clear();
  assert.equal(resource.getCached('a'), undefined);
});

test('createViewResource.clearは進行中fetchの世代を無効化し古い解決結果の書き戻しを防ぐ', async (context) => {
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
  const resolvers: Array<(value: Entry) => void> = [];
  const resource = createViewResource<string, Entry>({
    maxEntries: 2,
    cacheKey: (id) => id,
    getRevision: (data) => data.revision,
    fetch: () =>
      new Promise<Entry>((resolve) => {
        resolvers.push(resolve);
      }),
    storage: {
      key: 'test-view-resource-gen',
      label: '世代ガードテストキャッシュ',
      shouldPersist: () => true,
      isValid: (value): value is Entry =>
        typeof value === 'object' &&
        value !== null &&
        typeof (value as Entry).revision === 'number',
      match: (stored, id) => (stored.id === id ? stored : undefined),
      serialize: (_id, data) => data,
    },
  });

  // clear() 前に開始したリクエストが後追いで解決してもキャッシュや永続化へ書き戻さない
  const stalePromise = resource.load('persisted', 1);

  assert.equal(resolvers.length, 1);
  resource.clear();

  // clear() 直後の新規リクエストは古い inflight と重複排除されず新規 fetch を開始する
  const freshPromise = resource.load('persisted', 2);

  assert.equal(resolvers.length, 2);

  resolvers[0]({ id: 'persisted', revision: 1, value: 'stale' });
  await stalePromise;
  assert.equal(resource.getCached('persisted'), undefined);

  resolvers[1]({ id: 'persisted', revision: 2, value: 'fresh' });
  const fresh = await freshPromise;

  assert.equal(fresh.value, 'fresh');
  assert.equal(resource.getCached('persisted')?.revision, 2);
  assert.equal(resource.getCached('persisted')?.data.value, 'fresh');
  resource.clear();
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

  // retainDaySlicesは指定日だけのスライスを保持し古い日付を落とす
  const retained = retainDaySlices(withOtherDay, new Set([otherDate]));

  assert.deepEqual(
    retained.workouts.map((row) => row.local_date),
    [otherDate],
  );
  assert.equal(retained.workout_exercises.length, 0);
  assert.equal(retained.sets.length, 0);
});

test('earlyFetchは初期URLとlocalStorageキャッシュから先行取得対象を解決しETag一致時のみ消費する', async (context) => {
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
    resetEarlyFetches();
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  const today = '2026-12-23';
  const analysisRange = defaultAnalysisRange(today);

  storage.set(CACHE_STORAGE_KEYS.bootstrap, JSON.stringify({ revision: 12 }));
  storage.set(
    CACHE_STORAGE_KEYS.home,
    JSON.stringify({ today, month: '2026-12', data: { revision: 12 } }),
  );
  storage.set(
    CACHE_STORAGE_KEYS.recordDay,
    JSON.stringify({ date: '2026-12-20', revision: 11 }),
  );
  storage.set(
    CACHE_STORAGE_KEYS.analyticsOverview,
    JSON.stringify({
      start: analysisRange.start,
      end: analysisRange.end,
      muscle: '',
      data: { revision: 12 },
    }),
  );

  assert.deepEqual(resolveInitialEarlyTargets('/', '', today), [
    { path: 'bootstrap', etag: '"12"' },
    { path: 'home?today=2026-12-23&month=2026-12', etag: '"12"' },
  ]);
  assert.deepEqual(
    resolveInitialEarlyTargets('/record', '?date=2026-12-20', today),
    [
      { path: 'bootstrap', etag: '"12"' },
      { path: 'record-day?date=2026-12-20', etag: '"11"' },
    ],
  );
  assert.deepEqual(resolveInitialEarlyTargets('/analysis', '', today), [
    { path: 'bootstrap', etag: '"12"' },
    {
      path: `analytics/overview?start=${analysisRange.start}&end=${analysisRange.end}`,
      etag: '"12"',
    },
  ]);

  const requested: Array<{ url: string; etag?: string }> = [];
  const fakeFetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    const headers = init?.headers as Record<string, string> | undefined;

    requested.push({
      url: String(input),
      etag: headers?.['If-None-Match'],
    });

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  startEarlyFetches('/', '', today, fakeFetch);
  assert.deepEqual(requested, [
    { url: '/api/v1/bootstrap', etag: '"12"' },
    { url: '/api/v1/home?today=2026-12-23&month=2026-12', etag: '"12"' },
  ]);

  // ETag一致時は1回だけ消費でき、2回目はundefinedになる
  const consumed = consumeEarlyFetch('bootstrap', '"12"');

  assert.ok(consumed);
  assert.equal((await consumed).status, 200);
  assert.equal(consumeEarlyFetch('bootstrap', '"12"'), undefined);

  // ETag不一致時は破棄してundefinedを返す
  assert.equal(
    consumeEarlyFetch('home?today=2026-12-23&month=2026-12', '"99"'),
    undefined,
  );

  // 先読み時に解析したキャッシュJSONは、直後の readStoredValidated で二重 JSON.parse せずに再利用する
  const originalParse = JSON.parse;
  let parseCount = 0;

  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    parseCount += 1;

    return originalParse(...args);
  }) as typeof JSON.parse;

  try {
    const isRevisionPayload = (value: unknown): value is { revision: number } =>
      isRecord(value) && typeof value.revision === 'number';
    const reused = readStoredValidated(
      CACHE_STORAGE_KEYS.bootstrap,
      'bootstrapテスト',
      isRevisionPayload,
    );

    assert.deepEqual(reused, { revision: 12 });
    assert.equal(parseCount, 0);

    // 1回消費した後の再読込は通常の JSON.parse へ戻る
    const reparsed = readStoredValidated(
      CACHE_STORAGE_KEYS.bootstrap,
      'bootstrapテスト',
      isRevisionPayload,
    );

    assert.deepEqual(reparsed, { revision: 12 });
    assert.equal(parseCount, 1);

    // 先読み後に localStorage が書き換わっていた場合は古いキャッシュを使わず最新文字列を解析する
    startEarlyFetches('/', '', today, fakeFetch);
    parseCount = 0;
    storage.set(CACHE_STORAGE_KEYS.bootstrap, JSON.stringify({ revision: 99 }));
    const updated = readStoredValidated(
      CACHE_STORAGE_KEYS.bootstrap,
      'bootstrapテスト',
      isRevisionPayload,
    );

    assert.deepEqual(updated, { revision: 99 });
    assert.equal(parseCount, 1);
  } finally {
    JSON.parse = originalParse;
  }
});

test('loadJournalAtomは同リビジョンの200応答でも並行取得済みの日別スライスを保持する', async (context) => {
  const originalFetch = globalThis.fetch;
  const base = fixture();
  const date = base.workouts[0].local_date;
  const bootstrap = {
    revision: 5,
    exercises: base.exercises,
    workout_templates: base.workout_templates,
    template_exercises: base.template_exercises,
    settings: base.settings,
  };
  let resolveBootstrap!: (response: Response) => void;
  const pendingBootstrap = new Promise<Response>((resolve) => {
    resolveBootstrap = resolve;
  });

  globalThis.fetch = Object.assign(() => pendingBootstrap, {
    preconnect: originalFetch.preconnect,
  });

  context.after(() => {
    globalThis.fetch = originalFetch;
    resetEarlyFetches();
  });

  const store = createStore();
  const initial = hydrateInitialSnapshot(bootstrap, date, undefined);

  store.set(journalAtom, { saved: initial.saved, error: '' });
  store.set(loadedDaysAtom, new Map());

  const loading = store.set(loadJournalAtom);
  const daySlice = extractRecordDaySlice({ revision: 5, data: base }, date, {
    revision: 5,
    previous: new Map(),
    lastUsed: {},
  });

  // bootstrap応答前に別処理が同リビジョンの日別スライスを合成した状態を再現する
  store.set(journalAtom, {
    saved: {
      revision: 5,
      data: mergeDaySlice(initial.saved!.data, date, daySlice),
    },
    error: '',
  });
  store.set(loadedDaysAtom, new Map([[date, 5]]));

  resolveBootstrap(
    new Response(JSON.stringify(bootstrap), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  await loading;

  const after = store.get(journalAtom);

  assert.equal(after.saved?.data.workouts.length, 1);
  assert.equal(after.saved?.data.workouts[0].local_date, date);
});

test('分析概要キャッシュは既定3か月以外でlocalStorageを上書きせず、記録プリロードも不正日付を当日へ戻す', async (context) => {
  const storage = new Map<string, string>();
  const originalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  const originalFetch = globalThis.fetch;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });

  const requestedUrls: string[] = [];

  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = String(input);

      requestedUrls.push(url);
      if (url.includes('/analytics/overview')) {
        return new Response(
          JSON.stringify({
            revision: 7,
            daily: [],
            muscles: [],
            exercises: [],
            active_exercises: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          revision: 7,
          date: '2026-12-23',
          workout: null,
          workout_exercises: [],
          sets: [],
          previous: [],
          lastUsed: {},
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    { preconnect: originalFetch.preconnect },
  );

  context.after(() => {
    clearViewCaches();
    resetEarlyFetches();
    globalThis.fetch = originalFetch;
    if (originalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  clearViewCaches();
  const today = localDate();
  const defaultRange = defaultAnalysisRange(today);
  const seedPayload = JSON.stringify({
    start: defaultRange.start,
    end: defaultRange.end,
    muscle: '',
    data: {
      revision: 7,
      daily: [],
      muscles: [],
      exercises: [],
      active_exercises: [],
    },
  });

  storage.set(CACHE_STORAGE_KEYS.analyticsOverview, seedPayload);

  // 1か月表示を取得しても既定3か月用のlocalStorageキャッシュは上書きされない
  await analyticsOverviewResource.load(
    { start: shiftDate(today, -29), end: today },
    7,
  );
  await new Promise((resolve) => setTimeout(resolve, 160));
  assert.equal(storage.get(CACHE_STORAGE_KEYS.analyticsOverview), seedPayload);

  // 存在しない日付クエリは当日へフォールバックしてプリロードされる
  preloadInitialRoute('/record', '?date=2026-02-31', '2026-12-23');
  const preloaded = consumePreloadedRecordDay('2026-12-23');

  assert.ok(preloaded);
  await preloaded;
  assert.equal(
    requestedUrls.includes('/api/v1/record-day?date=2026-12-23'),
    true,
  );

  // prefetchRouteView は既定クエリ条件で分析ルートを先読みし、未登録ルートは無視する
  const urlsBeforePrefetch = requestedUrls.length;

  prefetchRouteView('/unknown-route', { today: '2026-12-23', revision: 8 });
  assert.equal(requestedUrls.length, urlsBeforePrefetch);

  prefetchRouteView('/analysis', { today: '2026-12-23', revision: 8 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const expectedRange = defaultAnalysisRange('2026-12-23');

  assert.equal(
    requestedUrls.some((url) =>
      url.includes(
        `/api/v1/analytics/overview?start=${expectedRange.start}&end=${expectedRange.end}`,
      ),
    ),
    true,
  );
});

test('isDefaultHistoryParams はメモ検索(q)や未知フィルタを非デフォルトとして扱い履歴キャッシュを上書きさせない', () => {
  assert.equal(isDefaultHistoryParams(defaultHistoryParams()), true);
  assert.equal(isDefaultHistoryParams({}), true);
  assert.equal(isDefaultHistoryParams({ completion: 'all' }), true);
  assert.equal(isDefaultHistoryParams({ limit: '20', q: 'ベンチ' }), false);
  assert.equal(isDefaultHistoryParams({ limit: '20', muscle: '胸' }), false);
  assert.equal(isDefaultHistoryParams({ limit: '50' }), false);
  assert.equal(
    isDefaultHistoryParams({ limit: '20', unknown_filter: '1' }),
    false,
  );
});
