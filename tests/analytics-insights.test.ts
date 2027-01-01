import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../backend/db/store.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { AnalyticsService } from '../backend/services/analytics.js';
import {
  buildAnalyticsOverview,
  buildExerciseAnalyticsDetail,
} from '../shared/analytics.js';
import { emptyState } from '../shared/state.js';
import {
  buildExerciseChartPoints,
  buildOverviewBuckets,
  buildPersonalRecords,
  computeOverviewBucketAverage,
  metricsForExercise,
  summarizeExerciseProgress,
} from '../frontend/src/features/history/analyticsModel.js';
import {
  buildMonotoneLinePath,
  computeNiceAxis,
} from '../frontend/src/features/history/HistoryChart.js';

function createMixedTrainingState() {
  const state = emptyState();
  const timestamp = '2026-11-01T00:00:00.000Z';
  const meta = () => ({
    id: crypto.randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });

  const bench = {
    ...meta(),
    name: 'ベンチプレス',
    muscle_group: '胸',
    equipment: 'barbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: true,
    is_archived: false,
    setting_note: '',
  };
  const pullup = {
    ...meta(),
    name: '懸垂',
    muscle_group: '背中',
    equipment: 'bodyweight' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const assistedDip = {
    ...meta(),
    name: 'アシストディップス',
    muscle_group: '胸',
    equipment: 'assisted' as const,
    tracking_type: 'strength' as const,
    uses_assistance: true,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const run = {
    ...meta(),
    name: 'ランニング',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };

  state.exercises.push(bench, pullup, assistedDip, run);

  const day1 = { ...meta(), local_date: '2026-11-02', notes: '' };
  const day2 = { ...meta(), local_date: '2026-11-09', notes: '' };

  state.workouts.push(day1, day2);

  const linkBench1 = {
    ...meta(),
    session_id: day1.id,
    exercise_id: bench.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };
  const linkPull1 = {
    ...meta(),
    session_id: day1.id,
    exercise_id: pullup.id,
    order_index: 1,
    rest_seconds: 180,
    notes: '',
  };
  const linkAssist2 = {
    ...meta(),
    session_id: day2.id,
    exercise_id: assistedDip.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };
  const linkBench2 = {
    ...meta(),
    session_id: day2.id,
    exercise_id: bench.id,
    order_index: 1,
    rest_seconds: 180,
    notes: '',
  };
  const linkRun2 = {
    ...meta(),
    session_id: day2.id,
    exercise_id: run.id,
    order_index: 2,
    rest_seconds: 180,
    notes: '',
  };

  state.workout_exercises.push(
    linkBench1,
    linkPull1,
    linkAssist2,
    linkBench2,
    linkRun2,
  );

  const baseSet = {
    weight_kg: null,
    reps: null,
    assistance_kg: null,
    rir: null,
    set_type: 'normal' as const,
    is_completed: true,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: '%' as const,
    notes: '',
  };

  state.sets.push(
    // ウォームアップ（集計から除外されるべき）
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkBench1.id,
      set_index: 0,
      weight_kg: 30,
      reps: 10,
      set_type: 'warmup',
    },
    // ベンチ Day1: 50kg x 8 (1RM = 60.0)
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkBench1.id,
      set_index: 1,
      weight_kg: 50,
      reps: 8,
      rir: 2,
    },
    // 未完了セット（除外されるべき）
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkBench1.id,
      set_index: 2,
      weight_kg: 55,
      reps: null,
      is_completed: false,
    },
    // 懸垂 Day1: 自重12回（重量集計には加算されない）
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkPull1.id,
      set_index: 0,
      reps: 12,
    },
    // アシストディップス Day2: 補助15kg x 10回
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkAssist2.id,
      set_index: 0,
      assistance_kg: 15,
      reps: 10,
    },
    // ベンチ Day2: 60kg x 3 (最大重量60, 1RM=64.5) と 52.5kg x 10 (1RM=65.625)
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkBench2.id,
      set_index: 0,
      weight_kg: 60,
      reps: 3,
    },
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkBench2.id,
      set_index: 1,
      weight_kg: 52.5,
      reps: 10,
    },
    // ランニング Day2: 5km / 25分 (1500秒)
    {
      ...meta(),
      ...baseSet,
      workout_exercise_id: linkRun2.id,
      set_index: 0,
      distance_km: 5,
      duration_seconds: 1500,
    },
  );

  return { state, bench, pullup, assistedDip, run };
}

test('SQLiteと共有集計ロジックで全体概況・部位バランス・種目詳細が完全一致する', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-analytics-'));
  const store = new Store(join(folder, 'analytics.db'));
  const analytics = new AnalyticsService(store);

  try {
    const { state, bench, pullup, assistedDip, run } =
      createMixedTrainingState();

    store.replaceBackupState(
      ValidatedAppState.fromRaw(state),
      store.revision(),
    );
    const revision = store.revision().value;

    const storeOverview = store.analyticsOverview({});
    const pureOverview = buildAnalyticsOverview(state, revision, {});

    assert.deepEqual(storeOverview, pureOverview);
    assert.equal(storeOverview.daily.length, 2);
    // Day1: ベンチ 50*8=400kg (1セット) + 懸垂 (1セット) -> 合計2セット、筋力2、有酸素0
    assert.equal(storeOverview.daily[0]?.sets, 2);
    assert.equal(storeOverview.daily[0]?.strength_sets, 2);
    assert.equal(storeOverview.daily[0]?.cardio_sets, 0);
    assert.equal(storeOverview.daily[0]?.volume, 400);
    // Day2: アシスト(1) + ベンチ(2: 180+525=705kg) + ラン(1) -> 合計4セット、筋力3、有酸素1
    assert.equal(storeOverview.daily[1]?.sets, 4);
    assert.equal(storeOverview.daily[1]?.volume, 705);
    assert.equal(storeOverview.daily[1]?.distance_km, 5);
    assert.equal(storeOverview.daily[1]?.duration_seconds, 1500);

    // 部位フィルタ指定時もmusclesには期間全体の部位バランスが残る
    const chestOverview = store.analyticsOverview({ muscle: '胸' });
    const pureChestOverview = buildAnalyticsOverview(state, revision, {
      muscle: '胸',
    });

    assert.deepEqual(chestOverview, pureChestOverview);
    assert.equal(chestOverview.muscles.length, 3);
    assert.equal(chestOverview.exercises.length, 2);

    // 種目別詳細（最大重量セットと最高1RMセットが異なるケースを含む）
    for (const target of [bench, pullup, assistedDip, run]) {
      const fromService = analytics.exerciseDetail(target.id);
      const fromPure = buildExerciseAnalyticsDetail(state, revision, target.id);

      assert.deepEqual(fromService, fromPure);
    }

    const benchDetail = analytics.exerciseDetail(bench.id);

    assert.equal(benchDetail.sessions.length, 2);
    assert.equal(benchDetail.sessions[1]?.max_weight, 60);
    assert.equal(benchDetail.sessions[1]?.best_weight_set?.weight_kg, 60);
    assert.equal(benchDetail.sessions[1]?.best_weight_set?.reps, 3);
    assert.equal(benchDetail.sessions[1]?.estimated_1rm, 65.625);
    assert.equal(benchDetail.sessions[1]?.best_1rm_set?.weight_kg, 52.5);
    assert.equal(benchDetail.sessions[1]?.best_1rm_set?.reps, 10);
  } finally {
    store.close();
    rmSync(folder, { recursive: true });
  }
});

test('期間バケット・種目別指標フィルタ・自己ベスト算出が種目区分ごとに正しく動作する', () => {
  const { state, bench, pullup, assistedDip, run } = createMixedTrainingState();
  const overview = buildAnalyticsOverview(state, 1, {});

  const monthly = buildOverviewBuckets(overview.daily, '1m', '2026-11-15');
  const quarterly = buildOverviewBuckets(overview.daily, '3m', '2026-11-15');
  const yearly = buildOverviewBuckets(overview.daily, '1y', '2026-11-15');

  assert.equal(monthly.granularity, 'day');
  assert.equal(monthly.buckets.length, 30);
  assert.equal(quarterly.granularity, 'week');
  assert.equal(yearly.granularity, 'month');

  const benchDetail = buildExerciseAnalyticsDetail(state, 1, bench.id);
  const pullupDetail = buildExerciseAnalyticsDetail(state, 1, pullup.id);
  const assistDetail = buildExerciseAnalyticsDetail(state, 1, assistedDip.id);
  const runDetail = buildExerciseAnalyticsDetail(state, 1, run.id);

  assert.deepEqual(
    metricsForExercise(bench, benchDetail.sessions).map((m) => m.key),
    ['estimated_1rm', 'max_weight', 'volume'],
  );
  assert.deepEqual(
    metricsForExercise(pullup, pullupDetail.sessions).map((m) => m.key),
    ['max_reps', 'reps', 'sets'],
  );
  assert.deepEqual(
    metricsForExercise(assistedDip, assistDetail.sessions).map((m) => m.key),
    ['max_reps', 'min_assistance_kg', 'reps'],
  );
  assert.deepEqual(
    metricsForExercise(run, runDetail.sessions).map((m) => m.key),
    ['duration_minutes', 'distance_km', 'pace'],
  );

  const benchPrs = buildPersonalRecords(bench, benchDetail.sessions);

  assert.equal(benchPrs[0]?.label, '過去最高重量');
  assert.equal(benchPrs[0]?.value, '60');
  assert.equal(benchPrs[1]?.label, '最高推定1RM');
  assert.equal(benchPrs[1]?.value, '65.6');

  const pacePoints = buildExerciseChartPoints(run, runDetail.sessions, 'pace');

  assert.equal(pacePoints.length, 1);
  assert.equal(pacePoints[0]?.formattedValue, '5分00秒');
  assert.equal(pacePoints[0]?.unit, '/km');

  const avgSets = computeOverviewBucketAverage(monthly.buckets, 'sets');

  assert.ok(avgSets !== null && avgSets > 0);
  assert.equal(computeOverviewBucketAverage([], 'sets'), null);

  const bench1rmPoints = buildExerciseChartPoints(
    bench,
    benchDetail.sessions,
    'estimated_1rm',
  );
  const benchProgress = summarizeExerciseProgress(
    bench1rmPoints,
    'estimated_1rm',
    'kg',
  );

  assert.equal(benchProgress.latestPoint?.date, '2026-11-09');
  assert.equal(benchProgress.bestPoint?.date, '2026-11-09');
  assert.equal(benchProgress.progressDelta?.improved, true);
});

test('器具と記録方式が食い違う編集済み種目でも SQLite 集計と shared/analytics.ts が一致する', () => {
  const state = emptyState();
  const timestamp = '2026-11-01T00:00:00.000Z';
  const meta = () => ({
    id: crypto.randomUUID(),
    created_at: timestamp,
    updated_at: timestamp,
  });

  // exerciseKind() は tracking_type と uses_assistance を優先するため、どちらも weighted 扱い
  const nonAssistedMachine = {
    ...meta(),
    name: '補助なしディップス',
    muscle_group: '胸',
    equipment: 'assisted' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const strengthOnCardioEquip = {
    ...meta(),
    name: 'スレッドプッシュ',
    muscle_group: '脚',
    equipment: 'cardio' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
  };
  const day = { ...meta(), local_date: '2026-11-05', notes: '' };
  const linkA = {
    ...meta(),
    session_id: day.id,
    exercise_id: nonAssistedMachine.id,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
  };
  const linkB = {
    ...meta(),
    session_id: day.id,
    exercise_id: strengthOnCardioEquip.id,
    order_index: 1,
    rest_seconds: 180,
    notes: '',
  };

  state.exercises.push(nonAssistedMachine, strengthOnCardioEquip);
  state.workouts.push(day);
  state.workout_exercises.push(linkA, linkB);
  state.sets.push(
    {
      ...meta(),
      workout_exercise_id: linkA.id,
      set_index: 1,
      weight_kg: 20,
      reps: 10,
      assistance_kg: null,
      rir: 2,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
    },
    {
      ...meta(),
      workout_exercise_id: linkB.id,
      set_index: 1,
      weight_kg: 50,
      reps: 8,
      assistance_kg: null,
      rir: 1,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
    },
    {
      ...meta(),
      workout_exercise_id: linkB.id,
      set_index: 2,
      weight_kg: 60,
      reps: 5,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: false,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
    },
  );

  const store = new Store(':memory:');
  const analytics = new AnalyticsService(store);

  try {
    const revision = store.replaceBackupState(
      ValidatedAppState.fromRaw(state),
      Revision.INITIAL,
    ).value;

    assert.deepEqual(
      analytics.overview({}),
      buildAnalyticsOverview(state, revision, {}),
    );

    const completedSummary = analytics.summary({ completion: 'completed' });
    const allSummary = analytics.summary({ completion: 'all' });
    const incompleteSummary = analytics.summary({ completion: 'incomplete' });

    assert.equal(completedSummary[0]?.volume, 20 * 10 + 50 * 8);
    assert.equal(completedSummary[0]?.max_weight, 50);
    assert.equal(allSummary[0]?.volume, 20 * 10 + 50 * 8 + 60 * 5);
    assert.equal(allSummary[0]?.max_weight, 60);
    assert.equal(incompleteSummary[0]?.volume, 60 * 5);
    assert.equal(incompleteSummary[0]?.reps, 5);
  } finally {
    store.close();
  }
});

test('ゼロ依存SVGチャートのY軸計算と単調エルミート補間が境界値・極値で破綻しない', () => {
  // 空配列・同値・整数モード・ゼロ基点
  assert.deepEqual(computeNiceAxis([]), { min: 0, max: 1, ticks: [0, 1] });

  const integerAxis = computeNiceAxis([1, 3, 7], {
    forceZeroMin: true,
    integerOnly: true,
  });

  assert.equal(integerAxis.min, 0);
  assert.ok(integerAxis.max >= 7);
  assert.ok(integerAxis.ticks.every((tick) => Number.isInteger(tick)));

  const flatAxis = computeNiceAxis([60, 60, 60], { forceZeroMin: false });

  assert.ok(flatAxis.min < 60 && flatAxis.max > 60);

  // 単調3次ベジェ補間: 0〜2点のエッジケースと複数点での非オーバーシュート確認
  assert.equal(buildMonotoneLinePath([]), '');
  assert.equal(buildMonotoneLinePath([{ x: 10, y: 20 }]), 'M 10.00,20.00');
  assert.equal(
    buildMonotoneLinePath([
      { x: 0, y: 100 },
      { x: 50, y: 20 },
    ]),
    'M 0.00,100.00 L 50.00,20.00',
  );

  // 急激なステップ（0 -> 0 -> 100 -> 100）でも制御点 Y が [0, 100] の範囲外へ飛び出さない
  const stepPath = buildMonotoneLinePath([
    { x: 0, y: 100 },
    { x: 50, y: 100 },
    { x: 100, y: 0 },
    { x: 150, y: 0 },
  ]);
  const ys = [...stepPath.matchAll(/,(-?\d+(?:\.\d+)?)/g)].map((m) =>
    Number(m[1]),
  );

  assert.ok(ys.length > 4);
  assert.ok(ys.every((y) => y >= -0.01 && y <= 100.01));
});
