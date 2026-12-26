import { describe, expect, test } from 'bun:test';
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
  normalizeServerUrl,
} from '../frontend/src/lib/connectionConfig';
import {
  exportLocalJson,
  localTransport,
  resetLocalTransportCache,
} from '../frontend/src/lib/localTransport';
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
