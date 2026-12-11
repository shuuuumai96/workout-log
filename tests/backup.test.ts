import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../backend/app.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { createBackup } from '../backend/services/transfer.js';
import { APPLICATION_VERSION } from '../backend/version.js';
import {
  BACKUP_IMPORT_BODY_LIMIT,
  BACKUP_IMPORT_TOO_LARGE,
} from '../shared/exportFiles.js';
import { Backup } from '../shared/schemas.js';
import { emptyState } from '../shared/state.js';
import { fixture } from './helpers/fixture.js';

test('バックアップのプレビューと拒否は保存先を変えず、確定時に全データを復元する', async (t) => {
  const source = await createApp(':memory:');

  t.after(() => source.close());
  const destination = await createApp(':memory:');

  t.after(() => destination.close());

  const data = fixture();

  data.settings.weight_unit = 'lbs';
  const templateId = crypto.randomUUID();

  data.workout_templates.push({
    id: templateId,
    name: '脚の日',
    description: '通常メニュー',
    created_at: data.workouts[0].created_at,
    updated_at: data.workouts[0].updated_at,
  });
  data.template_exercises.push({
    id: crypto.randomUUID(),
    template_id: templateId,
    exercise_id: data.exercises[0].id,
    order_index: 0,
    target_sets: 3,
    target_reps: 10,
    notes: '目標',
  });
  const saved = await source.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: {
      backup: createBackup(data, APPLICATION_VERSION),
      confirm: true,
      revision: 0,
    },
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);

  const exported = await source.inject('/api/v1/export/backup.json');

  assert.equal(exported.statusCode, HTTP_STATUS.OK, exported.body);
  const backup = exported.json<typeof Backup.static>();

  assert.deepEqual(backup.data, data);

  const existing = fixture();
  const seeded = await destination.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: {
      backup: createBackup(existing, APPLICATION_VERSION),
      confirm: true,
      revision: 0,
    },
  });

  assert.equal(seeded.statusCode, HTTP_STATUS.OK, seeded.body);
  const read = async () => ({
    data: (await destination.inject('/api/v1/export/backup.json')).json().data,
    revision: (await destination.inject('/api/v1/bootstrap')).json().revision,
  });
  const restore = (body: typeof backup, confirm: boolean, revision = 1) =>
    destination.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: { backup: body, confirm, revision },
    });

  const preview = await restore(backup, false);

  assert.equal(preview.statusCode, HTTP_STATUS.OK, preview.body);
  assert.equal(preview.json().counts.sets, 1);
  assert.deepEqual(await read(), { data: existing, revision: 1 });

  const invalid = structuredClone(backup);

  invalid.data.sets[0].workout_exercise_id = crypto.randomUUID();
  const rejected = await restore(invalid, true);

  assert.equal(rejected.statusCode, HTTP_STATUS.BAD_REQUEST, rejected.body);
  assert.deepEqual(await read(), { data: existing, revision: 1 });

  const conflict = await restore(backup, true, 0);

  assert.equal(conflict.statusCode, HTTP_STATUS.CONFLICT, conflict.body);
  assert.deepEqual(await read(), { data: existing, revision: 1 });

  const restored = await restore(backup, true);

  assert.equal(restored.statusCode, HTTP_STATUS.OK, restored.body);
  assert.deepEqual(await read(), { data, revision: 2 });
});

test('日常の差分保存より大きな全件バックアップも復元できる', async (t) => {
  const source = await createApp(':memory:');
  const destination = await createApp(':memory:');

  t.after(() => source.close());
  t.after(() => destination.close());
  const data = fixture();
  const [set] = data.sets;
  const saved = await source.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: {
      backup: createBackup(data, APPLICATION_VERSION),
      confirm: true,
      revision: 0,
    },
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);
  const notes = 'x'.repeat(3900);

  for (let batch = 0; batch < 3; batch++) {
    const sets = Array.from({ length: 850 }, (_, index) => ({
      ...set,
      id: crypto.randomUUID(),
      set_index: batch * 850 + index + 1,
      notes,
    }));
    const updated = await source.inject({
      method: 'POST',
      url: '/api/v1/mutations',
      payload: {
        mutation_id: crypto.randomUUID(),
        before: emptyState(),
        after: { ...emptyState(), sets },
      },
    });

    assert.equal(updated.statusCode, HTTP_STATUS.OK, updated.body);
  }

  const exported = await source.inject('/api/v1/export/backup.json');

  assert.equal(exported.statusCode, HTTP_STATUS.OK);
  assert.ok(Buffer.byteLength(exported.body) > 10 * 1024 * 1024);
  const backup = exported.json<typeof Backup.static>();
  const restore = (confirm: boolean) =>
    destination.inject({
      method: 'POST',
      url: '/api/v1/import/backup',
      payload: { backup, confirm, revision: 0 },
    });
  const preview = await restore(false);

  assert.equal(preview.statusCode, HTTP_STATUS.OK, preview.body);
  assert.equal(preview.json().counts.sets, 2551);
  const restored = await restore(true);

  assert.equal(restored.statusCode, HTTP_STATUS.OK, restored.body);
  const read = await destination.inject('/api/v1/export/backup.json');

  assert.deepEqual(read.json().data, backup.data);

  const oversized = await destination.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    headers: {
      'content-type': 'application/json',
      'content-length': String(BACKUP_IMPORT_BODY_LIMIT + 1),
    },
    payload: '{}',
  });

  assert.equal(oversized.statusCode, HTTP_STATUS.PAYLOAD_TOO_LARGE);
  assert.equal(oversized.json().error.message, BACKUP_IMPORT_TOO_LARGE);
});
