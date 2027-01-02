import { describe, expect, test } from 'bun:test';
import { API_PATHS } from '../shared/apiPaths';
import { localDate } from '../shared/domain';
import { emptyState } from '../shared/state';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AnalyticsSummaryRow,
  BackupImportResult,
  BootstrapData,
  HistoryPageData,
  HomeOverviewData,
  RecordDayData,
} from '../shared/schemas';
import {
  demoTransport,
  resetDemoData,
} from '../frontend/src/lib/demoTransport';
import { ApiError } from '../frontend/src/lib/apiErrors';

describe('demoTransport', () => {
  test('初期サンプルデータでホーム・記録・履歴・分析が応答する', async () => {
    resetDemoData();
    const today = localDate();
    const month = today.slice(0, 7);

    const bootstrap = await demoTransport.request<BootstrapData>(
      API_PATHS.bootstrap,
    );

    expect(bootstrap.revision).toBe(1);
    expect(bootstrap.exercises.length).toBeGreaterThanOrEqual(4);

    const notModified = await demoTransport.getIfModified<BootstrapData>(
      API_PATHS.bootstrap,
      `"${bootstrap.revision}"`,
    );

    expect(notModified).toBeUndefined();

    const latest = await demoTransport.getIfModified<BootstrapData>(
      API_PATHS.bootstrap,
      '"0"',
    );

    expect(latest?.revision).toBe(bootstrap.revision);

    const home = await demoTransport.request<HomeOverviewData>(
      `${API_PATHS.home}?today=${today}&month=${month}`,
    );

    expect(home.today?.completed).toBe(7);
    expect(home.week.length).toBe(7);
    expect(home.completedDaysCount).toBe(5);

    const recordDay = await demoTransport.request<RecordDayData>(
      `${API_PATHS.recordDay}?date=${today}`,
    );

    expect(recordDay.workout?.local_date).toBe(today);
    expect(recordDay.previous.length).toBeGreaterThan(0);

    const history = await demoTransport.request<HistoryPageData>(
      API_PATHS.history,
    );

    expect(history.totalRecordedDays).toBe(5);
    expect(Object.keys(history.previousByLink).length).toBeGreaterThan(0);

    const summary =
      await demoTransport.request<AnalyticsSummaryRow[]>('analytics/summary');

    expect(summary.length).toBe(5);

    const overview = await demoTransport.request<AnalyticsOverviewData>(
      API_PATHS.analyticsOverview,
    );

    expect(overview.daily.length).toBe(5);
    expect(overview.muscles.length).toBeGreaterThanOrEqual(3);
    expect(overview.active_exercises.length).toBe(4);

    const detail = await demoTransport.request<AnalyticsExerciseDetailData>(
      `${API_PATHS.analyticsExerciseDetail}?exercise_id=${bootstrap.exercises[0].id}`,
    );

    expect(detail.exercise_id).toBe(bootstrap.exercises[0].id);
    expect(detail.sessions.length).toBeGreaterThan(0);
  });

  test('差分保存・冪等再送・バックアップ書き出しと復元が動作し分析用JSON復元を拒否する', async () => {
    resetDemoData();
    const today = localDate();
    const recordDay = await demoTransport.request<RecordDayData>(
      `${API_PATHS.recordDay}?date=${today}`,
    );
    const workout = recordDay.workout!;
    const updatedWorkout = { ...workout, notes: 'デモ更新メモ' };
    const before = { ...emptyState(), workouts: [workout] };
    const after = { ...emptyState(), workouts: [updatedWorkout] };

    const first = await demoTransport.request<{ revision: number }>(
      API_PATHS.mutations,
      { mutation_id: 'demo-mut-1', before, after },
    );

    expect(first.revision).toBe(2);

    const retry = await demoTransport.request<{ revision: number }>(
      API_PATHS.mutations,
      { mutation_id: 'demo-mut-1', before, after },
    );

    expect(retry.revision).toBe(2);

    const backupJson = await demoTransport.exportJson('backup', {});
    const backup = JSON.parse(backupJson) as unknown;
    const preview = await demoTransport.request<BackupImportResult>(
      API_PATHS.importBackup,
      { backup, confirm: false, revision: first.revision },
    );

    expect(preview.counts.workouts).toBe(5);

    const restored = await demoTransport.request<BackupImportResult>(
      API_PATHS.importBackup,
      { backup, confirm: true, revision: preview.revision },
    );

    expect(restored.revision).toBe(3);

    const analysisJson = await demoTransport.exportJson('analysis', {});
    const analysis = JSON.parse(analysisJson) as unknown;

    await expect(
      demoTransport.request<BackupImportResult>(API_PATHS.importBackup, {
        backup: analysis,
        confirm: false,
        revision: restored.revision,
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });
});
