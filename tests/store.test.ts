import { Database } from 'bun:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CURRENT_LINK_METRICS_VERSION,
  LINK_METRICS_VERSION_META_KEY,
  rebuildLinkMetrics,
} from '../backend/db/migrations.js';
import { Store } from '../backend/db/store.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { LocalDate } from '../backend/domain/values/LocalDate.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { YearMonth } from '../backend/domain/values/YearMonth.js';
import { DomainError } from '../backend/errors.js';
import { API_PATHS } from '../shared/apiPaths.js';
import { POUNDS_PER_KG } from '../shared/domain.js';
import { journalChanges } from '../shared/journalChanges.js';
import type { SetData } from '../shared/schemas.js';
import { emptyState } from '../shared/state.js';
import { createLocalApiEngine } from '../frontend/src/lib/inMemoryApiEngine.js';
import {
  captureWorkoutSessionSnapshot,
  deleteWorkoutSession,
  restoreDeletedWorkoutSession,
} from '../frontend/src/features/record/recordMutations.js';
import {
  captureTemplateSnapshot,
  deleteTemplate,
  restoreDeletedTemplate,
} from '../frontend/src/journal/recordState.js';

test('SQLite永続化、整数保存、参照制約、ロールバック', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-'));
  const path = join(folder, 'workout.db');
  const state = fixture();
  let store = new Store(path);

  try {
    assert.equal(
      store.replaceBackupState(
        ValidatedAppState.fromRaw(state),
        Revision.INITIAL,
      ).value,
      1,
    );
    const storedWeight = store.db
      .query<{ weight_g: number }, []>('SELECT weight_g FROM strength_sets')
      .get();

    assert.equal(storedWeight?.weight_g, 42500);
    store.close();
    store = new Store(path);
    assert.deepEqual(store.readBackupState(), state);
    assert.throws(
      () =>
        store.replaceBackupState(
          ValidatedAppState.fromRaw(state),
          Revision.INITIAL,
        ),
      /別の端末/,
    );
    const bad = structuredClone(state);

    bad.sets[0].workout_exercise_id = crypto.randomUUID();
    assert.throws(() => ValidatedAppState.fromRaw(bad), /参照/);
    assert.deepEqual(store.readBackupState(), state);
    assert.throws(
      () =>
        store.db
          .prepare(
            `INSERT INTO workout_exercises (
              id, session_id, exercise_id, order_index, rest_seconds, notes, created_at, updated_at
            ) VALUES (?,?,?,?,?,?,?,?)`,
          )
          .run(
            crypto.randomUUID(),
            crypto.randomUUID(),
            crypto.randomUUID(),
            0,
            180,
            '',
            '2026-11-01T00:00:00.000Z',
            '2026-11-01T00:00:00.000Z',
          ),
      /FOREIGN KEY/,
    );
    assert.equal(store.revision().value, 1);
  } finally {
    store.close();
    rmSync(folder, { recursive: true });
  }
});

test('全件置換の途中でSQLiteが書き込みを拒否しても、元の全記録と更新番号を維持する', () => {
  const store = new Store(':memory:');

  try {
    const original = fixture();
    const revision = store.replaceBackupState(
      ValidatedAppState.fromRaw(original),
      Revision.INITIAL,
    );
    const replacement = fixture();

    store.db.run(`
      CREATE TRIGGER reject_strength_insert BEFORE INSERT ON strength_sets
      BEGIN
        SELECT RAISE(ABORT, 'test write failure');
      END;
    `);

    assert.throws(
      () =>
        store.replaceBackupState(
          ValidatedAppState.fromRaw(replacement),
          revision,
        ),
      /test write failure/,
    );
    assert.deepEqual(store.readBackupState(), original);
    assert.equal(store.revision().value, revision.value);

    store.db.run('DROP TRIGGER reject_strength_insert');
    assert.equal(
      store.replaceBackupState(ValidatedAppState.fromRaw(replacement), revision)
        .value,
      revision.value + 1,
    );
    assert.deepEqual(store.readBackupState(), replacement);
  } finally {
    store.close();
  }
});

test('種目の記録方式を変えると既存セットを移し、整数保存とIDを維持する', () => {
  const store = new Store(':memory:');

  try {
    const original = fixture();
    const id = original.sets[0].id;

    store.replaceBackupState(
      ValidatedAppState.fromRaw(original),
      Revision.INITIAL,
    );
    const cardioExercise = {
      ...original.exercises[0],
      tracking_type: 'cardio' as const,
      equipment: 'cardio' as const,
    };
    const cardioSet = {
      ...original.sets[0],
      duration_seconds: 61,
      distance_km: 1.234,
    };

    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: {
          ...emptyState(),
          exercises: [original.exercises[0]],
          sets: [original.sets[0]],
        },
        after: {
          ...emptyState(),
          exercises: [cardioExercise],
          sets: [cardioSet],
        },
      },
      '保存競合',
    );

    assert.deepEqual(store.db.query('SELECT id FROM strength_sets').all(), []);
    assert.equal(
      store.db
        .query<{ distance_m: number }, [string]>(
          'SELECT distance_m FROM cardio_sets WHERE id=?',
        )
        .get(id)?.distance_m,
      1234,
    );
    assert.equal(store.readBackupState().sets[0].distance_km, 1.234);
    assert.equal(store.readBackupState().sets[0].duration_seconds, 61);

    const strengthExercise = {
      ...cardioExercise,
      tracking_type: 'strength' as const,
      equipment: 'barbell' as const,
    };

    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), exercises: [cardioExercise] },
        after: { ...emptyState(), exercises: [strengthExercise] },
      },
      '保存競合',
    );

    assert.deepEqual(store.db.query('SELECT id FROM cardio_sets').all(), []);
    assert.equal(
      store.db
        .query<{ weight_g: number }, [string]>(
          'SELECT weight_g FROM strength_sets WHERE id=?',
        )
        .get(id)?.weight_g,
      42500,
    );
    assert.equal(store.readBackupState().sets[0].id, id);
    assert.equal(store.revision().value, 3);
  } finally {
    store.close();
  }
});

test('セットだけの差分は実施条件と旧値を照合し、同一mutation_idの再送を冪等に扱う', (t) => {
  const store = new Store(':memory:');

  t.after(() => store.close());
  const state = fixture();
  const [initial] = state.sets;
  const [cardio] = fixture().exercises;
  const link = {
    ...state.workout_exercises[0],
    id: crypto.randomUUID(),
    exercise_id: cardio.id,
    order_index: 1,
  };

  Object.assign(cardio, { tracking_type: 'cardio', equipment: 'cardio' });
  state.exercises.push(cardio);
  state.workout_exercises.push(link);
  const revision = store.replaceBackupState(
    ValidatedAppState.fromRaw(state),
    Revision.INITIAL,
  ).value;
  const apply = (
    before: SetData[],
    after: SetData[],
    mutationId = crypto.randomUUID(),
  ) =>
    store.applyMutations(
      {
        mutation_id: mutationId,
        before: { ...emptyState(), sets: before },
        after: { ...emptyState(), sets: after },
      },
      '保存競合',
    ).value;
  const moved = {
    ...initial,
    workout_exercise_id: link.id,
    duration_seconds: 61,
    distance_km: 1.234,
  };

  assert.throws(
    () => apply([initial], [{ ...moved, duration_seconds: null }]),
    /運動時間/,
  );
  assert.throws(
    () =>
      apply(
        [initial],
        [{ ...moved, workout_exercise_id: crypto.randomUUID() }],
      ),
    /参照/,
  );
  store.db.run(`
    CREATE TRIGGER reject_cardio_insert BEFORE INSERT ON cardio_sets
    BEGIN
      SELECT RAISE(ABORT, 'test write failure');
    END;
  `);
  assert.throws(() => apply([initial], [moved]), /test write failure/);
  assert.equal(store.revision().value, revision);
  assert.deepEqual(store.readBackupState(), state);

  store.db.run('DROP TRIGGER reject_cardio_insert');
  const moveMutationId = crypto.randomUUID();

  assert.equal(apply([initial], [moved], moveMutationId), revision + 1);
  // 同じmutation_idの再送は競合させず同じリビジョンを返す。
  assert.equal(apply([initial], [moved], moveMutationId), revision + 1);
  assert.deepEqual(store.db.query('SELECT id FROM strength_sets').all(), []);
  assert.equal(
    store.db
      .query<{ distance_m: number }, [string]>(
        'SELECT distance_m FROM cardio_sets WHERE id=?',
      )
      .get(initial.id)?.distance_m,
    1234,
  );
  assert.throws(
    () => apply([initial], [moved]),
    (error: unknown) =>
      error instanceof DomainError &&
      error.code === 'CONFLICT' &&
      error.conflict?.revision === revision + 1 &&
      error.conflict.current.sets[0]?.id === initial.id,
  );
  assert.deepEqual(store.readBackupState().sets, [moved]);
  assert.equal(store.revision().value, revision + 1);
  assert.equal(apply([moved], []), revision + 2);
  assert.equal(apply([], [initial]), revision + 3);
  assert.deepEqual(store.readBackupState().sets, [initial]);
});

test('lbs換算の端数、複数日の日付入れ替え、同日の同時作成を正しく扱う', (t) => {
  const store = new Store(':memory:');

  t.after(() => store.close());
  const state = fixture();
  const weightKg = 100 / POUNDS_PER_KG;

  state.sets[0].weight_kg = weightKg;
  state.sets[0].reps = null;
  state.sets[0].is_completed = false;
  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: emptyState(),
      after: state,
    },
    '保存競合',
  );
  const editedSet = {
    ...state.sets[0],
    reps: 10,
    is_completed: true,
  };

  assert.equal(
    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), sets: [state.sets[0]] },
        after: { ...emptyState(), sets: [editedSet] },
      },
      '保存競合',
    ).value,
    2,
  );

  const day1 = state.workouts[0];
  const day2 = {
    ...day1,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
    notes: '2日目',
  };

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: emptyState(),
      after: { ...emptyState(), workouts: [day2] },
    },
    '保存競合',
  );
  assert.equal(
    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), workouts: [day1, day2] },
        after: {
          ...emptyState(),
          workouts: [
            { ...day1, local_date: '2026-11-02' },
            { ...day2, local_date: '2026-11-03' },
          ],
        },
      },
      '保存競合',
    ).value,
    4,
  );

  const duplicateDay = {
    ...day1,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
  };

  assert.throws(
    () =>
      store.applyMutations(
        {
          mutation_id: crypto.randomUUID(),
          before: emptyState(),
          after: { ...emptyState(), workouts: [duplicateDay] },
        },
        '保存競合',
      ),
    (error: unknown) =>
      error instanceof DomainError && error.code === 'CONFLICT',
  );
  assert.throws(
    () =>
      store.applyMutations(
        {
          mutation_id: crypto.randomUUID(),
          before: emptyState(),
          after: {
            ...emptyState(),
            workouts: [{ ...duplicateDay, local_date: '2026-02-30' }],
          },
        },
        '保存競合',
      ),
    /日付が不正/,
  );
});

test('link_metricsが日付移動・種目属性変更・削除・既存DB再構築で正本と常に一致する', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-metrics-'));
  const path = join(folder, 'workout.db');
  let store = new Store(path);

  try {
    const base = fixture();
    const strengthEx = base.exercises[0];
    const cardioEx = {
      ...strengthEx,
      id: crypto.randomUUID(),
      name: 'ランニング',
      muscle_group: '有酸素',
      equipment: 'cardio' as const,
      tracking_type: 'cardio' as const,
      uses_assistance: false,
    };
    const workout1 = { ...base.workouts[0], local_date: '2026-11-01' };
    const workout2 = {
      ...workout1,
      id: crypto.randomUUID(),
      local_date: '2026-11-05',
      notes: '',
    };
    const link1 = { ...base.workout_exercises[0], session_id: workout1.id };
    const link2 = {
      ...link1,
      id: crypto.randomUUID(),
      session_id: workout2.id,
      order_index: 0,
    };
    const linkCardio = {
      ...link1,
      id: crypto.randomUUID(),
      session_id: workout2.id,
      exercise_id: cardioEx.id,
      order_index: 1,
    };
    const set1 = {
      ...base.sets[0],
      workout_exercise_id: link1.id,
      weight_kg: 50,
      reps: 10,
      is_completed: true,
    };
    const set2 = {
      ...set1,
      id: crypto.randomUUID(),
      workout_exercise_id: link2.id,
      weight_kg: 60,
      reps: 8,
    };
    const setCardio = {
      ...set1,
      id: crypto.randomUUID(),
      workout_exercise_id: linkCardio.id,
      weight_kg: null,
      reps: null,
      duration_seconds: 1200,
      distance_km: 3.5,
      is_completed: true,
    };

    const initial = {
      ...emptyState(),
      exercises: [strengthEx, cardioEx],
      workouts: [workout1, workout2],
      workout_exercises: [link1, link2, linkCardio],
      sets: [set1, set2, setCardio],
    };

    store.replaceBackupState(
      ValidatedAppState.fromRaw(initial),
      Revision.INITIAL,
    );

    const home1 = store.homeOverview(
      new LocalDate('2026-11-05'),
      new YearMonth('2026-11'),
    );

    assert.equal(home1.completedDaysCount, 2);
    assert.equal(home1.volume, 480);
    assert.equal(home1.cardioSeconds, 1200);

    const record2 = store.recordDay(new LocalDate('2026-11-05'));

    assert.equal(record2.lastUsed[strengthEx.id], '2026-11-05');
    assert.equal(record2.lastUsed[cardioEx.id], '2026-11-05');
    assert.equal(record2.previous[0]?.previousMaximum, 50);
    assert.equal(record2.previous[0]?.previousMaxEstimated1rm, 62.5);
    assert.deepEqual(record2.previous[0]?.previousMaxRepsByWeight, {
      '50000': 10,
    });

    const history1 = store.historyPage({ completion: 'all', limit: 40 });

    assert.deepEqual(history1.dates, ['2026-11-05', '2026-11-01']);
    assert.deepEqual(history1.previousByLink[link2.id], {
      linkId: link1.id,
      date: '2026-11-01',
    });

    const analytics1 = store.analyticsSummary({ completion: 'completed' });

    assert.equal(analytics1.length, 2);
    assert.equal(analytics1[0].volume, 500);
    assert.equal(analytics1[1].volume, 480);
    assert.equal(analytics1[1].distance_km, 3.5);

    const movedWorkout2 = { ...workout2, local_date: '2026-11-10' };

    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), workouts: [workout2] },
        after: { ...emptyState(), workouts: [movedWorkout2] },
      },
      '保存競合',
    );
    assert.deepEqual(store.historyPage({ completion: 'all' }).dates, [
      '2026-11-10',
      '2026-11-01',
    ]);
    assert.equal(
      store.recordDay(new LocalDate('2026-11-10')).lastUsed[cardioEx.id],
      '2026-11-10',
    );

    const bodyweightEx = { ...strengthEx, equipment: 'bodyweight' as const };

    store.applyMutations(
      {
        mutation_id: crypto.randomUUID(),
        before: { ...emptyState(), exercises: [strengthEx] },
        after: { ...emptyState(), exercises: [bodyweightEx] },
      },
      '保存競合',
    );
    const analyticsAfterTrait = store.analyticsSummary({
      completion: 'completed',
    });

    assert.equal(analyticsAfterTrait[0].volume, 0);
    assert.equal(analyticsAfterTrait[0].reps, 10);
    assert.equal(analyticsAfterTrait[1].volume, 0);
    assert.equal(analyticsAfterTrait[1].reps, 8);

    store.deleteResource('sets', setCardio.id);
    assert.equal(
      store.homeOverview(new LocalDate('2026-11-10'), new YearMonth('2026-11'))
        .cardioSeconds,
      0,
    );

    store.db.run('DELETE FROM link_metrics');
    store.close();
    store = new Store(path);
    assert.equal(
      store.homeOverview(new LocalDate('2026-11-10'), new YearMonth('2026-11'))
        .completedDaysCount,
      2,
    );
    assert.equal(
      store.analyticsSummary({ completion: 'completed' })[1].reps,
      8,
    );

    store.db
      .query('UPDATE link_metrics SET non_warmup_completed_reps = 9999')
      .run();
    store.db
      .query('UPDATE meta SET value = ? WHERE key = ?')
      .run('0', LINK_METRICS_VERSION_META_KEY);
    store.close();
    store = new Store(path);
    assert.equal(
      store.analyticsSummary({ completion: 'completed' })[1].reps,
      8,
    );
    assert.equal(
      store.db
        .query<{ value: string }, [string]>(
          'SELECT value FROM meta WHERE key = ?',
        )
        .get(LINK_METRICS_VERSION_META_KEY)?.value,
      String(CURRENT_LINK_METRICS_VERSION),
    );
  } finally {
    store.close();
    rmSync(folder, { recursive: true });
  }
});

function readLinkMetricsSnapshot(store: Store) {
  return store.db
    .query(
      'SELECT * FROM link_metrics ORDER BY local_date, order_index, workout_exercise_id',
    )
    .all();
}

function assertLinkMetricsMatchesRebuild(store: Store) {
  const incremental = readLinkMetricsSnapshot(store);

  rebuildLinkMetrics(store.db);
  const rebuilt = readLinkMetricsSnapshot(store);

  assert.deepEqual(incremental, rebuilt);
}

test('セット追加・更新・移動・削除・日付移動・種目属性変更でlink_metricsが全再構築と完全一致する', (t) => {
  const store = new Store(':memory:');

  t.after(() => store.close());
  const base = fixture();
  const strengthEx = base.exercises[0];
  const cardioEx = {
    ...strengthEx,
    id: crypto.randomUUID(),
    name: 'バイク',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
    uses_assistance: false,
  };
  const workout1 = { ...base.workouts[0], local_date: '2026-11-01' };
  const workout2 = {
    ...workout1,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
    notes: '',
  };
  const link1 = { ...base.workout_exercises[0], session_id: workout1.id };
  const link2 = {
    ...link1,
    id: crypto.randomUUID(),
    session_id: workout2.id,
    order_index: 0,
    notes: '',
  };
  const set1 = {
    ...base.sets[0],
    workout_exercise_id: link1.id,
    weight_kg: 60,
    reps: 10,
    is_completed: true,
  };

  store.replaceBackupState(
    ValidatedAppState.fromRaw({
      ...emptyState(),
      exercises: [strengthEx, cardioEx],
      workouts: [workout1, workout2],
      workout_exercises: [link1, link2],
      sets: [set1],
    }),
    Revision.INITIAL,
  );
  assertLinkMetricsMatchesRebuild(store);

  const warmupSet = {
    ...set1,
    id: crypto.randomUUID(),
    set_index: 1,
    set_type: 'warmup' as const,
    weight_kg: 40,
    reps: 10,
    is_completed: true,
  };
  const draftSet = {
    ...set1,
    id: crypto.randomUUID(),
    set_index: 2,
    weight_kg: 70,
    reps: null,
    is_completed: false,
    notes: '入力途中',
  };

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: emptyState(),
      after: { ...emptyState(), sets: [warmupSet, draftSet] },
    },
    '保存競合',
  );
  assertLinkMetricsMatchesRebuild(store);

  const updatedSet1 = { ...set1, weight_kg: 65, reps: 8 };
  const movedDraftSet = {
    ...draftSet,
    workout_exercise_id: link2.id,
    set_index: 0,
    reps: 5,
    is_completed: true,
  };
  const notedLink2 = { ...link2, notes: '調子良好', order_index: 1 };

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: {
        ...emptyState(),
        workout_exercises: [link2],
        sets: [set1, draftSet],
      },
      after: {
        ...emptyState(),
        workout_exercises: [notedLink2],
        sets: [updatedSet1, movedDraftSet],
      },
    },
    '保存競合',
  );
  assertLinkMetricsMatchesRebuild(store);

  const movedWorkout1 = { ...workout1, local_date: '2026-11-02' };
  const movedWorkout2 = { ...workout2, local_date: '2026-11-03' };

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: { ...emptyState(), workouts: [workout1, workout2] },
      after: { ...emptyState(), workouts: [movedWorkout1, movedWorkout2] },
    },
    '保存競合',
  );
  assertLinkMetricsMatchesRebuild(store);

  const assistedEx = {
    ...strengthEx,
    equipment: 'assisted' as const,
    uses_assistance: true,
  };

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: { ...emptyState(), exercises: [strengthEx] },
      after: { ...emptyState(), exercises: [assistedEx] },
    },
    '保存競合',
  );
  assertLinkMetricsMatchesRebuild(store);

  store.applyMutations(
    {
      mutation_id: crypto.randomUUID(),
      before: {
        ...emptyState(),
        workout_exercises: [notedLink2],
        sets: [
          { ...warmupSet, is_completed: false },
          { ...movedDraftSet, is_completed: false },
        ],
      },
      after: emptyState(),
    },
    '保存競合',
  );
  assertLinkMetricsMatchesRebuild(store);

  store.deleteResource('sets', updatedSet1.id);
  assertLinkMetricsMatchesRebuild(store);
  store.deleteResource('workouts', movedWorkout1.id);
  assertLinkMetricsMatchesRebuild(store);
});

test('readRecordDayのlastUsedは未使用種目混在時も部分カバリングインデックスで正しく取得する', () => {
  const store = new Store(':memory:');

  try {
    const state = fixture();
    const unusedExercise = {
      ...state.exercises[0],
      id: crypto.randomUUID(),
      name: '未使用種目',
    };

    state.exercises.push(unusedExercise);
    store.replaceBackupState(
      ValidatedAppState.fromRaw(state),
      Revision.INITIAL,
    );

    const day = store.recordDay(new LocalDate('2026-11-10'));

    assert.equal(day.lastUsed[state.exercises[0].id], '2026-11-01');
    assert.equal(day.lastUsed[unusedExercise.id], undefined);

    const plan = store.db
      .query<{ detail: string }, [string]>(
        `EXPLAIN QUERY PLAN
        SELECT exercise_id, MAX(local_date) AS local_date
        FROM link_metrics
        WHERE completed_sets > 0 AND local_date <= ?
        GROUP BY exercise_id`,
      )
      .all('2026-11-10')
      .map((row) => row.detail)
      .join('\n');

    assert.match(plan, /COVERING INDEX link_metrics_exercise_completed_date/);
  } finally {
    store.close();
  }
});

test('setting_note 列を持たない旧スキーマ DB を起動時に安全にアップグレードする', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-log-migrate-'));
  const path = join(folder, 'legacy.db');
  const raw = new Database(path);

  raw.run(`
    CREATE TABLE migrations(version INTEGER PRIMARY KEY);
    INSERT INTO migrations VALUES(2);
    CREATE TABLE exercises(
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      muscle_group TEXT NOT NULL,
      equipment TEXT NOT NULL,
      tracking_type TEXT NOT NULL,
      uses_assistance INTEGER NOT NULL,
      is_favorite INTEGER NOT NULL,
      is_archived INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    INSERT INTO exercises VALUES(
      '11111111-1111-4111-8111-111111111111',
      'ベンチプレス',
      '胸',
      'barbell',
      'strength',
      0,
      1,
      0,
      '2026-11-01T00:00:00.000Z',
      '2026-11-01T00:00:00.000Z'
    );
  `);
  raw.close();

  const store = new Store(path);

  try {
    const boot = store.bootstrap();

    assert.equal(boot.exercises.length, 1);
    assert.equal(boot.exercises[0].setting_note, '');
    assert.equal(store.schemaVersion, 3);
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('履歴メモ横断検索（query）とホームの部位別最終実施日（muscleLastUsed）が正しく動作する', () => {
  const folder = mkdtempSync(join(tmpdir(), 'workout-log-search-'));
  const store = new Store(join(folder, 'search.db'));

  try {
    const data = fixture();
    const [bench] = data.exercises;
    const stamp = '2026-11-08T10:00:00.000Z';
    const run = {
      id: '99999999-9999-4999-8999-999999999999',
      name: 'ランニング',
      muscle_group: '有酸素',
      equipment: 'cardio' as const,
      tracking_type: 'cardio' as const,
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
      setting_note: '',
      created_at: stamp,
      updated_at: stamp,
    };

    data.exercises.push(run);

    data.workouts[0].local_date = '2026-11-05';
    data.workouts[0].notes = '肩の調子が良好';
    data.workout_exercises[0].notes = 'ナローグリップで実施';
    data.sets[0].notes = 'ベルトあり 100% 集中';

    // 2日目の記録（有酸素のみ）
    const day2WorkoutId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const day2LinkId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const day2SetId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

    data.workouts.push({
      id: day2WorkoutId,
      local_date: '2026-11-08',
      notes: '軽いジョグ',
      created_at: stamp,
      updated_at: stamp,
    });
    data.workout_exercises.push({
      id: day2LinkId,
      session_id: day2WorkoutId,
      exercise_id: run.id,
      order_index: 0,
      rest_seconds: 180,
      notes: '',
      created_at: stamp,
      updated_at: stamp,
    });
    data.sets.push({
      id: day2SetId,
      workout_exercise_id: day2LinkId,
      set_index: 0,
      weight_kg: null,
      reps: null,
      assistance_kg: null,
      rir: null,
      set_type: 'normal',
      is_completed: true,
      duration_seconds: 1200,
      distance_km: 3,
      incline_value: null,
      incline_unit: '%',
      notes: '公園コース',
      created_at: stamp,
      updated_at: stamp,
    });

    store.replaceBackupState(ValidatedAppState.fromRaw(data), Revision.INITIAL);

    // 1. 日別メモ＋セットメモの横断 AND 検索
    const hitBoth = store.historyPage({ query: '肩 ベルト' });

    assert.deepEqual(hitBoth.dates, ['2026-11-05']);

    // 2. ワイルドカード文字（%）のリテラル一致
    const hitPercent = store.historyPage({ query: '100%' });

    assert.deepEqual(hitPercent.dates, ['2026-11-05']);

    // 3. 2日目のセットメモに一致
    const hitPark = store.historyPage({ query: '公園' });

    assert.deepEqual(hitPark.dates, ['2026-11-08']);

    // 4. 一致しない語を含む場合は空
    const miss = store.historyPage({ query: '肩 公園' });

    assert.deepEqual(miss.dates, []);

    // 5. ホーム概要の muscleLastUsed が各部位の最終実施日を返す
    const overview = store.homeOverview(
      new LocalDate('2026-11-10'),
      new YearMonth('2026-11'),
    );

    assert.equal(overview.muscleLastUsed[bench.muscle_group], '2026-11-05');
    assert.equal(overview.muscleLastUsed[run.muscle_group], '2026-11-08');
  } finally {
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('物理削除後のUndo再挿入がSQLiteとローカルAPIエンジンの双方で整合的に永続化する', async (t) => {
  const store = new Store(':memory:');

  t.after(() => store.close());
  const base = fixture();
  const tpl = {
    id: crypto.randomUUID(),
    name: '上半身A',
    description: '胸と背中',
    created_at: base.exercises[0].created_at,
    updated_at: base.exercises[0].updated_at,
  };
  const tplItem = {
    id: crypto.randomUUID(),
    template_id: tpl.id,
    exercise_id: base.exercises[0].id,
    order_index: 0,
    target_sets: 3,
    target_reps: 10,
    notes: '',
  };

  base.workout_templates.push(tpl);
  base.template_exercises.push(tplItem);

  store.replaceBackupState(ValidatedAppState.fromRaw(base), Revision.INITIAL);
  assertLinkMetricsMatchesRebuild(store);

  let localSnapshot = { revision: 1, state: structuredClone(base) };
  const localEngine = createLocalApiEngine({
    load: () => localSnapshot,
    save: (next) => {
      localSnapshot = next;
    },
    unsupportedPushMessage: 'unsupported',
  });

  // 1. セッションとテンプレートを物理削除
  const deletedState = structuredClone(base);
  const sessionSnap = captureWorkoutSessionSnapshot(
    deletedState,
    base.workouts[0].id,
  )!;
  const tplSnap = captureTemplateSnapshot(deletedState, tpl.id)!;

  deleteWorkoutSession(deletedState, base.workouts[0].id);
  deleteTemplate(deletedState, tpl.id);

  const deletePatch = journalChanges(base, deletedState);
  const deleteMutation = {
    mutation_id: crypto.randomUUID(),
    before: deletePatch.before,
    after: deletePatch.after,
  };

  store.applyMutations(deleteMutation, 'conflict');
  await localEngine.transport.request(API_PATHS.mutations, deleteMutation);

  assert.equal(store.readBackupState().workouts.length, 0);
  assert.equal(store.readBackupState().workout_templates.length, 0);
  assert.equal(localSnapshot.state.workouts.length, 0);
  assert.equal(localSnapshot.state.workout_templates.length, 0);
  assertLinkMetricsMatchesRebuild(store);

  // 2. 同一 UUID で物理再挿入（Undo）
  const restoredState = structuredClone(deletedState);

  assert.equal(restoreDeletedWorkoutSession(restoredState, sessionSnap), true);
  assert.equal(restoreDeletedTemplate(restoredState, tplSnap), true);

  const restorePatch = journalChanges(deletedState, restoredState);
  const restoreMutation = {
    mutation_id: crypto.randomUUID(),
    before: restorePatch.before,
    after: restorePatch.after,
  };

  store.applyMutations(restoreMutation, 'conflict');
  await localEngine.transport.request(API_PATHS.mutations, restoreMutation);

  const sqliteAfter = store.readBackupState();

  assert.equal(sqliteAfter.workouts.length, 1);
  assert.equal(sqliteAfter.workouts[0].id, base.workouts[0].id);
  assert.equal(sqliteAfter.sets.length, 1);
  assert.equal(sqliteAfter.sets[0].id, base.sets[0].id);
  assert.equal(sqliteAfter.workout_templates.length, 1);
  assert.equal(sqliteAfter.template_exercises.length, 1);
  assertLinkMetricsMatchesRebuild(store);

  assert.equal(localSnapshot.state.workouts[0].id, base.workouts[0].id);
  assert.equal(localSnapshot.state.sets[0].id, base.sets[0].id);
  assert.equal(localSnapshot.state.workout_templates[0].id, tpl.id);
});
