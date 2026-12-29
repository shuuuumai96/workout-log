import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../backend/app.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { createAnalysisExport } from '../shared/analysisExport.js';
import { createBackup } from '../shared/exportFiles.js';
import { APPLICATION_VERSION } from '../backend/version.js';
import {
  AnalysisCopyTooLargeError,
  assertAnalysisCopySizeWithinLimit,
  MAX_ANALYSIS_COPY_BYTES,
} from '../frontend/src/lib/platformExport.js';
import { serializeSnapshotExport } from '../frontend/src/lib/inMemoryApiEngine.js';
import { decodeAnalysisSet } from './helpers/analysisExport.js';
import { fixture } from './helpers/fixture.js';

const baseColumns = {
  strength: [
    'set_index',
    'weight_kg',
    'reps',
    'assistance_kg',
    'notes',
    'rir',
    'set_type',
    'is_completed',
  ],
  cardio: [
    'set_index',
    'duration_seconds',
    'distance_km',
    'incline_value',
    'incline_unit',
    'notes',
    'set_type',
    'is_completed',
  ],
};

test('同日のセッションを区別し、実施順と未完了セットの値を保つ', () => {
  const state = fixture();
  const [first] = state.workouts;
  const [entry] = state.workout_exercises;
  const [set] = state.sets;
  const second = {
    ...first,
    id: crypto.randomUUID(),
    created_at: '9999-01-01T00:00:00.000Z',
    notes: '同日の2回目, "記録"\r\n🏋',
  };
  const secondEntry = {
    ...entry,
    id: crypto.randomUUID(),
    session_id: second.id,
    order_index: 4,
    notes: '種目メモ\t休憩',
  };

  state.workouts.unshift(second);
  state.workout_exercises.unshift(secondEntry, {
    ...secondEntry,
    id: crypto.randomUUID(),
    order_index: 2,
    notes: '',
  });
  state.sets.unshift(
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: secondEntry.id,
      set_index: 3,
      rir: 0,
      is_completed: false,
      set_type: 'drop',
      notes: '',
      duration_seconds: 30,
    },
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: secondEntry.id,
      set_index: 1,
      weight_kg: 0,
      reps: null,
      rir: null,
      is_completed: false,
      set_type: 'warmup',
    },
  );
  const result = createAnalysisExport(state, {
    start: first.local_date,
  });

  assert.deepEqual(
    result.sessions.map(({ local_date, notes }) => [local_date, notes]),
    [
      [first.local_date, first.notes],
      [second.local_date, second.notes],
    ],
  );
  assert.equal(result.exercise_catalog.length, 1);
  assert.deepEqual(result.set_columns.strength, [
    ...baseColumns.strength,
    'duration_seconds',
  ]);
  assert.deepEqual(
    result.sessions[0].exercises.map(({ exercise_id, sets }) => [
      exercise_id,
      sets.length,
    ]),
    [[0, 1]],
  );
  assert.deepEqual(
    result.sessions[1].exercises.map(({ exercise_id, order_index, sets }) => [
      exercise_id,
      order_index,
      sets.length,
    ]),
    [
      [0, 2, 0],
      [0, 4, 2],
    ],
  );
  const occurrence = result.sessions[1].exercises[1];

  assert.equal(occurrence.notes, secondEntry.notes);
  assert.equal(
    occurrence.rest_seconds ?? result.defaults.rest_seconds,
    secondEntry.rest_seconds,
  );
  assert.deepEqual(
    occurrence.sets.map((row) => decodeAnalysisSet(result, 'strength', row)),
    [state.sets[1], state.sets[0]].map(
      ({
        id: _id,
        workout_exercise_id: _entryId,
        created_at: _createdAt,
        updated_at: _updatedAt,
        ...record
      }) => record,
    ),
  );
  assert.equal(state.workouts[0], second);
});

test('種別別の列と行末の省略でゼロ・未入力・未完了を区別する', () => {
  const state = fixture();
  const [workout] = state.workouts;
  const [strength] = state.sets;
  const cardioExercise = {
    ...state.exercises[0],
    id: crypto.randomUUID(),
    name: 'バイク',
    equipment: 'cardio',
    tracking_type: 'cardio',
  } as const;
  const cardioEntry = {
    ...state.workout_exercises[0],
    id: crypto.randomUUID(),
    exercise_id: cardioExercise.id,
    order_index: 1,
    rest_seconds: 90,
    notes: '有酸素のメモ',
  };

  workout.notes = '';
  state.exercises.push(cardioExercise);
  state.workout_exercises.push(cardioEntry);
  state.sets.push(
    {
      ...strength,
      id: crypto.randomUUID(),
      set_index: 1,
      weight_kg: 0,
      rir: null,
      notes: '',
    },
    {
      ...strength,
      id: crypto.randomUUID(),
      workout_exercise_id: cardioEntry.id,
      set_index: 2,
      weight_kg: null,
      reps: null,
      assistance_kg: 0,
      rir: null,
      is_completed: false,
      duration_seconds: null,
      distance_km: 0,
      incline_value: 0,
      incline_unit: 'degrees',
      notes: '',
    },
    {
      ...strength,
      id: crypto.randomUUID(),
      workout_exercise_id: cardioEntry.id,
      set_index: 3,
      weight_kg: null,
      reps: null,
      rir: null,
      duration_seconds: 60,
      notes: '',
    },
  );
  const analysis = createAnalysisExport(state, {});
  const [session] = analysis.sessions;
  const [strengthEntry, cardio] = session.exercises;

  assert.equal(session.notes, undefined);
  assert.equal(strengthEntry.rest_seconds, undefined);
  assert.equal(strengthEntry.notes, undefined);
  assert.equal(cardio.rest_seconds, 90);
  assert.equal(cardio.notes, cardioEntry.notes);
  assert.deepEqual(analysis.set_columns, {
    strength: baseColumns.strength,
    cardio: [...baseColumns.cardio, 'assistance_kg'],
  });
  assert.deepEqual(strengthEntry.sets[1], [1, 0, strength.reps]);
  assert.deepEqual(cardio.sets[0], [
    2,
    null,
    0,
    0,
    'degrees',
    '',
    'normal',
    false,
    0,
  ]);
  assert.deepEqual(cardio.sets[1], [3, 60]);

  for (const [trackingType, rows, source] of [
    ['strength', strengthEntry.sets, state.sets.slice(0, 2)],
    ['cardio', cardio.sets, state.sets.slice(2)],
  ] as const) {
    const expected = source.map(
      ({
        id: _id,
        workout_exercise_id: _entryId,
        created_at: _createdAt,
        updated_at: _updatedAt,
        ...record
      }) => record,
    );

    assert.deepEqual(
      rows.map((row) => decodeAnalysisSet(analysis, trackingType, row)),
      expected,
    );
  }
});

test('分析用APIは期間を絞り込み、復元APIは分析用JSONを拒否する', async () => {
  const app = await createApp(':memory:');

  try {
    const state = fixture();
    const saved = await app.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: {
        backup: createBackup(state, APPLICATION_VERSION),
        confirm: true,
        revision: 0,
      },
    });

    assert.equal(saved.statusCode, HTTP_STATUS.OK);
    const analysis = await app.inject('/api/v1/export/analysis.json');

    assert.equal(analysis.statusCode, HTTP_STATUS.OK);
    const body = analysis.json();

    assert.equal(body.schema_version, 2);
    assert.equal(Object.hasOwn(body, 'period'), false);
    assert.deepEqual(body, createAnalysisExport(state, {}));
    assert.deepEqual(
      JSON.parse(serializeSnapshotExport(state, 'analysis', {})),
      body,
    );
    const empty = await app.inject(
      '/api/v1/export/analysis.json?end=2026-10-31',
    );

    assert.equal(empty.statusCode, HTTP_STATUS.OK);
    assert.deepEqual(empty.json().sessions, []);
    assert.deepEqual(empty.json().exercise_catalog, []);
    assert.deepEqual(empty.json().period, { end: '2026-10-31' });
    assert.deepEqual(empty.json().set_columns, baseColumns);
    const reversed = await app.inject(
      '/api/v1/export/analysis.json?start=2026-11-01&end=2026-10-31',
    );

    assert.equal(reversed.statusCode, HTTP_STATUS.BAD_REQUEST);
    const restore = await app.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: { backup: body, confirm: false, revision: 1 },
    });

    assert.equal(restore.statusCode, HTTP_STATUS.BAD_REQUEST);
  } finally {
    await app.close();
  }
});

test('分析用JSONは空でないsetting_noteのみカタログへ含める', () => {
  const state = fixture();

  const withoutNote = createAnalysisExport(state, {});

  assert.equal('setting_note' in withoutNote.exercise_catalog[0], false);

  state.exercises[0].setting_note = 'セーフティ高さ3・ラック上から4番目';
  const withNote = createAnalysisExport(state, {});

  assert.equal(
    withNote.exercise_catalog[0].setting_note,
    'セーフティ高さ3・ラック上から4番目',
  );
});

test('分析用JSONのクリップボードコピーは256 KiB上限の境界を UTF-8 バイト長で検証する', () => {
  const exactAscii = 'a'.repeat(MAX_ANALYSIS_COPY_BYTES);
  const overAscii = `${exactAscii}a`;
  const multiByteChar = 'あ'; // UTF-8 3バイト
  const exactMultiByte =
    multiByteChar.repeat(Math.floor(MAX_ANALYSIS_COPY_BYTES / 3)) +
    'a'.repeat(MAX_ANALYSIS_COPY_BYTES % 3);
  const overMultiByte = `${exactMultiByte}a`;

  assert.doesNotThrow(() => assertAnalysisCopySizeWithinLimit(exactAscii));
  assert.doesNotThrow(() => assertAnalysisCopySizeWithinLimit(exactMultiByte));
  assert.throws(
    () => assertAnalysisCopySizeWithinLimit(overAscii),
    AnalysisCopyTooLargeError,
  );
  assert.throws(
    () => assertAnalysisCopySizeWithinLimit(overMultiByte),
    AnalysisCopyTooLargeError,
  );
});
