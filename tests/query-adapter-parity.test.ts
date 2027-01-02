import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../backend/db/store.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { DateRange } from '../backend/domain/values/DateRange.js';
import { LocalDate } from '../backend/domain/values/LocalDate.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { YearMonth } from '../backend/domain/values/YearMonth.js';
import { AnalyticsService } from '../backend/services/analytics.js';
import { createLocalApiEngine } from '../frontend/src/lib/inMemoryApiEngine.js';
import {
  buildHistoryPage,
  buildHomeOverview,
  buildRecordDay,
} from '../frontend/src/lib/localQueries.js';
import { API_PATHS } from '../shared/apiPaths.js';
import type {
  AnalyticsExerciseDetailData,
  AnalyticsOverviewData,
  AnalyticsSummaryRow,
  AppState,
  BootstrapData,
  WorkoutCalendarData,
} from '../shared/schemas.js';
import type { ConflictPayload } from '../frontend/src/lib/apiErrors.js';
import { emptyState } from '../shared/state.js';

type ExerciseContextResult = ReturnType<Store['exerciseContext']>;

function buildParityFixture(): AppState {
  const state = emptyState();
  const ts = '2026-11-10T09:00:00.000Z';
  const benchId = '11111111-1111-4111-8111-111111111111';
  const rowId = '22222222-2222-4222-8222-222222222222';
  const runId = '33333333-3333-4333-8333-333333333333';

  state.exercises.push(
    {
      id: benchId,
      name: 'ベンチプレス',
      muscle_group: '胸',
      equipment: 'barbell',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: true,
      is_archived: false,
      setting_note: 'セーフティ4',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: rowId,
      name: 'ダンベルロウ',
      muscle_group: '背中',
      equipment: 'dumbbell',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
      setting_note: '',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: runId,
      name: 'ランニング',
      muscle_group: '有酸素',
      equipment: 'cardio',
      tracking_type: 'cardio',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
      setting_note: '',
      created_at: ts,
      updated_at: ts,
    },
  );

  // Day 1 (2026-11-05): bench completed + empty un-input set + row incomplete
  const w1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const l1Bench = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  const l1Row = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

  // Day 2 (2026-11-08): cardio completed
  const w2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const l2Run = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';

  // Day 3 (2026-11-12, future relative to today=2026-11-10): bench completed
  const w3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  const l3Bench = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4';

  state.workouts.push(
    {
      id: w1,
      local_date: '2026-11-05',
      notes: '肩の調子よし',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: w2,
      local_date: '2026-11-08',
      notes: 'ジョグ',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: w3,
      local_date: '2026-11-12',
      notes: '予定',
      created_at: ts,
      updated_at: ts,
    },
  );

  state.workout_exercises.push(
    {
      id: l1Bench,
      session_id: w1,
      exercise_id: benchId,
      order_index: 0,
      rest_seconds: 180,
      notes: 'ナロー',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: l1Row,
      session_id: w1,
      exercise_id: rowId,
      order_index: 1,
      rest_seconds: 120,
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: l2Run,
      session_id: w2,
      exercise_id: runId,
      order_index: 0,
      rest_seconds: 60,
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: l3Bench,
      session_id: w3,
      exercise_id: benchId,
      order_index: 0,
      rest_seconds: 180,
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
  );

  state.sets.push(
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
      workout_exercise_id: l1Bench,
      set_index: 0,
      weight_kg: 80,
      reps: 8,
      assistance_kg: null,
      rir: 2,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: 'ベルト着用',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
      workout_exercise_id: l1Bench,
      set_index: 1,
      weight_kg: null,
      reps: null,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: false,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3',
      workout_exercise_id: l1Row,
      set_index: 0,
      weight_kg: 24,
      reps: null,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: false,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4',
      workout_exercise_id: l2Run,
      set_index: 0,
      weight_kg: null,
      reps: null,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: 1200,
      distance_km: 3,
      incline_value: 2,
      incline_unit: '%',
      notes: '公園コース',
      created_at: ts,
      updated_at: ts,
    },
    {
      id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5',
      workout_exercise_id: l3Bench,
      set_index: 0,
      weight_kg: 90,
      reps: 5,
      assistance_kg: null,
      rir: 1,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: null,
      distance_km: null,
      incline_value: null,
      incline_unit: '%',
      notes: '',
      created_at: ts,
      updated_at: ts,
    },
  );

  return state;
}

test('SQLite アダプタとローカルアダプタが全スコープ取得・分析・競合検査エンドポイントで同一契約を満たす', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-log-parity-'));
  const store = new Store(join(folder, 'parity.db'));

  try {
    const state = buildParityFixture();
    const rev = store.replaceBackupState(
      ValidatedAppState.fromRaw(state),
      Revision.INITIAL,
    ).value;
    const snapshot = { revision: rev, state };
    const analyticsService = new AnalyticsService(store);
    const engine = createLocalApiEngine({
      load: () => snapshot,
      save: () => undefined,
      unsupportedPushMessage: 'unsupported',
    });
    const benchId = '11111111-1111-4111-8111-111111111111';
    const rowId = '22222222-2222-4222-8222-222222222222';
    const runId = '33333333-3333-4333-8333-333333333333';

    // 0. bootstrap: マスタ・設定・revision の一致
    const sqlBootstrap = store.bootstrap();
    const localBootstrap = await engine.transport.request<BootstrapData>(
      API_PATHS.bootstrap,
    );

    assert.equal(localBootstrap.revision, sqlBootstrap.revision);
    assert.deepEqual(localBootstrap.exercises, sqlBootstrap.exercises);
    assert.deepEqual(
      localBootstrap.workout_templates,
      sqlBootstrap.workout_templates,
    );
    assert.deepEqual(
      localBootstrap.template_exercises,
      sqlBootstrap.template_exercises,
    );
    assert.deepEqual(localBootstrap.settings, sqlBootstrap.settings);

    // 1. homeOverview: 未来日を recent や muscleLastUsed に含めない
    const sqlHome = store.homeOverview(
      new LocalDate('2026-11-10'),
      new YearMonth('2026-11'),
    );
    const localHome = buildHomeOverview(snapshot, '2026-11-10', '2026-11');

    assert.deepEqual(localHome, sqlHome);

    // 2. recordDay: lastUsed が完了セットかつ date 以下に限定される
    const sqlRecord = store.recordDay(new LocalDate('2026-11-10'));
    const localRecord = buildRecordDay(snapshot, '2026-11-10');

    assert.deepEqual(localRecord.lastUsed, sqlRecord.lastUsed);
    assert.equal(rowId in localRecord.lastUsed, false);

    // 3. workoutCalendar: 指定月の記録日一覧・完了フラグの一致
    const sqlCalendar = store.workoutCalendar(new YearMonth('2026-11'));
    const localCalendar = await engine.transport.request<WorkoutCalendarData>(
      `${API_PATHS.workoutCalendar}?month=2026-11`,
    );

    assert.deepEqual(localCalendar, sqlCalendar);

    // 4. exerciseContext: 指定日以前の前回記録・ベスト情報の一致
    for (const exerciseId of [benchId, rowId, runId]) {
      const sqlContext = store.exerciseContext(
        new LocalDate('2026-11-10'),
        exerciseId,
      );
      const localContext =
        await engine.transport.request<ExerciseContextResult>(
          `${API_PATHS.exerciseContext}?date=2026-11-10&exercise_id=${exerciseId}`,
        );

      assert.deepEqual(localContext, sqlContext);
    }

    // 5. historyPage: フィルタ付き・0件メモ検索・空セット除外・previousByLink・ページネーション境界のパリティ
    const queries: Array<
      [
        Record<string, string>,
        {
          query?: string;
          exercise_id?: string;
          completion?: string;
          cursor?: LocalDate;
          until_date?: LocalDate;
          limit?: number;
        },
      ]
    > = [
      [{}, {}],
      [{ q: '肩 ベルト' }, { query: '肩 ベルト' }],
      [{ q: '一致しない語' }, { query: '一致しない語' }],
      [{ exercise_id: benchId }, { exercise_id: benchId }],
      [{ completion: 'completed' }, { completion: 'completed' }],
      [{ completion: 'incomplete' }, { completion: 'incomplete' }],
      [{ limit: '1' }, { limit: 1 }],
      [{ limit: '0' }, { limit: 0 }],
      [{ limit: '-5' }, { limit: -5 }],
      [{ limit: '500' }, { limit: 500 }],
      [
        { limit: '1', cursor: '2026-11-10' },
        { limit: 1, cursor: new LocalDate('2026-11-10') },
      ],
      [
        { limit: '1', until_date: '2026-11-05' },
        { limit: 1, until_date: new LocalDate('2026-11-05') },
      ],
    ];

    for (const [params, sqlOpts] of queries) {
      const sqlPage = store.historyPage(sqlOpts);
      const localPage = buildHistoryPage(snapshot, new URLSearchParams(params));

      assert.equal(localPage.totalRecordedDays, sqlPage.totalRecordedDays);
      assert.deepEqual(localPage.dates, sqlPage.dates);
      assert.equal(localPage.nextCursor, sqlPage.nextCursor);
      assert.deepEqual(
        localPage.workout_exercises.map((row) => row.id).sort(),
        sqlPage.workout_exercises.map((row) => row.id).sort(),
      );
      assert.deepEqual(
        localPage.sets.map((row) => row.id).sort(),
        sqlPage.sets.map((row) => row.id).sort(),
      );
      assert.deepEqual(localPage.previousByLink, sqlPage.previousByLink);
    }

    // 6. analyticsSummary: 期間・部位・種目・完了状態フィルタの一致
    const summaryCases: Array<
      [
        string,
        {
          exercise_id?: string;
          start?: string;
          end?: string;
          muscle?: string;
          completion?: 'all' | 'completed' | 'incomplete';
        },
      ]
    > = [
      ['', {}],
      [`?exercise_id=${benchId}`, { exercise_id: benchId }],
      [
        '?start=2026-11-05&end=2026-11-10',
        { start: '2026-11-05', end: '2026-11-10' },
      ],
      [
        '?muscle=胸&completion=completed',
        { muscle: '胸', completion: 'completed' },
      ],
      ['?completion=incomplete', { completion: 'incomplete' }],
    ];

    for (const [queryString, opts] of summaryCases) {
      const sqlSummary = store.analyticsSummary({
        exercise_id: opts.exercise_id,
        range: DateRange.fromRaw({ start: opts.start, end: opts.end }),
        muscle: opts.muscle,
        completion: opts.completion,
      });
      const localSummary = await engine.transport.request<
        AnalyticsSummaryRow[]
      >(`${API_PATHS.analyticsSummary}${queryString}`);

      assert.deepEqual(localSummary, sqlSummary);
    }

    // 7. analyticsOverview: 期間・部位絞り込みの一致
    const overviewCases: Array<
      [string, { start?: string; end?: string; muscle?: string }]
    > = [
      ['', {}],
      [
        '?start=2026-11-05&end=2026-11-10',
        { start: '2026-11-05', end: '2026-11-10' },
      ],
      ['?muscle=胸', { muscle: '胸' }],
    ];

    for (const [queryString, opts] of overviewCases) {
      const sqlOverview = analyticsService.overview({
        range: DateRange.fromRaw({ start: opts.start, end: opts.end }),
        muscle: opts.muscle,
      });
      const localOverview =
        await engine.transport.request<AnalyticsOverviewData>(
          `${API_PATHS.analyticsOverview}${queryString}`,
        );

      assert.deepEqual(localOverview, sqlOverview);
    }

    // 8. analyticsExerciseDetail: 重量種目・未完了種目・有酸素種目の詳細一致
    for (const exerciseId of [benchId, rowId, runId]) {
      const sqlDetail = analyticsService.exerciseDetail(exerciseId);
      const localDetail =
        await engine.transport.request<AnalyticsExerciseDetailData>(
          `${API_PATHS.analyticsExerciseDetail}?exercise_id=${exerciseId}`,
        );

      assert.deepEqual(localDetail, sqlDetail);
    }

    // 9. mutations/inspect: 競合検査スナップショットの一致
    const scope = {
      exercises: [benchId],
      workouts: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'],
      dates: ['2026-11-08'],
      workout_exercises: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'],
      sets: ['cccccccc-cccc-4ccc-8ccc-ccccccccccc1'],
      workout_templates: [],
      template_exercises: [],
      settings: [],
    };
    const sqlInspect = store.inspectScope(scope);
    const localInspect = await engine.transport.request<ConflictPayload>(
      API_PATHS.mutationsInspect,
      scope,
    );

    assert.equal(localInspect.revision, sqlInspect.revision);
    assert.deepEqual(
      localInspect.current.exercises.map((item) => item.id).sort(),
      sqlInspect.current.exercises.map((item) => item.id).sort(),
    );
    assert.deepEqual(
      localInspect.current.workouts.map((item) => item.id).sort(),
      sqlInspect.current.workouts.map((item) => item.id).sort(),
    );
    assert.deepEqual(
      localInspect.current.workout_exercises.map((item) => item.id).sort(),
      sqlInspect.current.workout_exercises.map((item) => item.id).sort(),
    );
    assert.deepEqual(
      localInspect.current.sets.map((item) => item.id).sort(),
      sqlInspect.current.sets.map((item) => item.id).sort(),
    );
    assert.deepEqual(
      localInspect.current.settings,
      sqlInspect.current.settings,
    );

    // 10. mutations: 冪等リトライ・同日衝突409・種目特性変更時の完了再計算カスケードの一致
    const emptyPatch = {
      exercises: [],
      workouts: [],
      workout_exercises: [],
      sets: [],
      workout_templates: [],
      template_exercises: [],
      settings: {},
    };
    const benchExercise = snapshot.state.exercises.find(
      (item) => item.id === benchId,
    )!;
    const updatedBench = {
      ...benchExercise,
      equipment: 'machine' as const,
      uses_assistance: true,
    };
    const traitPatch = {
      mutation_id: '11111111-1111-4111-8111-111111111101',
      before: { ...emptyPatch, exercises: [benchExercise] },
      after: { ...emptyPatch, exercises: [updatedBench] },
    };
    const sqlTraitRevision = store.applyMutations(
      traitPatch,
      '別の変更と競合しました。',
    ).value;
    const localTraitResult = await engine.transport.request<{
      revision: number;
    }>(API_PATHS.mutations, traitPatch);

    assert.equal(localTraitResult.revision, sqlTraitRevision);
    const localTraitRetry = await engine.transport.request<{
      revision: number;
    }>(API_PATHS.mutations, traitPatch);

    assert.equal(localTraitRetry.revision, sqlTraitRevision);
    assert.deepEqual(
      (
        await engine.transport.request<typeof localRecord>(
          `${API_PATHS.recordDay}?date=2026-11-08`,
        )
      ).sets.map((s) => ({ id: s.id, is_completed: s.is_completed })),
      store
        .recordDay(new LocalDate('2026-11-08'))
        .sets.map((s) => ({ id: s.id, is_completed: s.is_completed })),
    );

    const existingWorkout = snapshot.state.workouts.find(
      (item) => item.local_date === '2026-11-08',
    )!;
    const collisionPatch = {
      mutation_id: '11111111-1111-4111-8111-111111111102',
      before: emptyPatch,
      after: {
        ...emptyPatch,
        workouts: [
          {
            ...existingWorkout,
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa99',
          },
        ],
      },
    };
    let sqlCollisionStatus = 0;

    try {
      store.applyMutations(collisionPatch, '別の変更と競合しました。');
    } catch (error) {
      sqlCollisionStatus =
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'CONFLICT'
          ? 409
          : 0;
    }

    assert.equal(sqlCollisionStatus, 409);
    await assert.rejects(
      () => engine.transport.request(API_PATHS.mutations, collisionPatch),
      (error: unknown) =>
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 409,
    );
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
