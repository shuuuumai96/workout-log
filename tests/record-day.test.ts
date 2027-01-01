import { test } from 'node:test';
import assert from 'node:assert/strict';
import { personalBestKinds, repsBucketKey } from '../shared/personalBest';
import type { ExercisePreviousData } from '../shared/schemas';
import { REST_SECONDS } from '../shared/setFields';
import { emptyState } from '../shared/state';
import { readSupersetPairs, toggleSupersetPair } from '../shared/superset';
import { buildWarmupSets, resolveWarmupTargetWeight } from '../shared/warmup';
import { groupRecordDisplayBlocks } from '../frontend/src/features/record/displayBlocks';
import {
  indexScopedRecordDay,
  recordDay,
} from '../frontend/src/features/record/recordDay';
import {
  buildSetFieldSpec,
  captureWorkoutExerciseSnapshot,
  captureWorkoutSessionSnapshot,
  deleteSetFromDraft,
  deleteWorkoutExercise,
  deleteWorkoutSession,
  prependWarmupSets,
  reorderExerciseSets,
  reorderWorkoutExercises,
  replaceWorkoutExercise,
  restoreDeletedSet,
  restoreDeletedWorkoutExercise,
  restoreDeletedWorkoutSession,
  saveExerciseSettingNote,
  stepSetReps,
  stepSetWeight,
  updateExerciseRestSeconds,
} from '../frontend/src/features/record/recordMutations';
import {
  captureTemplateSnapshot,
  clonedSet,
  copyableSetValues,
  copyDayMenuToDate,
  deleteTemplate,
  restoreDeletedTemplate,
  selectExerciseOnDate,
} from '../frontend/src/journal/recordState';
import {
  BACKUP_STALE_DAYS,
  evaluateBackupStatus,
  recordBackupCompleted,
} from '../frontend/src/lib/backupReminder';
import { daysAgoLabel } from '../frontend/src/lib/dates';
import { formatSetSummary } from '../frontend/src/lib/setSummary';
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

test('ウォームアップ生成・種目差し替え・過去日メニュー複製・バックアップ鮮度判定が正しく動作する', () => {
  // 1. ウォームアップセット生成（kg / lbs）
  assert.deepEqual(buildWarmupSets(100, 'kg'), [
    { weight_kg: 40, reps: 8 },
    { weight_kg: 60, reps: 5 },
    { weight_kg: 80, reps: 3 },
  ]);
  assert.deepEqual(buildWarmupSets(0, 'kg'), []);
  const lbsSteps = buildWarmupSets(100, 'lbs');

  assert.equal(lbsSteps.length, 3);
  assert.ok(lbsSteps[0].weight_kg < lbsSteps[1].weight_kg);
  assert.ok(lbsSteps[1].weight_kg < lbsSteps[2].weight_kg);

  const data = fixture();
  const [bench] = data.exercises;
  const dumbbellBench = {
    ...bench,
    id: '44444444-4444-4444-8444-444444444444',
    name: 'ダンベルベンチプレス',
    equipment: 'dumbbell' as const,
  };
  const run = {
    ...bench,
    id: '55555555-5555-4555-8555-555555555555',
    name: 'ランニング',
    muscle_group: '有酸素',
    equipment: 'cardio' as const,
    tracking_type: 'cardio' as const,
  };

  data.exercises.push(dumbbellBench, run);
  const linkId = data.workout_exercises[0].id;
  const targetWeight = resolveWarmupTargetWeight(data.sets, [], null);

  assert.equal(targetWeight, 42.5);
  const inserted = prependWarmupSets(
    data,
    linkId,
    bench,
    buildWarmupSets(targetWeight!, 'kg'),
  );

  assert.equal(inserted, 3);
  const ordered = data.sets
    .filter((row) => row.workout_exercise_id === linkId)
    .sort((a, b) => a.set_index - b.set_index);

  assert.equal(ordered.length, 4);
  assert.equal(ordered[0].set_type, 'warmup');
  assert.equal(ordered[3].set_type, 'normal');
  assert.equal(ordered[3].set_index, 3);

  // 2. 種目差し替え：同区分（weighted → weighted）はセット保持、異区分（weighted → cardio）は空1セットへ初期化
  assert.equal(replaceWorkoutExercise(data, linkId, dumbbellBench), true);
  assert.equal(data.workout_exercises[0].exercise_id, dumbbellBench.id);
  assert.equal(
    data.sets.filter((row) => row.workout_exercise_id === linkId).length,
    4,
  );

  assert.equal(replaceWorkoutExercise(data, linkId, run), true);
  const afterCardioSwap = data.sets.filter(
    (row) => row.workout_exercise_id === linkId,
  );

  assert.equal(afterCardioSwap.length, 1);
  assert.equal(afterCardioSwap[0].is_completed, false);
  assert.equal(afterCardioSwap[0].weight_kg, null);

  // 3. 過去日の構成を今日へコピー
  const copiedFirst = copyDayMenuToDate(
    data,
    [
      { exerciseId: bench.id, setCount: 3 },
      { exerciseId: dumbbellBench.id, setCount: 2 },
    ],
    '2026-12-30',
  );

  assert.ok(copiedFirst);
  const copiedWorkout = data.workouts.find(
    (row) => row.local_date === '2026-12-30',
  );

  assert.ok(copiedWorkout);
  const copiedLinks = data.workout_exercises
    .filter((row) => row.session_id === copiedWorkout.id)
    .sort((a, b) => a.order_index - b.order_index);

  assert.equal(copiedLinks.length, 2);
  assert.equal(
    data.sets.filter((row) => row.workout_exercise_id === copiedLinks[0].id)
      .length,
    3,
  );
  assert.equal(
    data.sets.filter((row) => row.workout_exercise_id === copiedLinks[1].id)
      .length,
    2,
  );

  // 4. 経過日数ラベル
  assert.equal(daysAgoLabel('2026-12-30', '2026-12-30'), '今日');
  assert.equal(daysAgoLabel('2026-12-29', '2026-12-30'), '昨日');
  assert.equal(daysAgoLabel('2026-12-25', '2026-12-30'), '5日前');

  // 5. バックアップ鮮度判定（純粋関数）
  const baseDate = new Date('2026-11-01T00:00:00.000Z');

  assert.equal(evaluateBackupStatus(null, 5, baseDate).stale, false);
  const savedRecord = recordBackupCompleted(5, baseDate, {
    getItem: () => null,
    setItem: () => undefined,
  } as unknown as Storage);

  const after29Days = new Date(
    baseDate.getTime() + (BACKUP_STALE_DAYS - 1) * 86_400_000,
  );
  const after31Days = new Date(
    baseDate.getTime() + (BACKUP_STALE_DAYS + 1) * 86_400_000,
  );

  assert.equal(evaluateBackupStatus(savedRecord, 6, after29Days).stale, false);
  // 30日以上経過しても変更（revision増加）がなければ stale にならない
  assert.equal(evaluateBackupStatus(savedRecord, 5, after31Days).stale, false);
  // 30日以上経過かつ未退避の変更があるときのみ stale: true
  const staleStatus = evaluateBackupStatus(savedRecord, 6, after31Days);

  assert.equal(staleStatus.stale, true);
  assert.equal(staleStatus.daysSinceBackup, BACKUP_STALE_DAYS + 1);

  // 6. formatSetSummary: アシスト・加重自重・有酸素傾斜・lbs の正確な整形
  const [sampleSet] = data.sets;

  assert.equal(
    formatSetSummary(
      { ...sampleSet, assistance_kg: 20, reps: 10 },
      {
        tracking_type: 'strength',
        equipment: 'assisted',
        uses_assistance: true,
      },
    ),
    '補助 20 kg × 10回',
  );
  assert.equal(
    formatSetSummary(
      { ...sampleSet, weight_kg: 10, reps: 8 },
      {
        tracking_type: 'strength',
        equipment: 'bodyweight',
        uses_assistance: false,
      },
    ),
    '8回 · 加重 10 kg',
  );
  assert.equal(
    formatSetSummary(
      {
        ...sampleSet,
        distance_km: 3,
        duration_seconds: 1205,
        incline_value: 2,
        incline_unit: '%',
      },
      { tracking_type: 'cardio', equipment: 'cardio', uses_assistance: false },
    ),
    '3 km · 20分5秒 · 傾斜2%',
  );
});

test('実施種目・日別記録・テンプレートの削除スナップショットと冪等復元が不変条件を保つ', () => {
  const draft = fixture();
  const workout = draft.workouts[0];
  const [ex1] = draft.exercises;
  const ex2 = { ...ex1, id: crypto.randomUUID(), name: 'ダンベルロウ' };
  const ex3 = { ...ex1, id: crypto.randomUUID(), name: 'スクワット' };
  const link1 = draft.workout_exercises[0];
  const link2 = {
    ...link1,
    id: crypto.randomUUID(),
    exercise_id: ex2.id,
    order_index: 1,
    notes: '背中を意識',
  };
  const link3 = {
    ...link1,
    id: crypto.randomUUID(),
    exercise_id: ex3.id,
    order_index: 2,
    notes: '',
  };
  const set2 = {
    ...draft.sets[0],
    id: crypto.randomUUID(),
    workout_exercise_id: link2.id,
    set_index: 0,
    weight_kg: 30,
    reps: 12,
  };

  draft.exercises.push(ex2, ex3);
  draft.workout_exercises.push(link2, link3);
  draft.sets.push(set2);
  toggleSupersetPair(draft.settings, workout.id, link1.id, link2.id);

  // 1. 実施種目の削除と復元（元の位置・セット・スーパーセット紐付けを復元し、二重復元は拒否）
  const exSnapshot = captureWorkoutExerciseSnapshot(draft, link2.id)!;

  assert.ok(exSnapshot);
  deleteWorkoutExercise(draft, link2.id);
  assert.deepEqual(
    draft.workout_exercises
      .sort((a, b) => a.order_index - b.order_index)
      .map((row) => [row.id, row.order_index]),
    [
      [link1.id, 0],
      [link3.id, 1],
    ],
  );
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), []);

  assert.equal(restoreDeletedWorkoutExercise(draft, exSnapshot), true);
  assert.equal(restoreDeletedWorkoutExercise(draft, exSnapshot), false);
  assert.deepEqual(
    draft.workout_exercises
      .sort((a, b) => a.order_index - b.order_index)
      .map((row) => [row.id, row.order_index]),
    [
      [link1.id, 0],
      [link2.id, 1],
      [link3.id, 2],
    ],
  );
  assert.ok(draft.sets.some((row) => row.id === set2.id));
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), [
    [link1.id, link2.id],
  ]);

  // 2. パートナーが別種目と新しくスーパーセットを組んでいた場合は上書きしない
  deleteWorkoutExercise(draft, link2.id);
  toggleSupersetPair(draft.settings, workout.id, link1.id, link3.id);
  assert.equal(restoreDeletedWorkoutExercise(draft, exSnapshot), true);
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), [
    [link1.id, link3.id],
  ]);

  // 3. 1日分の記録削除と復元（メモ・全種目・全セット・スーパーセット復元、同日重複と二重復元を拒否）
  workout.notes = '好調だった';
  const sessionSnapshot = captureWorkoutSessionSnapshot(draft, workout.id)!;

  assert.ok(sessionSnapshot);
  deleteWorkoutSession(draft, workout.id);
  assert.equal(draft.workouts.length, 0);
  assert.equal(draft.workout_exercises.length, 0);
  assert.equal(draft.sets.length, 0);
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), []);

  // 親セッション欠落時の種目単独復元は孤児防止のため拒否される
  assert.equal(restoreDeletedWorkoutExercise(draft, exSnapshot), false);

  // 同日の別セッションが先に作られていた場合は日付一意性保護のため拒否される
  const conflictingWorkout = {
    ...workout,
    id: crypto.randomUUID(),
    notes: '別セッション',
  };

  draft.workouts.push(conflictingWorkout);
  assert.equal(restoreDeletedWorkoutSession(draft, sessionSnapshot), false);
  draft.workouts = [];

  assert.equal(restoreDeletedWorkoutSession(draft, sessionSnapshot), true);
  assert.equal(restoreDeletedWorkoutSession(draft, sessionSnapshot), false);
  assert.equal(draft.workouts[0].notes, '好調だった');
  assert.equal(draft.workout_exercises.length, 3);
  assert.equal(draft.sets.length, 2);
  assert.deepEqual(readSupersetPairs(draft.settings, workout.id), [
    [link1.id, link3.id],
  ]);

  // 4. テンプレート削除と復元（元の並び順・明細復元、二重復元と存在しない種目参照の除外）
  const tpl1 = {
    id: crypto.randomUUID(),
    name: '胸の日',
    description: '高重量',
    created_at: ex1.created_at,
    updated_at: ex1.updated_at,
  };
  const tpl2 = { ...tpl1, id: crypto.randomUUID(), name: '背中の日' };
  const tplItem1 = {
    id: crypto.randomUUID(),
    template_id: tpl1.id,
    exercise_id: ex1.id,
    order_index: 0,
    target_sets: 4,
    target_reps: 8,
    notes: 'メイン',
  };

  draft.workout_templates.push(tpl1, tpl2);
  draft.template_exercises.push(tplItem1);

  const tplSnapshot = captureTemplateSnapshot(draft, tpl1.id)!;

  assert.ok(tplSnapshot);
  deleteTemplate(draft, tpl1.id);
  assert.deepEqual(
    draft.workout_templates.map((row) => row.id),
    [tpl2.id],
  );
  assert.equal(draft.template_exercises.length, 0);

  assert.equal(restoreDeletedTemplate(draft, tplSnapshot), true);
  assert.equal(restoreDeletedTemplate(draft, tplSnapshot), false);
  assert.deepEqual(
    draft.workout_templates.map((row) => row.id),
    [tpl1.id, tpl2.id],
  );
  assert.deepEqual(
    draft.template_exercises.map((row) => row.id),
    [tplItem1.id],
  );
});

test('indexScopedRecordDay を再実行しても、未変更種目の RecordExercise 参照と前回実績参照を再利用する', () => {
  const data = fixture();
  const [bench] = data.exercises;
  const squat = {
    ...bench,
    id: 'ex-squat',
    name: 'スクワット',
    muscle_group: '脚',
  };
  const date = '2026-11-05';
  const prevSquatWorkout = {
    ...data.workouts[0],
    id: 'prev-squat-workout',
    local_date: '2026-11-01',
  };
  const prevSquatLink = {
    ...data.workout_exercises[0],
    id: 'prev-squat-link',
    session_id: prevSquatWorkout.id,
    exercise_id: squat.id,
  };
  const prevSquatSet = {
    ...data.sets[0],
    id: 'prev-squat-set',
    workout_exercise_id: prevSquatLink.id,
    weight_kg: 100,
    reps: 5,
  };
  const todayWorkout = {
    ...data.workouts[0],
    id: 'today-workout',
    local_date: date,
  };
  const benchLink = {
    ...data.workout_exercises[0],
    id: 'today-bench-link',
    session_id: todayWorkout.id,
    exercise_id: bench.id,
    order_index: 0,
  };
  const squatLink = {
    ...data.workout_exercises[0],
    id: 'today-squat-link',
    session_id: todayWorkout.id,
    exercise_id: squat.id,
    order_index: 1,
  };
  const benchSet = {
    ...data.sets[0],
    id: 'today-bench-set',
    workout_exercise_id: benchLink.id,
    weight_kg: 60,
    reps: 8,
  };
  const squatSet = {
    ...data.sets[0],
    id: 'today-squat-set',
    workout_exercise_id: squatLink.id,
    weight_kg: 100,
    reps: 5,
  };

  data.exercises.push(squat);
  data.workouts.push(prevSquatWorkout, todayWorkout);
  data.workout_exercises.push(prevSquatLink, benchLink, squatLink);
  data.sets.push(prevSquatSet, benchSet, squatSet);

  const previousMap = buildPreviousMap(data, date);
  const firstIndex = indexScopedRecordDay(data, date, previousMap);
  const before = recordDay(firstIndex, data.sets, data.workouts);

  const editedBenchSet = { ...benchSet, weight_kg: 65 };
  const nextData = {
    ...data,
    sets: data.sets.map((row) =>
      row.id === benchSet.id ? editedBenchSet : row,
    ),
  };
  const secondIndex = indexScopedRecordDay(nextData, date, previousMap);
  const after = recordDay(
    secondIndex,
    nextData.sets,
    nextData.workouts,
    before.entries,
  );

  assert.notEqual(after.entries[0], before.entries[0]);
  assert.equal(after.entries[0].previousSets, before.entries[0].previousSets);
  assert.equal(
    after.entries[0].previousBaseline,
    before.entries[0].previousBaseline,
  );
  assert.equal(after.entries[1], before.entries[1]);
});
