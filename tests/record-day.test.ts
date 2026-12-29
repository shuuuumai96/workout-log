import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personalBestKinds, repsBucketKey } from '../shared/personalBest';
import type { ExercisePreviousData } from '../shared/schemas';
import { REST_SECONDS } from '../shared/setFields';
import { emptyState } from '../shared/state';
import { readSupersetPairs, toggleSupersetPair } from '../shared/superset';
import { groupRecordDisplayBlocks } from '../frontend/src/features/record/displayBlocks';
import {
  indexScopedRecordDay,
  recordDay,
} from '../frontend/src/features/record/recordDay';
import {
  buildSetFieldSpec,
  deleteSetFromDraft,
  deleteWorkoutExercise,
  deleteWorkoutSession,
  reorderExerciseSets,
  reorderWorkoutExercises,
  restoreDeletedSet,
  saveExerciseSettingNote,
  stepSetReps,
  stepSetWeight,
  updateExerciseRestSeconds,
} from '../frontend/src/features/record/recordMutations';
import {
  clonedSet,
  copyableSetValues,
  selectExerciseOnDate,
} from '../frontend/src/journal/recordState';
import { buildExerciseContext } from '../frontend/src/lib/localQueries';
import { summarizeTemplates } from '../frontend/src/lib/templateCatalog';
import { fixture } from './helpers/fixture';

function buildPreviousMap(
  data: ReturnType<typeof fixture>,
  date: string,
): Map<string, ExercisePreviousData> {
  return new Map(
    data.exercises.map((exercise) => [
      exercise.id,
      buildExerciseContext(data, date, exercise.id),
    ]),
  );
}

test('同じ日のセット入力は本番の indexScopedRecordDay 索引を再利用し、番号順・実施済み・自己ベストを更新する', () => {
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

  const index = indexScopedRecordDay(data, date, buildPreviousMap(data, date));
  const before = recordDay(index, data.sets).entries[0];
  const edited = { ...first, weight_kg: 50, reps: 10, is_completed: true };
  const after = recordDay(index, [previous, second, edited]).entries[0];

  assert.equal(before.completeCount, 0);
  assert.equal(after.completeCount, 1);
  assert.deepEqual(after.sets, [edited, second]);
  assert.deepEqual([...after.bestKindsBySetId.keys()], [first.id]);
  assert.deepEqual(after.bestKinds, ['weight', 'estimated_1rm']);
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

  const previousMap = buildPreviousMap(data, date);
  const singleIndex = indexScopedRecordDay(data, date, previousMap);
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
  const multiIndex = indexScopedRecordDay(data, date, previousMap);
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

  // スーパーセット編成の単体テスト
  toggleSupersetPair(data.settings, today.id, bikeFirst.id, todayBench.id);
  const blocks = groupRecordDisplayBlocks(
    multiEntries,
    readSupersetPairs(data.settings, today.id),
  );

  assert.equal(blocks[0].kind, 'superset');
  assert.equal(blocks[1].kind, 'single');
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

test('recordMutations は境界外操作・孤児復元・重複復元・セッション削除の不変条件を保つ', () => {
  const draft = fixture();
  const workout = draft.workouts[0];
  const link = draft.workout_exercises[0];
  const set0 = draft.sets[0];
  const set1 = { ...set0, id: 'set-1', set_index: 1, weight_kg: 70 };

  draft.sets.push(set1);

  // 境界外並替は false で無害に拒否
  assert.equal(reorderExerciseSets(draft, link.id, 0, -1), false);
  assert.equal(reorderExerciseSets(draft, link.id, 1, 1), false);
  assert.equal(reorderExerciseSets(draft, link.id, 0, 1), true);
  assert.deepEqual(
    draft.sets
      .filter((row) => row.workout_exercise_id === link.id)
      .sort((a, b) => a.set_index - b.set_index)
      .map((row) => [row.id, row.set_index]),
    [
      [set1.id, 0],
      [set0.id, 1],
    ],
  );

  // セット削除と冪等復元・親リンク欠落時の孤児復元拒否
  const snapshot = { ...set1 };

  deleteSetFromDraft(draft, snapshot.id);
  assert.equal(draft.sets.length, 1);
  assert.equal(draft.sets[0].set_index, 0);

  assert.equal(restoreDeletedSet(draft, snapshot), true);
  assert.equal(restoreDeletedSet(draft, snapshot), false);
  assert.equal(
    restoreDeletedSet(draft, {
      ...snapshot,
      id: 'orphan-set',
      workout_exercise_id: 'missing-link',
    }),
    false,
  );

  // 数値刻みと異常休憩秒数のクランプ
  assert.equal(
    stepSetWeight({ ...set0, weight_kg: 0 }, 'weight_kg', -1, 'kg'),
    0,
  );
  assert.equal(stepSetReps({ ...set0, reps: 0 }, -1), 0);
  const spec = buildSetFieldSpec(
    { ...set0, duration_seconds: 90 },
    'duration_seconds',
    'kg',
    'minutes',
  );

  assert.equal(spec.displayValue, 1.5);
  assert.equal(spec.toStored(1.5), 90);

  updateExerciseRestSeconds(draft, link.id, link.exercise_id, 99_999);
  assert.equal(draft.workout_exercises[0].rest_seconds, REST_SECONDS.maximum);
  updateExerciseRestSeconds(draft, link.id, link.exercise_id, Number.NaN);
  assert.equal(draft.workout_exercises[0].rest_seconds, REST_SECONDS.maximum);

  // 種目並替と削除時のスーパーセット掃除
  const secondLink = { ...link, id: 'link-2', order_index: 1 };

  draft.workout_exercises.push(secondLink);
  toggleSupersetPair(draft.settings, workout.id, link.id, secondLink.id);
  assert.equal(reorderWorkoutExercises(draft, workout.id, 0, -1), false);
  assert.equal(reorderWorkoutExercises(draft, workout.id, 0, 1), true);
  deleteWorkoutExercise(draft, secondLink.id);
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), []);

  // セッション削除は配下リンク・セット・スーパーセットを孤児なく全消去
  deleteWorkoutSession(draft, workout.id);
  assert.equal(draft.workouts.length, 0);
  assert.equal(draft.workout_exercises.length, 0);
  assert.equal(draft.sets.length, 0);
});

test('summarizeTemplates は種目順を保ち O(N+M) で一貫した区切り字幕を組み立てる', () => {
  const base = fixture();
  const [ex1] = base.exercises;
  const ex2 = { ...ex1, id: 'ex-2', name: 'インクラインプレス' };
  const summaries = summarizeTemplates(
    [
      {
        id: 'tpl-1',
        name: '胸の日',
        description: '',
        created_at: ex1.created_at,
        updated_at: ex1.updated_at,
      },
      {
        id: 'tpl-empty',
        name: '空テンプレート',
        description: '',
        created_at: ex1.created_at,
        updated_at: ex1.updated_at,
      },
    ],
    [
      {
        id: 'te-2',
        template_id: 'tpl-1',
        exercise_id: ex2.id,
        order_index: 1,
        target_sets: 3,
        target_reps: 10,
        notes: '',
      },
      {
        id: 'te-1',
        template_id: 'tpl-1',
        exercise_id: ex1.id,
        order_index: 0,
        target_sets: 3,
        target_reps: 10,
        notes: '',
      },
    ],
    [ex1, ex2],
  );

  assert.equal(summaries[0].subtitle, `${ex1.name} · ${ex2.name}`);
  assert.equal(summaries[1].subtitle, '種目なし');
});

test('personalBestKinds は重量・推定1RM・同重量最多回数・自重最多回数を種目区分ごとに判定する', () => {
  const data = fixture();
  const [weighted] = data.exercises;
  const [baseSet] = data.sets;
  const baseline = {
    previousMaximum: 60,
    previousMaxEstimated1rm: 75, // 60 * (1 + 10 / 40) = 75
    previousMaxRepsByWeight: {
      [repsBucketKey(50)]: 10,
      [repsBucketKey(60)]: 10,
    },
  };

  // 同重量で回数更新 → reps PR のみ（50 * (1 + 12/40) = 65 <= 75）
  assert.deepEqual(
    personalBestKinds(
      { ...baseSet, weight_kg: 50, reps: 12, is_completed: true },
      weighted,
      baseline,
    ),
    ['reps'],
  );

  // 重量は過去最高以下だが推定1RMと同重量回数を更新（60 * (1 + 12/40) = 78 > 75）
  assert.deepEqual(
    personalBestKinds(
      { ...baseSet, weight_kg: 60, reps: 12, is_completed: true },
      weighted,
      baseline,
    ),
    ['estimated_1rm', 'reps'],
  );

  // 新重量 65kg × 10回 → 重量PR + 推定1RM PR（同重量の過去実績なしなので reps は対象外）
  assert.deepEqual(
    personalBestKinds(
      { ...baseSet, weight_kg: 65, reps: 10, is_completed: true },
      weighted,
      baseline,
    ),
    ['weight', 'estimated_1rm'],
  );

  // ウォームアップや未完了は対象外
  assert.deepEqual(
    personalBestKinds(
      {
        ...baseSet,
        weight_kg: 80,
        reps: 10,
        set_type: 'warmup',
        is_completed: true,
      },
      weighted,
      baseline,
    ),
    [],
  );

  // 自重種目は重量未入力の最多回数のみ判定
  const bodyweight = {
    ...weighted,
    equipment: 'bodyweight' as const,
  };

  assert.deepEqual(
    personalBestKinds(
      { ...baseSet, weight_kg: null, reps: 15, is_completed: true },
      bodyweight,
      {
        previousMaximum: null,
        previousMaxEstimated1rm: null,
        previousMaxRepsByWeight: { [repsBucketKey(null)]: 12 },
      },
    ),
    ['reps'],
  );

  // saveExerciseSettingNote は前後空白をトリムして保存する
  saveExerciseSettingNote(data, weighted.id, '  ラック高さ4  ');
  assert.equal(data.exercises[0].setting_note, 'ラック高さ4');
});
