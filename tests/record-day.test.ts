import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  indexRecordDay,
  recordDay,
} from '../frontend/src/features/record/recordDay';
import {
  clonedSet,
  copyableSetValues,
  selectExerciseOnDate,
} from '../frontend/src/journal/recordState';
import { emptyState } from '../shared/state';
import { fixture } from './helpers/fixture';

test('同じ日のセット入力は過去の索引を再利用し、番号順・実施済み・自己ベストを更新する', () => {
  const data = fixture();
  const [previous] = data.sets;
  const date = '2026-11-02';
  const workout = {
    ...data.workouts[0],
    id: 'current-workout',
    local_date: date,
  };
  const link = {
    ...data.workout_exercises[0],
    id: 'current-link',
    session_id: workout.id,
  };
  const first = {
    ...previous,
    id: 'current-first',
    workout_exercise_id: link.id,
    is_completed: false,
    reps: null,
  };
  const second = { ...first, id: 'current-second', set_index: 1 };

  data.workouts.push(workout);
  data.workout_exercises.push(link);
  data.sets.push(second, first);

  const index = indexRecordDay(data, date);
  const before = recordDay(index, data.sets).entries[0];
  const edited = { ...first, weight_kg: 50, reps: 10, is_completed: true };
  const after = recordDay(index, [previous, second, edited]).entries[0];

  assert.equal(before.completeCount, 0);
  assert.equal(after.completeCount, 1);
  assert.deepEqual(after.sets, [edited, second]);
  assert.deepEqual([...after.bestSetIds], [first.id]);
  assert.equal(after.previousDate, data.workouts[0].local_date);
  assert.deepEqual(after.previousSets, [previous]);
  assert.equal(after.occurrenceLabel, undefined);
});

test('種目選択は末尾の未完了枠だけを再利用し、完了後や別種目の後では末尾に新枠を追加する', () => {
  const sample = fixture();
  const bike = {
    ...sample.exercises[0],
    id: 'bike',
    name: 'エアロバイク',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };
  const bench = { ...sample.exercises[0], id: 'bench', name: 'ベンチプレス' };
  const draft = emptyState();
  const date = '2026-11-29';

  draft.exercises.push(bike, bench);
  const firstBikeId = selectExerciseOnDate(draft, bike, date);

  assert.equal(selectExerciseOnDate(draft, bike, date), firstBikeId);
  assert.equal(draft.workout_exercises.length, 1);

  Object.assign(draft.sets[0], { duration_seconds: 300, is_completed: true });
  const benchId = selectExerciseOnDate(draft, bench, date);
  const secondBikeId = selectExerciseOnDate(draft, bike, date);

  assert.notEqual(secondBikeId, firstBikeId);
  assert.deepEqual(
    draft.workout_exercises.map((row) => [row.id, row.order_index]),
    [
      [firstBikeId, 0],
      [benchId, 1],
      [secondBikeId, 2],
    ],
  );

  assert.equal(selectExerciseOnDate(draft, bike, date), secondBikeId);
  const secondSet = draft.sets.find(
    (row) => row.workout_exercise_id === secondBikeId,
  )!;

  Object.assign(secondSet, { duration_seconds: 900, is_completed: true });
  const thirdBikeId = selectExerciseOnDate(draft, bike, date);

  assert.notEqual(thirdBikeId, secondBikeId);
  assert.equal(draft.workout_exercises.length, 4);
});

test('同日の複数枠に回数ラベルを付け、過去日の複数枠とも実施順で前回値を対応付ける', () => {
  const data = fixture();
  const bench = data.exercises[0];
  const bike = {
    ...bench,
    id: 'bike',
    name: 'エアロバイク',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };
  const pastWorkout = data.workouts[0];
  const pastBikeFirst = {
    ...data.workout_exercises[0],
    id: 'past-bike-1',
    exercise_id: bike.id,
    order_index: 0,
  };
  const pastBikeSecond = {
    ...pastBikeFirst,
    id: 'past-bike-2',
    order_index: 2,
  };
  const pastSetFirst = {
    ...data.sets[0],
    id: 'past-set-1',
    workout_exercise_id: pastBikeFirst.id,
    weight_kg: null,
    reps: null,
    duration_seconds: 300,
  };
  const pastSetSecond = {
    ...pastSetFirst,
    id: 'past-set-2',
    workout_exercise_id: pastBikeSecond.id,
    duration_seconds: 1200,
  };

  data.exercises.push(bike);
  data.workout_exercises[0].order_index = 1;
  data.workout_exercises.push(pastBikeSecond, pastBikeFirst);
  data.sets.push(pastSetSecond, pastSetFirst);

  const date = '2026-11-05';
  const today = { ...pastWorkout, id: 'today', local_date: date };
  const bikeFirst = {
    ...pastBikeFirst,
    id: 'today-bike-1',
    session_id: today.id,
    order_index: 0,
  };
  const todayBench = {
    ...data.workout_exercises[0],
    id: 'today-bench',
    session_id: today.id,
    order_index: 1,
  };
  const bikeFirstSet = {
    ...pastSetFirst,
    id: 'today-set-1',
    workout_exercise_id: bikeFirst.id,
  };

  data.workouts.push(today);
  data.workout_exercises.push(bikeFirst, todayBench);
  data.sets.push(bikeFirstSet);

  const singleIndex = indexRecordDay(data, date);
  const singleEntries = recordDay(singleIndex, data.sets).entries;

  assert.equal(singleEntries[0].occurrenceLabel, undefined);
  assert.deepEqual(singleEntries[0].previousSets, [pastSetFirst]);

  const bikeSecond = {
    ...bikeFirst,
    id: 'today-bike-2',
    order_index: 2,
  };
  const bikeThird = {
    ...bikeFirst,
    id: 'today-bike-3',
    order_index: 3,
  };

  data.workout_exercises.push(bikeSecond, bikeThird);
  const multiIndex = indexRecordDay(data, date);
  const multiEntries = recordDay(
    multiIndex,
    data.sets,
    data.workouts,
    singleEntries,
  ).entries;

  assert.deepEqual(
    multiEntries.map((entry) => entry.occurrenceLabel),
    ['1回目', undefined, '2回目', '3回目'],
  );
  assert.deepEqual(multiEntries[0].previousSets, [pastSetFirst]);
  assert.deepEqual(multiEntries[2].previousSets, [pastSetSecond]);
  assert.deepEqual(multiEntries[3].previousSets, [pastSetSecond]);
});

test('前回値の転記とセット複製は計測値だけを引き継ぎ、メモを上書き・複製しない', () => {
  const [source] = fixture().sets;

  source.weight_kg = 65;
  source.reps = 8;
  source.rir = 2;
  source.notes = '前回メモ';

  const values = copyableSetValues(source);

  assert.equal(values.weight_kg, 65);
  assert.equal(values.reps, 8);
  assert.equal(values.rir, 2);
  assert.equal('notes' in values, false);
  assert.equal('id' in values, false);

  const copied = clonedSet('next-link', 3, source);

  assert.notEqual(copied.id, source.id);
  assert.equal(copied.workout_exercise_id, 'next-link');
  assert.equal(copied.set_index, 3);
  assert.equal(copied.weight_kg, 65);
  assert.equal(copied.reps, 8);
  assert.equal(copied.is_completed, false);
  assert.equal(copied.notes, '');
});
