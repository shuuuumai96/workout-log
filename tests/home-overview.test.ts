import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture';
import { emptyState } from '../shared/state';
import {
  durationLabel,
  homeOverview,
  overlayTodayDraft,
} from '../frontend/src/features/home/homeOverview';

const TODAY = '2026-11-01';

test('当日のセット数と、通常重量・有酸素それぞれの実績を区別する', () => {
  const data = fixture();
  const source = data.sets[0];

  data.sets.push(
    { ...source, id: crypto.randomUUID(), set_index: 1, set_type: 'warmup' },
    {
      ...source,
      id: crypto.randomUUID(),
      set_index: 2,
      reps: null,
      is_completed: false,
    },
  );
  for (const kind of ['cardio', 'assisted', 'bodyweight'] as const) {
    const cardio = kind === 'cardio';
    const exercise = {
      ...data.exercises[0],
      id: crypto.randomUUID(),
      equipment: cardio ? ('cardio' as const) : ('bodyweight' as const),
      tracking_type: cardio ? ('cardio' as const) : ('strength' as const),
      uses_assistance: kind === 'assisted',
    };
    const link = {
      ...data.workout_exercises[0],
      id: crypto.randomUUID(),
      exercise_id: exercise.id,
    };

    data.exercises.push(exercise);
    data.workout_exercises.push(link);
    data.sets.push({
      ...source,
      id: crypto.randomUUID(),
      workout_exercise_id: link.id,
      weight_kg: null,
      assistance_kg: kind === 'assisted' ? 20 : null,
      reps: cardio ? null : 10,
      duration_seconds: cardio ? 45 : null,
    });
  }

  const overview = homeOverview(data, TODAY);

  assert.equal(overview.today?.completed, 5);
  assert.equal(overview.today?.total, 6);
  assert.equal(overview.today?.exerciseCount, 4);
  assert.equal(overview.volume, 425);
  assert.equal(overview.cardioSeconds, 45);
  assert.equal(durationLabel(overview.cardioSeconds), '0:45');
});

test('直近7日はローカル日付で揃え、未記録日はゼロ、翌日の実績は含めない', () => {
  const data = fixture();
  const overview = homeOverview(data, '2026-10-31');

  assert.equal(overview.today, undefined);
  assert.equal(overview.volume, 0);
  assert.deepEqual(
    overview.week.map((point) => point.date),
    [
      '2026-10-25',
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
    ],
  );
  assert.ok(overview.week.every((point) => point.volume === 0));
  const throughToday = homeOverview(data, TODAY);

  assert.equal(throughToday.week.at(-1)?.volume, 425);
  assert.equal(throughToday.week[0].date, '2026-10-26');
});

test('空フォームは当日の実績に含めず、記録前も数値をゼロで表示する', () => {
  const data = fixture();

  data.workouts[0].notes = '';
  Object.assign(data.sets[0], {
    weight_kg: null,
    reps: null,
    rir: null,
    notes: '',
    is_completed: false,
  });
  const overview = homeOverview(data, TODAY);

  assert.equal(overview.today, undefined);
  assert.deepEqual(overview.summaries, []);
  assert.equal(overview.volume, 0);
  assert.equal(overview.cardioSeconds, 0);
  assert.equal(homeOverview(emptyState(), TODAY).today, undefined);
  assert.equal(durationLabel(0), '0:00');
  assert.equal(durationLabel(3661), '61:01');
});

test('overlayTodayDraft は未保存の当日作業データだけをサーバー概要へ上書き合成し他日を保持する', () => {
  const data = fixture();
  const serverOverview = {
    revision: 3,
    completedDaysCount: 1,
    currentMonthDaysCount: 1,
    displayedMonthDaysCount: 1,
    monthSummaries: [],
    recent: [],
    today: null,
    volume: 0,
    cardioSeconds: 0,
    week: [
      { date: '2026-10-31', volume: 500, duration_seconds: 0 },
      { date: TODAY, volume: 0, duration_seconds: 0 },
    ],
    totals: [{ date: '2026-10-31', volume: 500, duration_seconds: 0 }],
    muscleLastUsed: {},
  };

  // 当日のローカル記録がない場合はサーバー概要をそのまま返す
  assert.equal(
    overlayTodayDraft(serverOverview, emptyState(), TODAY),
    serverOverview,
  );

  // 当日の未保存編集がある場合は当日サマリー・総負荷量・week/totals だけを更新する
  const merged = overlayTodayDraft(serverOverview, data, TODAY);

  assert.equal(merged.today?.completed, 1);
  assert.deepEqual(merged.today?.names, [data.exercises[0].name]);
  assert.equal(merged.volume, 425);
  assert.equal(merged.week[0].volume, 500);
  assert.equal(merged.week[1].volume, 425);
  assert.equal(merged.totals.length, 2);
  assert.equal(merged.muscleLastUsed[data.exercises[0].muscle_group], TODAY);
});
