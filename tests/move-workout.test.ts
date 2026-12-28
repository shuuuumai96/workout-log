import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture';
import { moveWorkout } from '../frontend/src/features/record/moveWorkout';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState';
import { TEXT_MAX_LENGTH } from '../shared/schemas';
import { reconcileReapply } from '../shared/workoutMerge';

test('日付だけの移動はID・セット値・メモを保持し、不正な日付は変更前に拒否する', () => {
  const data = fixture();
  const original = structuredClone(data);

  assert.throws(
    () => moveWorkout(data, data.workouts[0].id, '2026-02-30'),
    /日付/,
  );
  assert.deepEqual(data, original);
  moveWorkout(data, data.workouts[0].id, '2026-10-31');
  assert.equal(data.workouts[0].local_date, '2026-10-31');
  assert.equal(data.workouts[0].id, original.workouts[0].id);
  assert.deepEqual(data.sets, original.sets);
  assert.equal(data.workouts[0].notes, original.workouts[0].notes);
  ValidatedAppState.fromRaw(data);
});

test('移動先の同種目へセットを追記し、両方のメモとセットIDを保持する', () => {
  const data = fixture();
  const source = data.workouts[0];
  const target = {
    ...source,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
    notes: '移動先メモ',
  };
  const link = {
    ...data.workout_exercises[0],
    id: crypto.randomUUID(),
    session_id: target.id,
    notes: '移動先種目メモ',
  };
  const set = {
    ...data.sets[0],
    id: crypto.randomUUID(),
    workout_exercise_id: link.id,
    weight_kg: 50,
  };

  data.workout_exercises[0].notes = '移動元種目メモ';
  data.workouts.push(target);
  data.workout_exercises.push(link);
  data.sets.push(set);
  const ids = data.sets.map((row) => row.id).sort();

  moveWorkout(data, source.id, target.local_date);
  assert.equal(data.workouts.length, 1);
  assert.equal(data.workout_exercises.length, 1);
  assert.deepEqual(data.sets.map((row) => row.id).sort(), ids);
  assert.equal(data.sets[0].set_index, 1);
  assert.equal(data.sets[1].set_index, 0);
  assert.equal(data.sets[1].weight_kg, 50);
  assert.match(target.notes, /移動先メモ\n\n記録/);
  assert.match(link.notes, /移動先種目メモ\n\n移動元種目メモ/);
  ValidatedAppState.fromRaw(data);
});

test('統合後のメモが上限を超える場合は状態を変更せずに拒否する', () => {
  const data = fixture();
  const source = data.workouts[0];
  const target = {
    ...source,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
    notes: 'あ'.repeat(TEXT_MAX_LENGTH - 10),
  };

  source.notes = 'い'.repeat(20);
  data.workouts.push(target);
  const snapshot = structuredClone(data);

  assert.throws(() => moveWorkout(data, source.id, target.local_date), /文字/);
  assert.deepEqual(data, snapshot);
});

test('再適用時の整合処理で削除された親を復元し、同日の重複記録を統合する', () => {
  const latest = fixture();
  const draft = structuredClone(latest);
  const extraWorkout = {
    ...latest.workouts[0],
    id: crypto.randomUUID(),
    notes: '別端末のメモ',
  };
  const extraLink = {
    ...latest.workout_exercises[0],
    id: crypto.randomUUID(),
    session_id: extraWorkout.id,
  };
  const extraSet = {
    ...latest.sets[0],
    id: crypto.randomUUID(),
    workout_exercise_id: extraLink.id,
    weight_kg: 55,
  };

  draft.workouts.push(extraWorkout);
  draft.workout_exercises.push(extraLink);
  draft.sets.push(extraSet);

  const proposed = structuredClone(latest);

  proposed.sets.push(extraSet);
  reconcileReapply(proposed, draft, new Date().toISOString());

  assert.equal(proposed.workouts.length, 1);
  assert.equal(proposed.workout_exercises.length, 1);
  assert.equal(proposed.sets.length, 2);
  ValidatedAppState.fromRaw(proposed);
});

test('移動元に同日複数ブロックの種目があっても、移動先に無い種目は別ブロックのまま保持する', () => {
  const data = fixture();
  const bench = data.exercises[0];
  const squat = {
    ...bench,
    id: crypto.randomUUID(),
    name: 'フロントスクワット',
  };
  const source = data.workouts[0];
  const firstBlock = data.workout_exercises[0];
  const secondBlock = {
    ...firstBlock,
    id: crypto.randomUUID(),
    order_index: 1,
    notes: '2回目メモ',
  };
  const secondSet = {
    ...data.sets[0],
    id: crypto.randomUUID(),
    workout_exercise_id: secondBlock.id,
    set_index: 0,
    weight_kg: 35,
  };
  const target = {
    ...source,
    id: crypto.randomUUID(),
    local_date: '2026-11-02',
    notes: '移動先メモ',
  };
  const targetLink = {
    ...firstBlock,
    id: crypto.randomUUID(),
    session_id: target.id,
    exercise_id: squat.id,
    order_index: 0,
    notes: '',
  };
  const targetSet = {
    ...data.sets[0],
    id: crypto.randomUUID(),
    workout_exercise_id: targetLink.id,
    set_index: 0,
    weight_kg: 60,
  };

  firstBlock.notes = '1回目メモ';
  data.exercises.push(squat);
  data.workouts.push(target);
  data.workout_exercises.push(secondBlock, targetLink);
  data.sets.push(secondSet, targetSet);

  moveWorkout(data, source.id, target.local_date);

  const mergedLinks = data.workout_exercises
    .filter((row) => row.session_id === target.id)
    .sort((a, b) => a.order_index - b.order_index);

  assert.equal(data.workouts.length, 1);
  assert.deepEqual(
    mergedLinks.map((row) => [row.id, row.order_index, row.notes]),
    [
      [targetLink.id, 0, ''],
      [firstBlock.id, 1, '1回目メモ'],
      [secondBlock.id, 2, '2回目メモ'],
    ],
  );
  assert.equal(
    data.sets.find((row) => row.id === secondSet.id)?.workout_exercise_id,
    secondBlock.id,
  );
  ValidatedAppState.fromRaw(data);
});
