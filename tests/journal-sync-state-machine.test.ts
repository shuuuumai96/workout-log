import { describe, expect, spyOn, test } from 'bun:test';
import { createStore } from 'jotai/vanilla';
import { shiftDate } from '../shared/domain';
import { HTTP_STATUS } from '../shared/httpStatus';
import { emptyState } from '../shared/state';
import { parseDraft, readDrafts } from '../frontend/src/journal/draftStorage';
import {
  saveJournalAtom,
  updateJournalAtom,
} from '../frontend/src/journal/journalAtoms';
import { loadJournalAtom } from '../frontend/src/journal/journalBootstrapAtoms';
import {
  resolveConflictAtom,
  reviewConflictAtom,
} from '../frontend/src/journal/journalRecoveryAtoms';
import {
  dayContextsAtom,
  draftWriteQueue,
  journalAtom,
  loadedDaysAtom,
  loadedRecordDaysAtom,
} from '../frontend/src/journal/journalCoreAtoms';
import { ensureRecordDayAtom } from '../frontend/src/journal/recordDayAtoms';
import {
  recordPreviewAtom,
  stageRecordAtom,
} from '../frontend/src/journal/recordPreviewAtoms';
import {
  dismissUndoToastAtom,
  showUndoToastAtom,
  undoToastAtom,
} from '../frontend/src/journal/undoToastAtoms';
import { clearViewCaches } from '../frontend/src/journal/viewCache';
import { resetEarlyFetches } from '../frontend/src/lib/earlyFetch';
import { fixture } from './helpers/fixture';

function installFakeStorage() {
  const backing = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return backing.size;
      },
      key: (index: number) => [...backing.keys()][index] ?? null,
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => backing.set(key, value),
      removeItem: (key: string) => backing.delete(key),
    },
  });

  return {
    backing,
    restore() {
      if (original) {
        Object.defineProperty(globalThis, 'localStorage', original);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    },
  };
}

describe('journal 同期状態機械（データ破壊駆動・競合・並行編集・LRU）', () => {
  test('parseDraft は欠損パッチや不正 sent 構造を例外クラッシュさせず null で拒否する', () => {
    expect(parseDraft(JSON.stringify({ version: 2, changes: {} }))).toBeNull();
    expect(
      parseDraft(JSON.stringify({ version: 3, changes: { before: null } })),
    ).toBeNull();
    expect(
      parseDraft(
        JSON.stringify({
          version: 3,
          changes: { before: emptyState(), after: emptyState() },
          sent: { before: 'broken', after: emptyState() },
        }),
      ),
    ).toBeNull();

    const valid = parseDraft(
      JSON.stringify({
        version: 3,
        mutationId: 'mut-valid',
        changes: { before: emptyState(), after: emptyState() },
      }),
    );

    expect(valid?.mutationId).toBe('mut-valid');
  });

  test('saveJournalAtom の送信中に追加入力が入ると新 mutationId と再計算差分で後続保存へ引き継ぐ', async () => {
    const storage = installFakeStorage();
    const originalFetch = globalThis.fetch;
    const base = fixture();
    const firstDate = base.workouts[0].local_date;
    let resolveFirstSave!: (response: Response) => void;
    let markFirstFetchStarted!: () => void;
    const firstFetchStarted = new Promise<void>((resolve) => {
      markFirstFetchStarted = resolve;
    });
    const sentPayloads: Array<{ mutation_id: string }> = [];

    globalThis.fetch = Object.assign(
      async (_input: string | URL | Request, init?: RequestInit) => {
        if (init?.body) {
          sentPayloads.push(
            JSON.parse(String(init.body)) as { mutation_id: string },
          );
        }

        if (sentPayloads.length === 1) {
          markFirstFetchStarted();

          return new Promise<Response>((resolve) => {
            resolveFirstSave = resolve;
          });
        }

        return new Response(JSON.stringify({ revision: 3 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      const store = createStore();

      store.set(journalAtom, {
        saved: { revision: 1, data: structuredClone(base) },
        error: '',
      });
      store.set(loadedDaysAtom, new Map([[firstDate, 1]]));

      // 1回目の編集を開始して送信中状態にする
      store.set(updateJournalAtom, (draft) => {
        draft.workouts[0].notes = '1回目の編集';
      });
      const firstMutationId = store.get(journalAtom).edit!.mutationId;
      const firstSave = store.set(saveJournalAtom);

      await firstFetchStarted;

      // 送信完了前に2回目の追加入力を行う
      store.set(updateJournalAtom, (draft) => {
        draft.workouts[0].notes = '2回目の追加入力';
      });

      resolveFirstSave(
        new Response(JSON.stringify({ revision: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await firstSave;

      const afterFirst = store.get(journalAtom);

      expect(afterFirst.saved?.revision).toBe(2);
      expect(afterFirst.saved?.data.workouts[0].notes).toBe('1回目の編集');
      expect(afterFirst.edit?.data.workouts[0].notes).toBe('2回目の追加入力');
      expect(afterFirst.edit?.mutationId).not.toBe(firstMutationId);
      expect(afterFirst.edit?.changes.before.workouts[0].notes).toBe(
        '1回目の編集',
      );
      expect(afterFirst.edit?.changes.after.workouts[0].notes).toBe(
        '2回目の追加入力',
      );

      // 2回目の保存で完全に同期完了し下書きも消える
      await store.set(saveJournalAtom);
      const afterSecond = store.get(journalAtom);

      expect(afterSecond.saved?.revision).toBe(3);
      expect(afterSecond.edit).toBeUndefined();
      expect(readDrafts()).toEqual([]);
    } finally {
      draftWriteQueue.clear();
      clearViewCaches();
      resetEarlyFetches();
      globalThis.fetch = originalFetch;
      storage.restore();
    }
  });

  test('409 競合の解決時に resolveConflictAtom が未入力プレビューを原子的に破棄する', async () => {
    const storage = installFakeStorage();
    const originalFetch = globalThis.fetch;
    const base = fixture();
    const date = base.workouts[0].local_date;
    const serverUpdated = structuredClone(base);

    serverUpdated.workouts[0].notes = '別端末のサーバー更新';

    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = String(input);

        if (url.includes('/mutations/inspect')) {
          return new Response(
            JSON.stringify({
              revision: 2,
              current: {
                ...emptyState(),
                workouts: serverUpdated.workouts,
                workout_exercises: serverUpdated.workout_exercises,
                sets: serverUpdated.sets,
                exercises: serverUpdated.exercises,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response(
          JSON.stringify({
            error: { message: '別の変更と競合しました。' },
          }),
          {
            status: HTTP_STATUS.CONFLICT,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      },
      { preconnect: originalFetch.preconnect },
    );

    try {
      const store = createStore();

      store.set(journalAtom, {
        saved: { revision: 1, data: structuredClone(base) },
        error: '',
      });
      store.set(loadedDaysAtom, new Map([[date, 1]]));

      // 未入力プレビューを載せた状態で競合を発生させる
      store.set(stageRecordAtom, date, (draft) => {
        draft.workouts[0].notes = 'ローカル編集';
      });
      store.set(updateJournalAtom, (draft) => {
        draft.workouts[0].notes = 'ローカル編集';
      });
      await store.set(saveJournalAtom);

      expect(store.get(journalAtom).failure).toBe('conflict');

      await store.set(reviewConflictAtom);
      expect(store.get(journalAtom).review?.revision).toBe(2);

      // サーバー値を採用して解決すると preview と Undo トーストも原子的にクリアされる
      store.set(showUndoToastAtom, {
        message: '競合前の削除',
        onUndo: () => undefined,
      });
      store.set(resolveConflictAtom, false);
      expect(store.get(recordPreviewAtom)).toBeNull();
      expect(store.get(undoToastAtom)).toBeNull();
      expect(store.get(journalAtom).failure).toBeUndefined();
      expect(store.get(journalAtom).saved?.data.workouts[0].notes).toBe(
        '別端末のサーバー更新',
      );
    } finally {
      draftWriteQueue.clear();
      clearViewCaches();
      resetEarlyFetches();
      globalThis.fetch = originalFetch;
      storage.restore();
    }
  });

  test('ensureRecordDayAtom は 30 日を超える日別キャッシュを LRU 退避し、編集中は上書きしない', async () => {
    const storage = installFakeStorage();
    const originalFetch = globalThis.fetch;
    const base = fixture();

    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = new URL(String(input), 'http://localhost');
        const date = url.searchParams.get('date') ?? '2026-01-01';

        return new Response(
          JSON.stringify({
            revision: 1,
            date,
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

    try {
      const store = createStore();

      store.set(journalAtom, {
        saved: { revision: 1, data: structuredClone(base) },
        error: '',
      });
      store.set(loadedDaysAtom, new Map());

      const oldestDate = '2026-01-01';

      for (let index = 0; index < 31; index += 1) {
        await store.set(ensureRecordDayAtom, shiftDate(oldestDate, index));
      }

      expect(store.get(loadedRecordDaysAtom).size).toBe(30);
      expect(store.get(loadedRecordDaysAtom).has(oldestDate)).toBe(false);
      expect(store.get(dayContextsAtom).has(oldestDate)).toBe(false);
      expect(store.get(loadedRecordDaysAtom).has('2026-01-31')).toBe(true);

      // 編集中（dirty）は他日の取得結果で saved スナップショットを書き換えない
      store.set(updateJournalAtom, (draft) => {
        draft.settings.test_dirty = '未保存変更';
      });
      await store.set(ensureRecordDayAtom, '2026-02-15');
      expect(store.get(journalAtom).edit?.data.settings.test_dirty).toBe(
        '未保存変更',
      );
      expect(store.get(loadedRecordDaysAtom).has('2026-02-15')).toBe(false);
    } finally {
      draftWriteQueue.clear();
      clearViewCaches();
      resetEarlyFetches();
      globalThis.fetch = originalFetch;
      storage.restore();
    }
  });

  test('saveJournalAtom と loadJournalAtom は想定外エラーを握りつぶさず console.error に記録する', async () => {
    const storage = installFakeStorage();
    const originalFetch = globalThis.fetch;
    const errorSpy = spyOn(console, 'error').mockImplementation(
      () => undefined,
    );
    const base = fixture();

    globalThis.fetch = Object.assign(
      async () =>
        new Response('{broken-json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      { preconnect: originalFetch.preconnect },
    );

    try {
      const store = createStore();

      await store.set(loadJournalAtom, true);
      expect(store.get(journalAtom).failure).toBe('loadFailed');
      expect(errorSpy).toHaveBeenCalledTimes(1);

      store.set(journalAtom, {
        saved: { revision: 1, data: structuredClone(base) },
        error: '',
      });
      store.set(updateJournalAtom, (draft) => {
        draft.workouts[0].notes = '想定外応答テスト';
      });
      await store.set(saveJournalAtom);
      expect(['saveFailed', 'offline']).toContain(
        store.get(journalAtom).failure ?? '',
      );
      expect(errorSpy).toHaveBeenCalledTimes(2);
    } finally {
      draftWriteQueue.clear();
      clearViewCaches();
      resetEarlyFetches();
      errorSpy.mockRestore();
      globalThis.fetch = originalFetch;
      storage.restore();
    }
  });

  test('undoToastAtom は古い ID による誤消去を防ぎ、強制再読込時にクリアされる', async () => {
    const storage = installFakeStorage();
    const originalFetch = globalThis.fetch;
    const base = fixture();

    globalThis.fetch = Object.assign(
      async () =>
        new Response(
          JSON.stringify({
            revision: 2,
            exercises: base.exercises,
            workout_templates: base.workout_templates,
            template_exercises: base.template_exercises,
            settings: base.settings,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      { preconnect: originalFetch.preconnect },
    );

    try {
      const store = createStore();
      const firstId = store.set(showUndoToastAtom, {
        message: '1件目を削除しました',
        onUndo: () => undefined,
      });
      const secondId = store.set(showUndoToastAtom, {
        message: '2件目を削除しました',
        onUndo: () => undefined,
      });

      // 古い ID での dismiss は新しいトーストを消さない
      store.set(dismissUndoToastAtom, firstId);
      expect(store.get(undoToastAtom)?.id).toBe(secondId);

      // 強制再読込（バックアップ復元・接続切替相当）で古いスナップショットを破棄する
      await store.set(loadJournalAtom, true);
      expect(store.get(undoToastAtom)).toBeNull();
    } finally {
      draftWriteQueue.clear();
      clearViewCaches();
      resetEarlyFetches();
      globalThis.fetch = originalFetch;
      storage.restore();
    }
  });
});
