import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../shared/state';
import {
  DEFAULT_EXERCISES,
  exerciseChoices,
  materializeExercise,
} from '../frontend/src/features/exercises/exerciseCatalog';
import { muscleGroups, normalizeSearchText } from '../frontend/src/lib/labels';

test('空の記録でも全部位の標準種目を表示し、記録データは変更しない', () => {
  const data = emptyState();
  const before = structuredClone(data);
  const choices = exerciseChoices(data);

  for (const group of muscleGroups) {
    assert.ok(
      choices.filter((choice) => choice.muscle_group === group).length >= 3,
    );
  }

  assert.ok(choices.some((choice) => choice.name === 'ベンチプレス'));
  assert.ok(choices.some((choice) => choice.name === 'スクワット'));
  assert.deepEqual(data, before);
  assert.ok(Object.isFrozen(DEFAULT_EXERCISES));
  assert.ok(DEFAULT_EXERCISES.every(Object.isFrozen));
});

test('選んだ標準種目だけを登録し、同じ候補の再選択は同じIDを返す', () => {
  const data = emptyState();
  const choice = exerciseChoices(data).find(
    (row) => row.name === 'ベンチプレス',
  )!;
  const snapshot = structuredClone(DEFAULT_EXERCISES);
  const exercise = materializeExercise(data, choice);

  assert.equal(data.exercises.length, 1);
  assert.match(exercise.id, /^[0-9a-f-]{36}$/);
  assert.ok(Number.isFinite(Date.parse(exercise.created_at)));
  assert.equal(materializeExercise(data, choice), exercise);
  assert.equal(data.exercises.length, 1);
  assert.equal(
    exerciseChoices(data).filter((row) => row.name === 'ベンチプレス').length,
    1,
  );
  assert.deepEqual(DEFAULT_EXERCISES, snapshot);
});

test('登録済み種目の分類と設定を上書きせず、古い候補でもIDで再利用する', () => {
  const data = emptyState();
  const choice = exerciseChoices(data).find(
    (row) => row.name === 'ベンチプレス',
  )!;
  const saved = materializeExercise(data, choice);

  saved.muscle_group = '全身';
  saved.is_favorite = true;
  const existingChoice = exerciseChoices(data).find(
    (row) => row.existing?.id === saved.id,
  )!;

  saved.name = '自分のベンチプレス';
  assert.equal(materializeExercise(data, existingChoice), saved);
  assert.equal(saved.name, '自分のベンチプレス');
  assert.equal(saved.muscle_group, '全身');
  assert.equal(saved.is_favorite, true);
  assert.equal(data.exercises.length, 1);
});

test('非表示の種目を標準候補として復活させない', () => {
  const data = emptyState();
  const choice = exerciseChoices(data).find(
    (row) => row.name === 'ベンチプレス',
  )!;
  const saved = materializeExercise(data, choice);

  saved.is_archived = true;
  assert.ok(
    !exerciseChoices(data).some(
      (row) => row.name === saved.name && row.equipment === saved.equipment,
    ),
  );
  assert.throws(() => materializeExercise(data, choice), /非表示/);
  assert.equal(data.exercises.length, 1);
});

test('同じ名前でも器具が異なる場合は別種目にする', () => {
  const data = emptyState();
  const choice = exerciseChoices(data).find(
    (row) => row.name === 'ベンチプレス',
  )!;
  const saved = materializeExercise(data, {
    ...choice,
    equipment: 'smith_machine',
  });
  const freeWeight = materializeExercise(data, choice);

  assert.notEqual(saved.id, freeWeight.id);
  assert.equal(saved.equipment, 'smith_machine');
  assert.equal(freeWeight.equipment, 'barbell');
});

test('有酸素・アシスト種目の記録方式を正しく登録する', () => {
  const data = emptyState();
  const choices = exerciseChoices(data);
  const cardio = materializeExercise(
    data,
    choices.find((row) => row.name === 'ランニング')!,
  );
  const assisted = materializeExercise(
    data,
    choices.find((row) => row.name === 'アシスト懸垂')!,
  );

  assert.equal(cardio.tracking_type, 'cardio');
  assert.equal(cardio.uses_assistance, false);
  assert.equal(assisted.tracking_type, 'strength');
  assert.equal(assisted.uses_assistance, true);
  assert.equal(data.exercises.length, 2);
});

test('検索正規化でひらがな・半角カタカナ・大文字小文字の揺らぎを吸収する', () => {
  assert.equal(
    normalizeSearchText('べんちぷれす'),
    normalizeSearchText('ベンチプレス'),
  );
  assert.equal(normalizeSearchText('ﾍﾞﾝﾁ'), normalizeSearchText('べんち'));
  assert.equal(normalizeSearchText(' ＲＤＬ '), normalizeSearchText('rdl'));
});
