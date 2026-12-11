import {
  isSetRecorded,
  markChangedExerciseSets,
  markEditedSets,
} from '../shared/recordContent';
import { POUNDS_PER_KG } from '../shared/domain';
import { normalizeSetValues } from '../shared/storagePrecision';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../shared/state';
import {
  materializeExercise,
  exerciseChoices,
} from '../frontend/src/features/exercises/exerciseCatalog';
import { addToDate } from '../frontend/src/journal/recordState';
import { hasSetInput, withoutNewEmptyRecords } from '../shared/recordContent';
import { analytics } from '../shared/analytics';

test('閲覧用の空フォームは永続化対象外、入力とゼロ値は保存対象', () => {
  const before = emptyState();
  const draft = structuredClone(before);
  const exercise = materializeExercise(draft, exerciseChoices(draft)[0]);

  addToDate(draft, exercise, '2026-11-01');
  assert.deepEqual(withoutNewEmptyRecords(before, draft), before);
  assert.equal(hasSetInput(draft.sets[0]), false);
  assert.equal(
    analytics(draft, undefined, undefined, undefined, { completion: 'all' })[0]
      .sets,
    0,
  );
  draft.sets[0].weight_kg = 0;
  assert.equal(hasSetInput(draft.sets[0]), true);
  assert.equal(withoutNewEmptyRecords(before, draft).sets.length, 1);
  draft.sets[0].weight_kg = null;
  draft.sets[0].notes = 'メモ';
  assert.equal(hasSetInput(draft.sets[0]), true);
});
test('既存の空データを勝手に削除しない', () => {
  const data = emptyState();
  const exercise = materializeExercise(data, exerciseChoices(data)[0]);

  addToDate(data, exercise, '2026-11-01');
  assert.deepEqual(withoutNewEmptyRecords(data, data), data);
});

test('必須値の入力で記録済みになり、コピーも自動判定し、不足値へ戻すと入力途中になる', () => {
  const before = emptyState();
  const draft = structuredClone(before);
  const exercise = materializeExercise(draft, exerciseChoices(draft)[0]);

  addToDate(draft, exercise, '2026-11-01');
  assert.equal(isSetRecorded(draft.sets[0], exercise), false);
  draft.sets[0].weight_kg = 40;
  draft.sets[0].reps = 10;
  markEditedSets(before, draft);
  assert.equal(draft.sets[0].is_completed, true);
  const recorded = structuredClone(draft);

  draft.sets[0].reps = null;
  markEditedSets(recorded, draft);
  assert.equal(draft.sets[0].is_completed, false);
  exercise.equipment = 'bodyweight';
  draft.sets[0].weight_kg = null;
  draft.sets[0].reps = 10;
  assert.equal(isSetRecorded(draft.sets[0], exercise), true);
  exercise.uses_assistance = true;
  assert.equal(isSetRecorded(draft.sets[0], exercise), false);
  draft.sets[0].assistance_kg = 0;
  assert.equal(isSetRecorded(draft.sets[0], exercise), true);
  exercise.tracking_type = 'cardio';
  assert.equal(isSetRecorded(draft.sets[0], exercise), false);
  draft.sets[0].duration_seconds = 60;
  assert.equal(isSetRecorded(draft.sets[0], exercise), true);
});

test('種目の器具を変更すると過去のセットの実施済みも再判定し、保存精度へ丸める', () => {
  const before = emptyState();
  const exercise = materializeExercise(before, exerciseChoices(before)[0]);

  exercise.equipment = 'bodyweight';
  addToDate(before, exercise, '2026-11-01');
  before.sets[0].reps = 15;
  before.sets[0].is_completed = true;

  const draft = structuredClone(before);

  draft.exercises[0].equipment = 'barbell';
  markChangedExerciseSets(before, draft);
  assert.equal(draft.sets[0].is_completed, false);

  const normalized = normalizeSetValues({
    weight_kg: 100 / POUNDS_PER_KG,
    distance_km: 1.23456,
  });

  assert.equal(normalized.weight_kg, 45.359);
  assert.equal(normalized.distance_km, 1.235);
});
