import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  indexNotebook,
  notebookSet,
  notebookWeek,
} from '../frontend/src/features/history/notebook';
import { fixture } from './helpers/fixture';

test('ノートの週は月曜始まりで月・年の境界を保つ', () => {
  assert.equal(notebookWeek('2026-11-01'), '2026-10-26');
  assert.equal(notebookWeek('2026-11-02'), '2026-11-02');
  assert.equal(notebookWeek('2027-01-01'), '2026-12-28');
});

test('ノートの前回リンクは絞り込み後の別日を選び、同日の種目とセットの順序を保つ', () => {
  const data = fixture();
  const current = data.workouts[0];
  const original = data.workout_exercises[0];
  const skipped = { ...current, id: 'skipped', local_date: '2026-10-31' };
  const older = { ...current, id: 'older', local_date: '2026-10-30' };
  const outside = { ...current, id: 'outside', local_date: '2026-10-29' };
  const duplicate = { ...original, id: 'duplicate', notes: '同日のメモ' };
  const skippedLink = { ...original, id: 'hidden', session_id: skipped.id };
  const olderLink = {
    ...original,
    id: 'older-link',
    session_id: older.id,
    notes: 'セットなしの種目メモ',
    order_index: 2,
  };
  const firstOlderLink = { ...olderLink, id: 'first', order_index: 1 };
  const outsideLink = {
    ...olderLink,
    id: 'outside-link',
    session_id: outside.id,
  };
  const set = data.sets[0];
  const secondSet = { ...set, id: 'second', set_index: 1 };
  const { linksByWorkout, setsByLink, previousByLink } = indexNotebook(
    [current, skipped, older],
    [original, duplicate, skippedLink, olderLink, firstOlderLink, outsideLink],
    [secondSet, set],
  );

  assert.deepEqual(linksByWorkout.get(older.id), [firstOlderLink, olderLink]);
  assert.equal(linksByWorkout.has(skipped.id), false);
  assert.deepEqual(setsByLink.get(original.id), [set, secondSet]);
  assert.deepEqual(previousByLink.get(original.id), {
    date: older.local_date,
    linkId: olderLink.id,
  });
  assert.deepEqual(
    previousByLink.get(duplicate.id),
    previousByLink.get(original.id),
  );
  assert.equal(previousByLink.has(olderLink.id), false);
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
