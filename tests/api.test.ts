import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import Fastify from 'fastify';
import { fixture } from './helpers/fixture.js';
import { createApp } from '../backend/app.js';
import { registerErrorHandler } from '../backend/errorHandler.js';
import { conflictError } from '../backend/errors.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { createBackup } from '../shared/exportFiles.js';
import { APPLICATION_VERSION } from '../backend/version.js';
import { State } from '../shared/schemas.js';
import { emptyState } from '../shared/state.js';
import { Value } from '@sinclair/typebox/value';

function backupPayload(data: ReturnType<typeof fixture>, revision: number) {
  return {
    backup: createBackup(data, APPLICATION_VERSION),
    confirm: true,
    revision,
  };
}

test('初期マスターAPIはbrとgzipを許可したクライアントに大きい応答を圧縮して返す', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const read = (encoding: string) =>
    app.inject({
      url: '/api/v1/bootstrap',
      headers: { 'accept-encoding': encoding },
    });
  const empty = await read('br, gzip');

  assert.equal(empty.headers['content-encoding'], undefined);
  const data = fixture();

  data.settings.note = '設定の説明文。'.repeat(150);
  const saved = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: backupPayload(data, 0),
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);
  const identity = await app.inject('/api/v1/bootstrap');

  assert.equal(identity.headers['vary'], 'Accept-Encoding');
  assert.equal(identity.headers['content-encoding'], undefined);
  for (const encoding of ['br, gzip', 'BR; q=0.8', '*', 'gzip;q=0, *']) {
    const response = await read(encoding);

    assert.equal(response.statusCode, HTTP_STATUS.OK);
    assert.equal(response.headers['content-encoding'], 'br');
    assert.equal(response.headers['vary'], 'Accept-Encoding');
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(
      response.headers['content-type'],
      identity.headers['content-type'],
    );
    assert.ok(response.rawPayload.length < identity.rawPayload.length);
    assert.deepEqual(
      brotliDecompressSync(response.rawPayload),
      identity.rawPayload,
    );
  }

  for (const encoding of [
    'GZIP; q=0.8',
    'br;q=0, gzip;q=1',
    'br;q=0.5, gzip',
  ]) {
    const response = await read(encoding);

    assert.equal(response.statusCode, HTTP_STATUS.OK);
    assert.equal(response.headers['content-encoding'], 'gzip');
    assert.equal(response.headers['vary'], 'Accept-Encoding');
    assert.ok(response.rawPayload.length < identity.rawPayload.length);
    assert.deepEqual(gunzipSync(response.rawPayload), identity.rawPayload);
  }

  for (const encoding of [
    '',
    'br;q=0, gzip;q=0, *',
    'br;q=0.5, gzip;q=0.5, identity;q=1',
  ]) {
    const response = await read(encoding);

    assert.equal(response.headers['content-encoding'], undefined);
    assert.deepEqual(response.rawPayload, identity.rawPayload);
  }
});

test('初期マスターAPIはリビジョンに応じたETagを返し、一致時は304で本文を省略する', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const first = await app.inject('/api/v1/bootstrap');

  assert.equal(first.statusCode, HTTP_STATUS.OK);
  assert.equal(first.headers['etag'], '"0"');
  assert.equal(first.headers['cache-control'], 'no-store');

  for (const ifNoneMatch of ['"0"', 'W/"0"', '"9", "0"', '*']) {
    const notModified = await app.inject({
      url: '/api/v1/bootstrap',
      headers: { 'if-none-match': ifNoneMatch, 'accept-encoding': 'gzip' },
    });

    assert.equal(notModified.statusCode, HTTP_STATUS.NOT_MODIFIED);
    assert.equal(notModified.headers['etag'], '"0"');
    assert.equal(notModified.headers['content-encoding'], undefined);
    assert.equal(notModified.rawPayload.length, 0);
  }

  const saved = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: backupPayload(fixture(), 0),
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK);
  const updated = await app.inject({
    url: '/api/v1/bootstrap',
    headers: { 'if-none-match': '"0"' },
  });

  assert.equal(updated.statusCode, HTTP_STATUS.OK);
  assert.equal(updated.headers['etag'], '"1"');
  assert.equal(updated.json().revision, 1);
});

test('設定キーの全体とすべての値をスキーマで検証する', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const allowed = {
    ['改行\nを含むキー']: '設定値',
    ['🏋'.repeat(120)]: 'Unicodeのキー',
    constructor: '値',
  };

  const write = (settings: object, revision: number) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: {
        backup: createBackup(
          { ...emptyState(), settings: settings as Record<string, string> },
          APPLICATION_VERSION,
        ),
        confirm: true,
        revision,
      },
    });

  assert.ok(Value.Check(State.properties.settings, allowed));
  assert.equal((await write(allowed, 0)).statusCode, HTTP_STATUS.OK);
  for (const settings of [
    { ['a'.repeat(121)]: '長すぎるキー' },
    { ['🏋'.repeat(121)]: '長すぎるUnicodeのキー' },
    { ['\nキー']: 'a'.repeat(4001) },
    { ['\nキー']: { invalid: true } },
    { ['__proto__']: '拒否するキー' },
  ]) {
    assert.equal(Value.Check(State.properties.settings, settings), false);
    assert.equal(
      (await write(settings, 1)).statusCode,
      HTTP_STATUS.BAD_REQUEST,
    );
  }

  const bootstrap = (await app.inject('/api/v1/bootstrap')).json();

  assert.equal(bootstrap.revision, 1);
  assert.deepEqual(bootstrap.settings, allowed);
});

test('差分内でIDが重複していた場合は反映せず拒否する', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const data = fixture();
  const [set] = data.sets;
  const initial = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: backupPayload(data, 0),
  });

  assert.equal(initial.statusCode, HTTP_STATUS.OK);
  const before = { ...emptyState(), sets: [set] };
  const after = { ...emptyState(), sets: [{ ...set, notes: '変更' }] };

  for (const payload of [
    {
      mutation_id: crypto.randomUUID(),
      before,
      after: { ...after, sets: [...after.sets, set] },
    },
    {
      mutation_id: crypto.randomUUID(),
      before: { ...before, sets: [...before.sets, set] },
      after,
    },
  ]) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/mutations',
      payload,
    });

    assert.equal(response.statusCode, HTTP_STATUS.BAD_REQUEST);
    assert.equal(response.json().error.message, 'IDが重複しています');
  }

  assert.deepEqual(
    (await app.inject('/api/v1/export/backup.json')).json().data,
    data,
  );
  assert.equal((await app.inject('/api/v1/bootstrap')).json().revision, 1);
});

test('スコープ取得API・差分保存・競合検査・JSON復元・OpenAPI', async () => {
  const app = await createApp(':memory:');

  try {
    assert.equal((await app.inject('/api/v1/health')).statusCode, 200);
    // 全件取得APIは廃止されている
    assert.equal((await app.inject('/api/v1/state')).statusCode, 404);

    const state = fixture();
    const save = await app.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: backupPayload(state, 0),
    });

    assert.equal(save.statusCode, 200, save.body);
    const day = (await app.inject('/api/v1/record-day?date=2026-11-01')).json();

    assert.equal(day.workout.id, state.workouts[0].id);
    assert.deepEqual(day.sets, state.sets);

    const home = (
      await app.inject('/api/v1/home?today=2026-11-01&month=2026-11')
    ).json();

    assert.equal(home.today.completed, 1);
    assert.equal(home.volume, 425);

    const history = (await app.inject('/api/v1/history')).json();

    assert.equal(history.totalRecordedDays, 1);
    assert.deepEqual(history.dates, ['2026-11-01']);

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/import/backup',
          payload: backupPayload(state, 0),
        })
      ).statusCode,
      409,
    );
    const bad = structuredClone(state);

    bad.sets[0].reps = -1;
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/mutations',
          payload: {
            mutation_id: crypto.randomUUID(),
            before: { ...emptyState(), sets: [state.sets[0]] },
            after: { ...emptyState(), sets: [bad.sets[0]] },
          },
        })
      ).statusCode,
      400,
    );
    bad.sets[0].reps = null;
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/mutations',
          payload: {
            mutation_id: crypto.randomUUID(),
            before: { ...emptyState(), sets: [state.sets[0]] },
            after: { ...emptyState(), sets: [bad.sets[0]] },
          },
        })
      ).statusCode,
      400,
    );
    const backup = (await app.inject('/api/v1/export/backup.json')).json();

    assert.equal(backup.application_version, APPLICATION_VERSION);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/import/backup',
          payload: { backup, confirm: false, revision: 1 },
        })
      ).statusCode,
      200,
    );
    assert.equal((await app.inject('/api/v1/bootstrap')).json().revision, 1);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/import/backup',
          payload: { backup, confirm: true, revision: 1 },
        })
      ).statusCode,
      200,
    );
    backup.schema_version = 999;
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/import/backup',
          payload: { backup, confirm: true, revision: 2 },
        })
      ).statusCode,
      400,
    );
    const spec = (await app.inject('/api/v1/openapi.json')).json();

    assert.equal(spec.info.version, APPLICATION_VERSION);
    assert.ok(spec.paths['/api/v1/mutations'].post.requestBody);
    assert.equal(spec.paths['/api/v1/state'], undefined);
    assert.deepEqual(
      spec.paths['/api/v1/import/backup'].post.responses['200'].content[
        'application/json'
      ].schema,
      { $ref: '#/components/schemas/BackupImportResponse' },
    );
    assert.deepEqual(
      spec.paths['/api/v1/analytics/summary'].get.responses['200'].content[
        'application/json'
      ].schema,
      {
        type: 'array',
        items: { $ref: '#/components/schemas/AnalyticsSummaryRow' },
      },
    );
    assert.deepEqual(
      spec.paths['/api/v1/analytics/exercises/{id}'].get.responses['200']
        .content['application/json'].schema,
      {
        type: 'array',
        items: { $ref: '#/components/schemas/AnalyticsSummaryRow' },
      },
    );
    assert.deepEqual(
      spec.paths['/api/v1/analytics/overview'].get.responses['200'].content[
        'application/json'
      ].schema,
      { $ref: '#/components/schemas/AnalyticsOverviewResponse' },
    );
    assert.deepEqual(
      spec.paths['/api/v1/analytics/exercise-detail'].get.responses['200']
        .content['application/json'].schema,
      { $ref: '#/components/schemas/AnalyticsExerciseDetailResponse' },
    );
    const overviewResponse = await app.inject('/api/v1/analytics/overview');

    assert.equal(overviewResponse.statusCode, 200);
    assert.equal(overviewResponse.json().daily.length, 1);
    assert.equal(
      (
        await app.inject({
          url: '/api/v1/analytics/overview',
          headers: { 'if-none-match': overviewResponse.headers.etag },
        })
      ).statusCode,
      304,
    );
    const firstExerciseId = (await app.inject('/api/v1/bootstrap')).json()
      .exercises[0].id;
    const detailResponse = await app.inject(
      `/api/v1/analytics/exercise-detail?exercise_id=${firstExerciseId}`,
    );

    assert.equal(detailResponse.statusCode, 200);
    assert.equal(detailResponse.json().exercise_id, firstExerciseId);
    assert.equal(
      (
        await app.inject(
          '/api/v1/analytics/exercise-detail?exercise_id=not-a-uuid',
        )
      ).statusCode,
      400,
    );
    assert.ok(spec.components.schemas.Exercise);
    assert.ok(spec.components.schemas.SetRecord);
    assert.ok(spec.components.schemas.ApiErrorResponse);
    assert.deepEqual(
      spec.paths['/api/v1/exercises'].get.responses['200'].content[
        'application/json'
      ].schema,
      {
        type: 'array',
        items: { $ref: '#/components/schemas/Exercise' },
      },
    );
    assert.equal((await app.inject('/api/v1/bootstrap')).json().revision, 2);

    const stalePreview = await app.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: {
        backup: (await app.inject('/api/v1/export/backup.json')).json(),
        confirm: false,
        revision: 0,
      },
    });

    assert.equal(stalePreview.statusCode, HTTP_STATUS.CONFLICT);
  } finally {
    await app.close();
  }
});

test('個別APIの追加・更新・アーカイブと親記録の削除で履歴を保護する', async () => {
  const app = await createApp(':memory:');
  const state = fixture();
  const exercise = state.exercises[0];
  const workout = state.workouts[0];
  const link = state.workout_exercises[0];
  const set = state.sets[0];
  const request = async (
    method: 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
  ) => {
    const response = await app.inject({
      method,
      url: `/api/v1/${url}`,
      payload,
    });

    assert.equal(response.statusCode, HTTP_STATUS.OK, response.body);

    return response.json();
  };

  try {
    await request('POST', 'exercises', exercise);
    await request('POST', 'workouts', workout);
    const { session_id: _sessionId, ...linkBody } = link;

    await request('POST', `workouts/${workout.id}/exercises`, linkBody);
    const { workout_exercise_id: _linkId, ...setBody } = set;

    await request('POST', `workout-exercises/${link.id}/sets`, setBody);
    const updated = await request('PATCH', `sets/${set.id}`, { reps: 12 });

    assert.equal(updated.reps, 12);
    assert.equal((await app.inject(`/api/v1/sets/${set.id}`)).json().reps, 12);

    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/exercises',
          payload: exercise,
        })
      ).statusCode,
      HTTP_STATUS.BAD_REQUEST,
    );
    const missing = await app.inject(`/api/v1/sets/${crypto.randomUUID()}`);

    assert.equal(missing.statusCode, HTTP_STATUS.NOT_FOUND);
    assert.equal(missing.json().error.code, 'NOT_FOUND');

    await request('DELETE', `exercises/${exercise.id}`);
    let saved = (await app.inject('/api/v1/export/backup.json')).json().data;

    assert.equal(saved.exercises[0].is_archived, true);
    assert.equal(saved.sets.length, 1);

    await request('DELETE', `workout-exercises/${link.id}`);
    saved = (await app.inject('/api/v1/export/backup.json')).json().data;
    assert.equal(saved.sets.length, 0);
    assert.equal(saved.workout_exercises.length, 0);
    assert.equal(saved.workouts.length, 1);

    await request('POST', `workouts/${workout.id}/exercises`, linkBody);
    await request('POST', `workout-exercises/${link.id}/sets`, setBody);
    await request('DELETE', `workouts/${workout.id}`);
    saved = (await app.inject('/api/v1/export/backup.json')).json().data;
    assert.equal(saved.workouts.length, 0);
    assert.equal(saved.workout_exercises.length, 0);
    assert.equal(saved.sets.length, 0);
    assert.equal(saved.exercises.length, 1);
  } finally {
    await app.close();
  }
});

test('テンプレート明細のPATCH後に差分保存が壊れない', async () => {
  const app = await createApp(':memory:');
  const state = fixture();
  const now = new Date().toISOString();
  const templateId = crypto.randomUUID();
  const templateExercise = {
    id: crypto.randomUUID(),
    template_id: templateId,
    exercise_id: state.exercises[0].id,
    order_index: 0,
    target_sets: 3,
    target_reps: 10,
    notes: '',
  };

  try {
    state.workout_templates.push({
      id: templateId,
      name: '胸の日',
      description: '',
      created_at: now,
      updated_at: now,
    });
    state.template_exercises.push(templateExercise);
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/import/backup',
          payload: backupPayload(state, 0),
        })
      ).statusCode,
      HTTP_STATUS.OK,
    );

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/template-exercises/${templateExercise.id}`,
      payload: { target_sets: 4 },
    });

    assert.equal(patched.statusCode, HTTP_STATUS.OK);
    const loaded = (await app.inject('/api/v1/bootstrap')).json();
    const currentItem = loaded.template_exercises[0];
    const changed = await app.inject({
      method: 'POST',
      url: '/api/v1/mutations',
      payload: {
        mutation_id: crypto.randomUUID(),
        before: {
          ...emptyState(),
          template_exercises: [currentItem],
        },
        after: {
          ...emptyState(),
          template_exercises: [{ ...currentItem, target_sets: 5 }],
        },
      },
    });

    assert.equal(changed.statusCode, HTTP_STATUS.OK, changed.body);

    const exercisePatched = await app.inject({
      method: 'PATCH',
      url: `/api/v1/exercises/${state.exercises[0].id}`,
      payload: { equipment: 'cardio', tracking_type: 'cardio' },
    });

    assert.equal(
      exercisePatched.statusCode,
      HTTP_STATUS.OK,
      exercisePatched.body,
    );
    assert.equal(
      (await app.inject('/api/v1/record-day?date=2026-11-01')).json().sets[0]
        .is_completed,
      false,
    );
  } finally {
    await app.close();
  }
});

test('履歴APIは文字列クエリのlimitを受け付け範囲外の値を拒否する', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const saved = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: backupPayload(fixture(), 0),
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);
  const ok = await app.inject('/api/v1/history?completion=all&limit=40');

  assert.equal(ok.statusCode, HTTP_STATUS.OK, ok.body);
  assert.ok(ok.json().workouts.length > 0);
  for (const invalid of ['0', '201', 'abc']) {
    const res = await app.inject(`/api/v1/history?limit=${invalid}`);

    assert.equal(res.statusCode, HTTP_STATUS.BAD_REQUEST);
  }
});

test('エクスポートAPIはgzip圧縮に対応し、記録日APIはETag一致時に304を返す', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());
  const state = fixture();

  state.workouts[0].notes = '長いメモ'.repeat(400);
  const saved = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: backupPayload(state, 0),
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);

  const gzippedBackup = await app.inject({
    url: '/api/v1/export/backup.json',
    headers: { 'accept-encoding': 'gzip' },
  });

  assert.equal(gzippedBackup.statusCode, HTTP_STATUS.OK);
  assert.equal(gzippedBackup.headers['content-encoding'], 'gzip');
  const parsedBackup = JSON.parse(
    gunzipSync(gzippedBackup.rawPayload).toString('utf8'),
  );

  assert.equal(parsedBackup.data.workouts[0].notes, state.workouts[0].notes);

  const day = await app.inject('/api/v1/record-day?date=2026-11-01');

  assert.equal(day.statusCode, HTTP_STATUS.OK);
  const etag = String(day.headers.etag);
  const notModified = await app.inject({
    url: '/api/v1/record-day?date=2026-11-01',
    headers: { 'if-none-match': etag },
  });

  assert.equal(notModified.statusCode, HTTP_STATUS.NOT_MODIFIED);
  assert.equal(notModified.body, '');
});

test('更新系エラーログは正当なUUIDのmutation_idのみ構造化ログへ記録し不正値は除外する', async (t) => {
  const entries: Array<Record<string, unknown>> = [];
  const app = Fastify({
    logger: {
      level: 'warn',
      stream: {
        write(chunk: string) {
          entries.push(JSON.parse(chunk) as Record<string, unknown>);
        },
      },
    },
  });

  t.after(() => app.close());
  registerErrorHandler(app);
  app.post('/internal', async () => {
    throw new Error('db failure');
  });
  app.post('/conflict', async () => {
    throw conflictError('競合しました');
  });
  await app.ready();

  const validId = crypto.randomUUID();
  const internalRes = await app.inject({
    method: 'POST',
    url: '/internal',
    payload: { mutation_id: validId },
  });

  assert.equal(internalRes.statusCode, HTTP_STATUS.INTERNAL_ERROR);

  const conflictRes = await app.inject({
    method: 'POST',
    url: '/conflict',
    payload: { mutation_id: validId },
  });

  assert.equal(conflictRes.statusCode, HTTP_STATUS.CONFLICT);

  const invalidRes = await app.inject({
    method: 'POST',
    url: '/conflict',
    payload: { mutation_id: 'not-a-uuid\ninjected' },
  });

  assert.equal(invalidRes.statusCode, HTTP_STATUS.CONFLICT);

  const errorLog = entries.find((entry) => entry.level === 50);
  const warnLogs = entries.filter((entry) => entry.level === 40);

  assert.equal(errorLog?.mutationId, validId);
  assert.equal(warnLogs.length, 1);
  assert.equal(warnLogs[0]?.mutationId, validId);
  assert.equal(warnLogs[0]?.code, 'CONFLICT');
  assert.equal(warnLogs[0]?.status, HTTP_STATUS.CONFLICT);
});
