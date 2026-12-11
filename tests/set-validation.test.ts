import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../backend/app.js';
import { HTTP_STATUS } from '../shared/httpStatus.js';
import { createBackup } from '../backend/services/transfer.js';
import { APPLICATION_VERSION } from '../backend/version.js';
import { emptyState } from '../shared/state.js';
import { fixture } from './helpers/fixture.js';

const invalidInputs = [
  { name: '負の重量', patch: { weight_kg: -0.001 } },
  { name: '文字列の重量', patch: { weight_kg: '42.5' } },
  { name: '負のRIR', patch: { rir: -1 } },
  { name: '小数のRIR', patch: { rir: 0.5 } },
  { name: '小数の回数', patch: { reps: 1.5 } },
  { name: '小数秒', patch: { duration_seconds: 60.5 } },
  { name: '未知の傾斜単位', patch: { incline_unit: 'radians' } },
];

test('不正なセット入力を拒否し、記録と更新番号を維持する', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());

  const data = fixture();
  const seeded = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: {
      backup: createBackup(data, APPLICATION_VERSION),
      confirm: true,
      revision: 0,
    },
  });

  assert.equal(seeded.statusCode, HTTP_STATUS.OK, seeded.body);

  for (const { name, patch } of invalidInputs) {
    await t.test(name, async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/mutations',
        payload: {
          mutation_id: crypto.randomUUID(),
          before: { ...emptyState(), sets: [data.sets[0]] },
          after: { ...emptyState(), sets: [{ ...data.sets[0], ...patch }] },
        },
      });

      assert.equal(response.statusCode, HTTP_STATUS.BAD_REQUEST, response.body);
      const day = await app.inject('/api/v1/record-day?date=2026-11-01');

      assert.equal(day.statusCode, HTTP_STATUS.OK, day.body);
      assert.equal(day.json().revision, 1);
      assert.deepEqual(day.json().sets, data.sets);
    });
  }
});

test('RIRの未入力と限界の0を区別し、重量0と1グラムを往復できる', async (t) => {
  const app = await createApp(':memory:');

  t.after(() => app.close());

  const data = fixture();
  const [first] = data.sets;

  first.weight_kg = 0;
  first.rir = null;
  data.sets.push({
    ...first,
    id: crypto.randomUUID(),
    set_index: first.set_index + 1,
    weight_kg: 0.001,
    rir: 0,
  });

  const saved = await app.inject({
    method: 'POST',
    url: '/api/v1/import/backup',
    payload: {
      backup: createBackup(data, APPLICATION_VERSION),
      confirm: true,
      revision: 0,
    },
  });

  assert.equal(saved.statusCode, HTTP_STATUS.OK, saved.body);
  const persisted = await app.inject('/api/v1/record-day?date=2026-11-01');

  assert.equal(persisted.statusCode, HTTP_STATUS.OK, persisted.body);
  assert.equal(persisted.json().revision, 1);
  assert.deepEqual(persisted.json().sets, data.sets);
});
