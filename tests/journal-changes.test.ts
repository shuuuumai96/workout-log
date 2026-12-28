import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../backend/db/store.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { ResourceService } from '../backend/services/resources.js';
import {
  applyJournalChanges,
  journalChanges,
} from '../shared/journalChanges.js';
import { emptyState } from '../shared/state.js';
import { fixture } from './helpers/fixture.js';

test('個別更新と差分保存は対象外の行を維持し、古い全体置換と同一行の競合を拒否する', () => {
  const store = new Store(':memory:');
  const resources = new ResourceService(store);

  try {
    const original = fixture();
    const revision = store.replaceBackupState(
      ValidatedAppState.fromRaw(original),
      Revision.INITIAL,
    );
    const draft = structuredClone(original);

    draft.sets[0].reps = 20;
    store.db.run(`
      CREATE TRIGGER keep_exercises BEFORE DELETE ON exercises
      BEGIN SELECT RAISE(ABORT, 'unexpected delete'); END;
    `);
    resources.update('exercises', original.exercises[0].id, {
      name: '変更後',
    });
    const edit = journalChanges(original, draft);

    assert.equal(
      store.applyMutations(
        { mutation_id: crypto.randomUUID(), ...edit },
        '保存競合',
      ).value,
      revision.value + 2,
    );
    const saved = store.readBackupState();

    assert.equal(saved.exercises[0].name, '変更後');
    assert.equal(saved.sets[0].reps, 20);
    assert.throws(
      () =>
        store.replaceBackupState(ValidatedAppState.fromRaw(original), revision),
      { code: 'CONFLICT' },
    );
    assert.throws(
      () =>
        store.applyMutations(
          { mutation_id: crypto.randomUUID(), ...edit },
          '保存競合',
        ),
      { code: 'CONFLICT' },
    );
    assert.equal(store.revision().value, revision.value + 2);
  } finally {
    store.close();
  }
});

test('親の削除に失敗すると、先に削除した子と更新番号も元に戻る', () => {
  const store = new Store(':memory:');
  const resources = new ResourceService(store);

  try {
    const original = fixture();
    const revision = store.replaceBackupState(
      ValidatedAppState.fromRaw(original),
      Revision.INITIAL,
    );

    store.db.run(`
      CREATE TRIGGER reject_parent BEFORE DELETE ON workout_sessions
      BEGIN SELECT RAISE(ABORT, 'parent delete failed'); END;
    `);
    assert.throws(
      () => resources.delete('workouts', original.workouts[0].id),
      /parent delete failed/,
    );
    assert.deepEqual(store.readBackupState(), original);
    assert.equal(store.revision().value, revision.value);
  } finally {
    store.close();
  }
});

test('設定に競合があると、先に照合したセットの差分も反映しない', () => {
  const before = fixture();

  before.settings.theme = 'system';
  const draft = structuredClone(before);

  draft.settings.theme = 'dark';
  draft.sets[0].reps = 12;
  const current = structuredClone(before);

  current.settings.theme = 'light';
  const original = structuredClone(current);

  assert.equal(
    applyJournalChanges(current, journalChanges(before, draft)),
    false,
  );
  assert.deepEqual(current, original);
});

test('並べ替えが混ざっても、追加・更新・削除した行を旧値・新値それぞれの順序で抽出する', () => {
  const base = fixture();
  const original = base.sets[0];
  const removed = { ...original, id: crypto.randomUUID(), set_index: 1 };
  const unchanged = { ...original, id: crypto.randomUUID(), set_index: 2 };
  const { reps, ...remainingFields } = unchanged;
  const added = { ...original, id: crypto.randomUUID(), set_index: 3 };
  const updated = { ...original, reps: 12 };

  const before = { ...base, sets: [removed, unchanged, original] };
  const after = {
    ...base,
    sets: [added, updated, { ...remainingFields, reps }],
  };

  assert.deepEqual(journalChanges(before, after), {
    before: { ...emptyState(), sets: [removed, original] },
    after: { ...emptyState(), sets: [added, updated] },
  });
});

test('個別CRUDの作成・更新は単一トランザクションで反映し、applied_mutations に使い捨て履歴を残さない', () => {
  const store = new Store(':memory:');
  const resources = new ResourceService(store);

  try {
    const base = fixture();
    const created = resources.create('exercises', base.exercises[0]);

    assert.equal(created.id, base.exercises[0].id);
    assert.equal(store.revision().value, 1);
    assert.throws(() => resources.create('exercises', base.exercises[0]), {
      code: 'VALIDATION_ERROR',
    });

    const updated = resources.update('exercises', created.id, {
      name: 'ベンチプレス改',
    });

    assert.equal(updated.name, 'ベンチプレス改');
    assert.equal(store.revision().value, 2);

    const mutationCount = store.db
      .query<{ count: number }, []>(
        'SELECT COUNT(*) AS count FROM applied_mutations',
      )
      .get()?.count;

    assert.equal(mutationCount, 0);
  } finally {
    store.close();
  }
});
