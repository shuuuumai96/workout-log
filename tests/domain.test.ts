import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers/fixture.js';
import { analytics } from '../shared/analytics.js';
import {
  estimated1rm,
  kgToGrams,
  formatPace,
  pace,
  speed,
} from '../shared/domain.js';

test('計算・単位・ゼロ除算', () => {
  assert.equal(kgToGrams(42.5), 42500);
  assert.equal(estimated1rm(40, 10), 50);
  assert.equal(formatPace(7.2), '7分12秒/km');
  assert.equal(pace(0, 100), null);
  assert.equal(speed(1, 0), null);
  assert.equal(speed(1, 600), 6);
});
test('集計から未完了・ウォームアップ・補助重量を除外', () => {
  const s = fixture();

  s.sets.push({ ...s.sets[0], id: crypto.randomUUID(), is_completed: false });
  s.sets.push({ ...s.sets[0], id: crypto.randomUUID(), set_type: 'warmup' });
  assert.equal(analytics(s)[0].volume, 425);
  s.exercises[0].uses_assistance = true;
  assert.equal(analytics(s)[0].volume, 0);
});

test('加重自重と有酸素を同日に記録しても、重量・回数・距離の集計が混ざらない', () => {
  const state = fixture();
  const [exercise] = state.exercises;
  const [link] = state.workout_exercises;
  const [set] = state.sets;
  const bodyweight = {
    ...exercise,
    id: crypto.randomUUID(),
    equipment: 'bodyweight',
  } as const;
  const cardio = {
    ...exercise,
    id: crypto.randomUUID(),
    tracking_type: 'cardio',
    equipment: 'cardio',
  } as const;
  const bodyweightLink = {
    ...link,
    id: crypto.randomUUID(),
    exercise_id: bodyweight.id,
  };
  const cardioLink = {
    ...link,
    id: crypto.randomUUID(),
    exercise_id: cardio.id,
  };

  state.exercises.push(bodyweight, cardio);
  state.workout_exercises.push(bodyweightLink, cardioLink);
  state.sets.push(
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: bodyweightLink.id,
      weight_kg: 60,
      reps: 5,
    },
    {
      ...set,
      id: crypto.randomUUID(),
      workout_exercise_id: cardioLink.id,
      duration_seconds: 432,
      distance_km: 1.25,
    },
  );

  assert.deepEqual(analytics(state)[0], {
    date: state.workouts[0].local_date,
    volume: 425,
    max_weight: 42.5,
    estimated_1rm: 53.125,
    reps: 15,
    sets: 3,
    distance_km: 1.25,
    duration_seconds: 432,
    training_days: 1,
  });
});
