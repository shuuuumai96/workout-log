import { describe, expect, spyOn, test } from 'bun:test';
import { Capacitor } from '@capacitor/core';
import { API_PATHS } from '../shared/apiPaths';
import { localDate } from '../shared/domain';
import type {
  BackupImportResult,
  BootstrapData,
  RecordDayData,
} from '../shared/schemas';
import { emptyState } from '../shared/state';
import {
  DEFAULT_SPRING,
  MOMENTUM_SPRING,
  projectMomentum,
  rubberband,
  stepSpring,
} from '../frontend/src/components/springPhysics';
import {
  commitConnectionTransfer,
  prepareConnectionTransfer,
} from '../frontend/src/lib/connectionTransfer';
import {
  formatConnectionSummary,
  getConnectionConfigWarning,
  normalizeServerUrl,
  readStoredConnectionConfig,
  resetConnectionConfigCache,
  writeConnectionConfig,
} from '../frontend/src/lib/connectionConfig';
import { ApiError } from '../frontend/src/lib/apiErrors';
import {
  loadLocalSnapshot,
  resetLocalSnapshotMemoryCache,
  saveLocalSnapshot,
} from '../frontend/src/lib/localStore';
import {
  exportLocalJson,
  localTransport,
  resetLocalTransportCache,
} from '../frontend/src/lib/localTransport';
import {
  requestServerJson,
  testServerConnection,
} from '../frontend/src/lib/platformTransport';
import {
  buildNativeTestNotification,
  buildNativeTimerNotification,
  mapNativePermissionState,
  REST_TIMER_CHANNEL,
} from '../frontend/src/lib/nativeBridge';

describe('normalizeServerUrl', () => {
  test('有効なHTTP/HTTPS URLを正規化し不正なURLを拒否する', () => {
    expect(normalizeServerUrl('https://my-host.ts.net:8443/')).toBe(
      'https://my-host.ts.net:8443',
    );
    expect(normalizeServerUrl('  http://192.168.1.20:3000///  ')).toBe(
      'http://192.168.1.20:3000',
    );
    expect(normalizeServerUrl('https://example.com/app/')).toBe(
      'https://example.com/app',
    );
    expect(normalizeServerUrl('')).toBeNull();
    expect(normalizeServerUrl('ftp://example.com')).toBeNull();
    expect(normalizeServerUrl('https://example.com?foo=1')).toBeNull();
    expect(normalizeServerUrl('https://example.com#hash')).toBeNull();
    expect(normalizeServerUrl('not-a-url')).toBeNull();
  });

  test('設定リスト用の接続先サマリーを整形する', () => {
    expect(formatConnectionSummary({ mode: 'local', serverUrl: '' })).toBe(
      'この端末',
    );
    expect(
      formatConnectionSummary({
        mode: 'server',
        serverUrl: 'https://my-host.ts.net:8443',
      }),
    ).toBe('my-host.ts.net');
  });
});

describe('localTransport', () => {
  test('空の初期状態から種目・記録の保存とバックアップ書き出し・復元が完結する', async () => {
    resetLocalTransportCache();
    const bootstrap = await localTransport.request<BootstrapData>(
      API_PATHS.bootstrap,
    );

    expect(bootstrap.revision).toBe(1);
    expect(bootstrap.exercises).toEqual([]);

    const now = new Date().toISOString();
    const today = localDate();
    const workout = {
      id: 'local-w-1',
      local_date: today,
      notes: 'オフライン端末記録',
      created_at: now,
      updated_at: now,
    };

    const saved = await localTransport.request<{ revision: number }>(
      API_PATHS.mutations,
      {
        mutation_id: 'local-mut-1',
        before: emptyState(),
        after: { ...emptyState(), workouts: [workout] },
      },
    );

    expect(saved.revision).toBe(2);

    const day = await localTransport.request<RecordDayData>(
      `${API_PATHS.recordDay}?date=${today}`,
    );

    expect(day.workout?.notes).toBe('オフライン端末記録');

    const backupText = await exportLocalJson('backup', {});
    const backup = JSON.parse(backupText) as unknown;
    const preview = await localTransport.request<BackupImportResult>(
      API_PATHS.importBackup,
      { backup, confirm: false, revision: saved.revision },
    );

    expect(preview.counts.workouts).toBe(1);

    const restored = await localTransport.request<BackupImportResult>(
      API_PATHS.importBackup,
      { backup, confirm: true, revision: preview.revision },
    );

    expect(restored.revision).toBe(3);

    const prepared = await prepareConnectionTransfer(
      { mode: 'local', serverUrl: '' },
      { mode: 'local', serverUrl: '' },
    );

    expect(prepared.counts.workouts).toBe(1);
    expect(prepared.targetRevision).toBe(3);

    await commitConnectionTransfer({ mode: 'local', serverUrl: '' }, prepared);
    const afterTransfer = await localTransport.request<BootstrapData>(
      API_PATHS.bootstrap,
    );

    expect(afterTransfer.revision).toBe(4);
  });
});

describe('springPhysics', () => {
  test('慣性プロジェクションとラバーバンドが物理的に妥当な値を返す', () => {
    expect(projectMomentum(0)).toBe(0);
    expect(projectMomentum(1000, 0.998)).toBeCloseTo(499, 0);
    expect(projectMomentum(-500, 0.998)).toBeLessThan(0);

    const dampedSmall = rubberband(20, 400);
    const dampedLarge = rubberband(400, 400);

    expect(dampedSmall).toBeGreaterThan(0);
    expect(dampedSmall).toBeLessThan(20);
    expect(dampedLarge).toBeLessThan(400);
    expect(dampedLarge).toBeGreaterThan(dampedSmall);
  });

  test('スプリングが現在速度を引き継いで目標値へ収束する', () => {
    let value = 120;
    let velocity = -800;
    let settled = false;

    for (let frame = 0; frame < 180; frame += 1) {
      const next = stepSpring(value, 0, velocity, 1 / 60, DEFAULT_SPRING);

      value = next.value;
      velocity = next.velocity;
      if (next.settled) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(value).toBe(0);

    const momentumStep = stepSpring(0, 100, 1200, 1 / 60, MOMENTUM_SPRING);

    expect(momentumStep.value).toBeGreaterThan(0);
  });
});

describe('Androidローカル通知ペイロード', () => {
  test('テスト通知はAlarmManagerを経由せず即時高優先度で通知する', () => {
    const notification = buildNativeTestNotification();

    expect('schedule' in notification).toBe(false);
    expect(notification.isExactNotification).toBe(false);
    expect(notification.foreground).toBe(true);
    expect(notification.autoCancel).toBe(true);
    expect(notification.channelId).toBe(REST_TIMER_CHANNEL.id);
    expect(REST_TIMER_CHANNEL.importance).toBe(4);
  });

  test('休憩タイマー終了通知は指定時刻でスリープ中も発火する予約を作る', () => {
    const fireAtMs = Date.UTC(2026, 11, 26, 14, 0, 0);
    const notification = buildNativeTimerNotification(fireAtMs);

    expect(notification.schedule?.at?.getTime()).toBe(fireAtMs);
    expect(notification.schedule?.allowWhileIdle).toBe(true);
    expect(notification.isExactNotification).toBe(true);
    expect(notification.foreground).toBe(true);
    expect(notification.channelId).toBe(REST_TIMER_CHANNEL.id);
  });

  test('ネイティブ通知の権限状態をUI表示用の状態へ正しく変換する', () => {
    expect(mapNativePermissionState('granted')).toBe('granted');
    expect(mapNativePermissionState('denied')).toBe('denied');
    expect(mapNativePermissionState('prompt')).toBe('default');
    expect(mapNativePermissionState('prompt-with-rationale')).toBe('default');
  });
});

describe('localStore 例外安全性の回帰テスト', () => {
  test('IndexedDB の open 失敗は reject され、キャッシュ固定せず再試行できる', async () => {
    const originalIdb = Object.getOwnPropertyDescriptor(
      globalThis,
      'indexedDB',
    );
    const errorSpy = spyOn(console, 'error').mockImplementation(
      () => undefined,
    );
    let openCalls = 0;

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          openCalls += 1;
          const request: Record<string, unknown> = {
            error: new Error('open failed'),
          };

          queueMicrotask(() => {
            (request.onerror as (() => void) | undefined)?.();
          });

          return request;
        },
      },
    });

    try {
      resetLocalSnapshotMemoryCache();
      await expect(loadLocalSnapshot()).rejects.toThrow(
        '端末内のデータベースを開けませんでした。',
      );
      await expect(
        saveLocalSnapshot({ revision: 1, state: emptyState() }),
      ).rejects.toThrow('端末内のデータベースを開けませんでした。');
      expect(openCalls).toBe(2);
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      resetLocalSnapshotMemoryCache();
      errorSpy.mockRestore();
      if (originalIdb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIdb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
    }
  });

  test('IndexedDB の読み取り失敗・破損時に空データで上書き保存しない', async () => {
    const originalIdb = Object.getOwnPropertyDescriptor(
      globalThis,
      'indexedDB',
    );
    const errorSpy = spyOn(console, 'error').mockImplementation(
      () => undefined,
    );
    let putCalls = 0;
    let mode: 'error' | 'corrupt' = 'error';

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          const fakeDb = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => undefined,
            close: () => undefined,
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: () => {
                    const req: Record<string, unknown> = {
                      error: new Error('read failed'),
                      result: { broken: true },
                    };

                    queueMicrotask(() => {
                      if (mode === 'error') {
                        (req.onerror as (() => void) | undefined)?.();
                      } else {
                        (req.onsuccess as (() => void) | undefined)?.();
                      }
                    });

                    return req;
                  },
                  put: () => {
                    putCalls += 1;
                  },
                }),
              };

              return tx;
            },
          };
          const request: Record<string, unknown> = { result: fakeDb };

          queueMicrotask(() => {
            (request.onsuccess as (() => void) | undefined)?.();
          });

          return request;
        },
      },
    });

    try {
      resetLocalSnapshotMemoryCache();
      mode = 'error';
      await expect(loadLocalSnapshot()).rejects.toThrow(
        '端末内の記録を読み込めませんでした。',
      );
      expect(putCalls).toBe(0);

      resetLocalSnapshotMemoryCache();
      mode = 'corrupt';
      await expect(loadLocalSnapshot()).rejects.toThrow(
        '端末内の記録データが破損しているため読み込めませんでした。',
      );
      expect(putCalls).toBe(0);
    } finally {
      resetLocalSnapshotMemoryCache();
      errorSpy.mockRestore();
      if (originalIdb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIdb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
    }
  });

  test('IndexedDB の書き込みトランザクション中断（onabort）で reject する', async () => {
    const originalIdb = Object.getOwnPropertyDescriptor(
      globalThis,
      'indexedDB',
    );
    const errorSpy = spyOn(console, 'error').mockImplementation(
      () => undefined,
    );

    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          const fakeDb = {
            objectStoreNames: { contains: () => true },
            createObjectStore: () => undefined,
            close: () => undefined,
            transaction: () => {
              const tx: Record<string, unknown> = {
                error: new Error('tx aborted'),
                objectStore: () => ({
                  put: () => {
                    queueMicrotask(() => {
                      (tx.onabort as (() => void) | undefined)?.();
                    });
                  },
                }),
              };

              return tx;
            },
          };
          const request: Record<string, unknown> = { result: fakeDb };

          queueMicrotask(() => {
            (request.onsuccess as (() => void) | undefined)?.();
          });

          return request;
        },
      },
    });

    try {
      resetLocalSnapshotMemoryCache();
      await expect(
        saveLocalSnapshot({ revision: 2, state: emptyState() }),
      ).rejects.toThrow('tx aborted');
      expect(errorSpy).toHaveBeenCalled();
    } finally {
      resetLocalSnapshotMemoryCache();
      errorSpy.mockRestore();
      if (originalIdb) {
        Object.defineProperty(globalThis, 'indexedDB', originalIdb);
      } else {
        Reflect.deleteProperty(globalThis, 'indexedDB');
      }
    }
  });
});

describe('platformTransport 例外安全性の回帰テスト', () => {
  test('ネイティブ HTTP の 2xx 不正 JSON 文字列を {} に握りつぶさず SyntaxError を送出する', async () => {
    const nativeSpy = spyOn(Capacitor, 'isNativePlatform').mockReturnValue(
      true,
    );
    const originalFetch = globalThis.fetch;

    globalThis.fetch = Object.assign(
      async () =>
        new Response('<html>not-json</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        }),
      { preconnect: originalFetch.preconnect },
    );

    try {
      await expect(
        requestServerJson('https://example.com', API_PATHS.bootstrap),
      ).rejects.toThrow(SyntaxError);
    } finally {
      nativeSpy.mockRestore();
      globalThis.fetch = originalFetch;
    }
  });

  test('ネイティブ HTTP の非 2xx 非 JSON 応答は既定メッセージの ApiError を送出する', async () => {
    const nativeSpy = spyOn(Capacitor, 'isNativePlatform').mockReturnValue(
      true,
    );
    const originalFetch = globalThis.fetch;

    globalThis.fetch = Object.assign(
      async () =>
        new Response('<html>Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
      { preconnect: originalFetch.preconnect },
    );

    try {
      await expect(
        requestServerJson('https://example.com', API_PATHS.bootstrap),
      ).rejects.toThrow(ApiError);
    } finally {
      nativeSpy.mockRestore();
      globalThis.fetch = originalFetch;
    }
  });

  test('testServerConnection は 200 非 JSON 応答時にサーバー応答不一致メッセージを返す', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = Object.assign(
      async () =>
        new Response('<html>portal</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
      { preconnect: originalFetch.preconnect },
    );

    try {
      const result = await testServerConnection('https://example.com');

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).toBe(
          'Workout Log サーバーの応答ではありません。URLを確認してください。',
        );
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('connectionConfig 例外安全性の回帰テスト', () => {
  test('保存失敗時は例外を送出し、読み込み破損時は警告を記録して正常保存で解消する', () => {
    const backing = new Map<string, string>();
    const originalStorage = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const errorSpy = spyOn(console, 'error').mockImplementation(
      () => undefined,
    );
    let failSetItem = false;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return backing.size;
        },
        key: (index: number) => [...backing.keys()][index] ?? null,
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => {
          if (failSetItem) {
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }

          backing.set(key, value);
        },
        removeItem: (key: string) => backing.delete(key),
      },
    });

    try {
      resetConnectionConfigCache();
      backing.set('workout-log-connection-config:v1', '{broken-json');

      const fallback = readStoredConnectionConfig();

      expect(fallback).toEqual({ mode: 'local', serverUrl: '' });
      expect(getConnectionConfigWarning()).not.toBe('');
      expect(errorSpy).toHaveBeenCalled();

      failSetItem = true;
      expect(() =>
        writeConnectionConfig({
          mode: 'server',
          serverUrl: 'https://gym.example.ts.net:8443',
        }),
      ).toThrow('保存先設定を端末に保存できませんでした。');

      failSetItem = false;
      const saved = writeConnectionConfig({
        mode: 'server',
        serverUrl: 'https://gym.example.ts.net:8443/',
      });

      expect(saved).toEqual({
        mode: 'server',
        serverUrl: 'https://gym.example.ts.net:8443',
      });
      expect(getConnectionConfigWarning()).toBe('');
    } finally {
      resetConnectionConfigCache();
      errorSpy.mockRestore();
      if (originalStorage) {
        Object.defineProperty(globalThis, 'localStorage', originalStorage);
      } else {
        Reflect.deleteProperty(globalThis, 'localStorage');
      }
    }
  });
});
