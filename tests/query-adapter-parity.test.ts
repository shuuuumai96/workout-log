import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../backend/db/store.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { LocalDate } from '../backend/domain/values/LocalDate.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { YearMonth } from '../backend/domain/values/YearMonth.js';
import {
  buildHistoryPage,
  buildHomeOverview,
  buildRecordDay,
} from '../frontend/src/lib/localQueries.js';
import type { AppState } from '../shared/schemas.js';
import { emptyState } from '../shared/state.js';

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

test('SQLite アダプタとローカルアダプタが homeOverview / recordDay / historyPage で同一契約を満たす', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-log-parity-'));
  const store = new Store(join(folder, 'parity.db'));

  try {
    const state = buildParityFixture();
    const rev = store.replaceBackupState(
      ValidatedAppState.fromRaw(state),
      Revision.INITIAL,
    ).value;
    const snapshot = { revision: rev, state };

    // 1. homeOverview: 未来日を recent や muscleLastUsed に含めない
    const sqlHome = store.homeOverview(
      new LocalDate('2026-11-10'),
      new YearMonth('2026-11'),
    );
    const localHome = buildHomeOverview(snapshot, '2026-11-10', '2026-11');

    assert.deepEqual(localHome.recent, sqlHome.recent);
    assert.deepEqual(localHome.muscleLastUsed, sqlHome.muscleLastUsed);
    assert.deepEqual(localHome.week, sqlHome.week);
    assert.equal(localHome.completedDaysCount, sqlHome.completedDaysCount);
    assert.equal(localHome.today, sqlHome.today);

    // 2. recordDay: lastUsed が完了セットかつ date 以下に限定される
    const sqlRecord = store.recordDay(new LocalDate('2026-11-10'));
    const localRecord = buildRecordDay(snapshot, '2026-11-10');

    assert.deepEqual(localRecord.lastUsed, sqlRecord.lastUsed);
    assert.equal(
      '22222222-2222-4222-8222-222222222222' in localRecord.lastUsed,
      false,
    );

    // 3. historyPage: フィルタ付き・0件メモ検索・空セット除外のパリティ
    const queries: Array<
      [
        Record<string, string>,
        { query?: string; exercise_id?: string; completion?: string },
      ]
    > = [
      [{}, {}],
      [{ q: '肩 ベルト' }, { query: '肩 ベルト' }],
      [{ q: '一致しない語' }, { query: '一致しない語' }],
      [
        { exercise_id: '11111111-1111-4111-8111-111111111111' },
        { exercise_id: '11111111-1111-4111-8111-111111111111' },
      ],
      [{ completion: 'completed' }, { completion: 'completed' }],
      [{ completion: 'incomplete' }, { completion: 'incomplete' }],
    ];

    for (const [params, sqlOpts] of queries) {
      const sqlPage = store.historyPage(sqlOpts);
      const localPage = buildHistoryPage(snapshot, new URLSearchParams(params));

      assert.equal(localPage.totalRecordedDays, sqlPage.totalRecordedDays);
      assert.deepEqual(localPage.dates, sqlPage.dates);
      assert.deepEqual(
        localPage.workout_exercises.map((row) => row.id).sort(),
        sqlPage.workout_exercises.map((row) => row.id).sort(),
      );
      assert.deepEqual(
        localPage.sets.map((row) => row.id).sort(),
        sqlPage.sets.map((row) => row.id).sort(),
      );
    }
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
