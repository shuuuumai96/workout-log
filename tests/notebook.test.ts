import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOverviewHero,
  computeOverviewTotals,
  selectQuickExercises,
  summarizeExerciseProgress,
} from '../frontend/src/features/history/analyticsModel';
import { buildHistoryDayEntries } from '../frontend/src/features/history/historyIndex';
import {
  notebookSet,
  notebookWeek,
} from '../frontend/src/features/history/notebook';
import { fixture } from './helpers/fixture';

test('ノートの週は月曜始まりで月・年の境界を保つ', () => {
  assert.equal(notebookWeek('2026-11-01'), '2026-10-26');
  assert.equal(notebookWeek('2026-11-02'), '2026-11-02');
  assert.equal(notebookWeek('2027-01-01'), '2026-12-28');
});

test('buildHistoryDayEntries は事前結合された日別カードモデルを組み立て、同日複数回数・前回リンク・セット順を保つ', () => {
  const data = fixture();
  const current = data.workouts[0];
  const older = { ...current, id: 'older', local_date: '2026-10-30' };
  const original = data.workout_exercises[0];
  const duplicate = {
    ...original,
    id: 'duplicate',
    order_index: 1,
    notes: '同日2枠目',
  };
  const olderLink = {
    ...original,
    id: 'older-link',
    session_id: older.id,
    order_index: 0,
  };
  const orphanLink = {
    ...original,
    id: 'orphan-link',
    exercise_id: 'missing-exercise',
    order_index: 2,
  };
  const set0 = data.sets[0];
  const set1 = { ...set0, id: 'second', set_index: 1 };
  const exercisesById = new Map(data.exercises.map((row) => [row.id, row]));

  const days = buildHistoryDayEntries(
    {
      revision: 3,
      totalRecordedDays: 2,
      dates: [current.local_date, older.local_date],
      nextCursor: null,
      workouts: [current, older],
      workout_exercises: [duplicate, orphanLink, original, olderLink],
      sets: [set1, set0],
      previousByLink: {
        [original.id]: { linkId: olderLink.id, date: older.local_date },
      },
    },
    exercisesById,
  );

  assert.equal(days.length, 2);
  assert.equal(days[0].newMonth, true);
  assert.equal(days[1].newMonth, true);
  // 存在しない種目を参照する孤児リンクは描画モデルから安全に除外される
  assert.deepEqual(
    days[0].entries.map((entry) => entry.link.id),
    [original.id, duplicate.id],
  );
  assert.deepEqual(
    days[0].entries.map((entry) => entry.occurrence),
    ['1回目', '2回目'],
  );
  assert.deepEqual(
    days[0].entries[0].sets.map((set) => set.id),
    [set0.id, set1.id],
  );
  assert.deepEqual(days[0].entries[0].previous, {
    linkId: olderLink.id,
    date: older.local_date,
  });
});

test('ノートの短い数値表示でも重量・自重・補助・有酸素と未入力を区別する', () => {
  const data = fixture();
  const set = data.sets[0];
  const exercise = data.exercises[0];

  assert.equal(notebookSet(set, exercise), '42.5 kg × 10回');
  assert.equal(
    notebookSet({ ...set, weight_kg: 0, reps: null }, exercise),
    '0 kg × —回',
  );
  assert.equal(
    notebookSet(
      { ...set, assistance_kg: 12.125 },
      { ...exercise, uses_assistance: true },
    ),
    '補助 12.125 kg × 10回',
  );
  assert.equal(
    notebookSet(
      { ...set, weight_kg: null },
      { ...exercise, equipment: 'bodyweight' },
    ),
    '10回',
  );
  assert.equal(
    notebookSet(
      {
        ...set,
        distance_km: 1.234,
        duration_seconds: 432,
        incline_value: 5,
        incline_unit: 'degrees',
      },
      { ...exercise, tracking_type: 'cardio' },
    ),
    '1.234 km · 7分12秒 · 傾斜5°',
  );
});

test('analyticsModel の集計・ヒーロー生成・種目進捗・クイック選出が正しく計算される', () => {
  const totals = computeOverviewTotals([
    {
      date: '2026-11-01',
      sets: 6,
      strength_sets: 5,
      cardio_sets: 1,
      volume: 1200,
      reps: 50,
      duration_seconds: 900,
      distance_km: 3.5,
    },
    {
      date: '2026-11-02',
      sets: 0,
      strength_sets: 0,
      cardio_sets: 0,
      volume: 0,
      reps: 0,
      duration_seconds: 0,
      distance_km: 0,
    },
  ]);

  assert.equal(totals.totalDays, 1);
  assert.equal(totals.totalSets, 6);
  assert.equal(totals.totalVolume, 1200);

  const hero = buildOverviewHero({
    metric: 'sets',
    totals,
    selectedMuscle: '胸',
    rangeCaption: '11/1〜11/2',
  });

  assert.equal(hero.caption, '胸');
  assert.equal(hero.value, '6');

  const emptySession = {
    date: '2026-11-01',
    sets: 3,
    reps: 30,
    volume: 1500,
    max_weight: 50,
    min_assistance_kg: null,
    estimated_1rm: 62.5,
    max_reps: 10,
    distance_km: 0,
    duration_seconds: 0,
    best_1rm_set: null,
    best_weight_set: null,
    performed_sets: [],
  };
  const progress = summarizeExerciseProgress(
    [
      {
        key: '2026-11-01',
        date: '2026-11-01',
        axisLabel: '11/1',
        titleLabel: '11/1',
        value: 50,
        formattedValue: '50',
        unit: 'kg',
        detailText: '50kg × 10',
        session: emptySession,
      },
      {
        key: '2026-11-08',
        date: '2026-11-08',
        axisLabel: '11/8',
        titleLabel: '11/8',
        value: 55,
        formattedValue: '55',
        unit: 'kg',
        detailText: '55kg × 10',
        session: { ...emptySession, date: '2026-11-08', max_weight: 55 },
      },
    ],
    'max_weight',
    'kg',
  );

  assert.equal(progress.bestPoint?.date, '2026-11-08');
  assert.deepEqual(progress.progressDelta, { label: '+5 kg', improved: true });

  const base = fixture();
  const fav = { ...base.exercises[0], id: 'fav', is_favorite: true };
  const normal = { ...base.exercises[0], id: 'norm', is_favorite: false };
  const archived = { ...base.exercises[0], id: 'arch', is_archived: true };
  const map = new Map([
    [fav.id, fav],
    [normal.id, normal],
    [archived.id, archived],
  ]);

  const picked = selectQuickExercises(
    [
      { exercise_id: normal.id, total_days: 5, last_date: '2026-11-02' },
      { exercise_id: archived.id, total_days: 9, last_date: '2026-11-02' },
      { exercise_id: fav.id, total_days: 2, last_date: '2026-11-01' },
    ],
    map,
    undefined,
    2,
  );

  assert.deepEqual(
    picked.map((row) => row.id),
    ['fav', 'norm'],
  );
});
