import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ExerciseCatalog } from '../backend/domain/collections/ExerciseCatalog.js';
import { NormalizedJournalPatch } from '../backend/domain/collections/NormalizedJournalPatch.js';
import { ValidatedAppState } from '../backend/domain/collections/ValidatedAppState.js';
import { WorkoutSessions } from '../backend/domain/collections/WorkoutSessions.js';
import { PushSchedulePolicy } from '../backend/domain/policies/PushSchedulePolicy.js';
import { DateRange } from '../backend/domain/values/DateRange.js';
import { LocalDate } from '../backend/domain/values/LocalDate.js';
import { PushEndpoint } from '../backend/domain/values/PushEndpoint.js';
import { Revision } from '../backend/domain/values/Revision.js';
import { ScheduledFireTime } from '../backend/domain/values/ScheduledFireTime.js';
import { YearMonth } from '../backend/domain/values/YearMonth.js';
import { RequestOriginPolicy } from '../backend/requestSecurity.js';
import { emptyState } from '../shared/state.js';
import { fixture } from './helpers/fixture.js';

test('データ破壊駆動: LocalDate と YearMonth は存在しない日付・年月を完全コンストラクタで拒否する', () => {
  for (const invalidDate of [
    '',
    '2026-2-01',
    '2026-00-10',
    '2026-13-01',
    '2026-02-29',
    '2026-04-31',
    '2026-11-00',
    'invalid',
  ]) {
    assert.throws(() => new LocalDate(invalidDate), {
      code: 'VALIDATION_ERROR',
    });
  }

  // うるう年の 2/29 は正常生成でき、月範囲・日付移動は元インスタンスを破壊しない
  const leap = new LocalDate('2024-02-29');

  assert.equal(leap.toYearMonth().value, '2024-02');
  assert.equal(leap.toYearMonth().endDateValue(), '2024-02-29');
  assert.equal(leap.shiftDays(1).value, '2024-03-01');
  assert.equal(leap.value, '2024-02-29');
  assert.throws(() => leap.shiftDays(1.5), { code: 'VALIDATION_ERROR' });

  for (const invalidMonth of ['', '2026-00', '2026-13', '2026-1', '26-01']) {
    assert.throws(() => new YearMonth(invalidMonth), {
      code: 'VALIDATION_ERROR',
    });
  }

  assert.equal(new YearMonth('2026-02').startDateValue(), '2026-02-01');
  assert.equal(new YearMonth('2026-02').endDateValue(), '2026-02-28');
});

test('データ破壊駆動: DateRange と Revision は順序逆転・負数・小数を拒否する', () => {
  assert.throws(
    () =>
      DateRange.fromRaw({
        start: '2026-11-10',
        end: '2026-11-09',
      }),
    { code: 'VALIDATION_ERROR' },
  );

  const sameDay = DateRange.fromRaw({
    start: '2026-11-10',
    end: '2026-11-10',
  });

  assert.equal(sameDay.sqlStart(), '2026-11-10');
  assert.equal(sameDay.sqlEnd(), '2026-11-10');
  assert.equal(sameDay.isOpenEnded(), false);

  for (const invalidRev of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => new Revision(invalidRev), {
      code: 'VALIDATION_ERROR',
    });
  }

  assert.throws(() => Revision.fromStored('abc'), {
    code: 'VALIDATION_ERROR',
  });
  assert.throws(() => Revision.fromStored('-1'), {
    code: 'VALIDATION_ERROR',
  });

  const rev = new Revision(3);
  const next = rev.next();

  assert.equal(rev.value, 3);
  assert.equal(next.value, 4);
  assert.throws(() => rev.assertMatches(next, '競合しました'), {
    code: 'CONFLICT',
  });
});

test('データ破壊駆動: PushEndpoint・ScheduledFireTime・PushSchedulePolicy は異常入力を拒否する', () => {
  for (const badUrl of [
    '',
    'http://fcm.googleapis.com/fcm/send/a',
    'https://127.0.0.1/push',
    'https://fcm.googleapis.com:443/fcm/send/a',
    'https://user:pass@fcm.googleapis.com/fcm/send/a',
    'https://fcm.googleapis.com/',
    `https://fcm.googleapis.com/${'a'.repeat(2050)}`,
  ]) {
    assert.throws(() => new PushEndpoint(badUrl), {
      code: 'VALIDATION_ERROR',
    });
  }

  const endpoint = new PushEndpoint(
    'https://fcm.googleapis.com/fcm/send/token-1',
  );

  assert.equal(endpoint.origin, 'https://fcm.googleapis.com');

  const now = 1_700_000_000_000;

  assert.throws(() => ScheduledFireTime.forSchedule(now - 60_000, now), {
    code: 'VALIDATION_ERROR',
  });
  assert.throws(
    () => ScheduledFireTime.forSchedule(now + 25 * 3600 * 1000, now),
    { code: 'VALIDATION_ERROR' },
  );
  assert.throws(() => ScheduledFireTime.forSchedule(now + 10.5, now), {
    code: 'VALIDATION_ERROR',
  });

  assert.equal(ScheduledFireTime.restorePending(now - 120_000, now), null);
  assert.equal(ScheduledFireTime.restorePending(Number.NaN, now), null);

  const policy = new PushSchedulePolicy({ maxActiveTimers: 2 });

  assert.deepEqual(policy.overflowEndpoints(['a', 'b', 'c', 'd']), ['a', 'b']);
  assert.deepEqual(policy.overflowEndpoints(['a', 'b']), []);
});

test('データ破壊駆動: ValidatedAppState とファーストクラスコレクションは重複・孤児参照・未入力完了セットを拒否する', () => {
  const base = fixture();

  // 1. 種目ID重複
  const dupExercise = structuredClone(base);

  dupExercise.exercises.push({ ...dupExercise.exercises[0] });
  assert.throws(() => new ExerciseCatalog(dupExercise.exercises), /IDが重複/);

  // 2. 同日セッション重複・不正日付
  const dupDate = structuredClone(base);

  dupDate.workouts.push({
    ...dupDate.workouts[0],
    id: crypto.randomUUID(),
  });
  assert.throws(() => new WorkoutSessions(dupDate.workouts), /同日の記録/);

  const badDate = structuredClone(base);

  badDate.workouts[0].local_date = '2026-02-29';
  assert.throws(() => new WorkoutSessions(badDate.workouts), /日付が不正/);

  // 3. 孤児リンク・孤児セット・完了済みセットの必須値欠損
  const orphanLink = structuredClone(base);

  orphanLink.workout_exercises[0].session_id = crypto.randomUUID();
  assert.throws(() => ValidatedAppState.fromRaw(orphanLink), /参照が不正/);

  const incompleteCompleted = structuredClone(base);

  incompleteCompleted.sets[0].reps = null;
  incompleteCompleted.sets[0].is_completed = true;
  assert.throws(() => ValidatedAppState.fromRaw(incompleteCompleted), /回数/);

  // 4. テンプレート参照欠損
  const badTemplate = structuredClone(base);

  badTemplate.template_exercises.push({
    id: crypto.randomUUID(),
    template_id: crypto.randomUUID(),
    exercise_id: badTemplate.exercises[0].id,
    order_index: 0,
    target_sets: 3,
    target_reps: 10,
    notes: '',
  });
  assert.throws(
    () => ValidatedAppState.fromRaw(badTemplate),
    /テンプレートの参照/,
  );

  // 5. NormalizedJournalPatch の重複ID拒否とスコープ抽出
  const dupPatchAfter = structuredClone(base);

  dupPatchAfter.sets.push({ ...dupPatchAfter.sets[0] });
  assert.throws(
    () =>
      NormalizedJournalPatch.fromRaw({
        before: emptyState(),
        after: dupPatchAfter,
      }),
    /IDが重複/,
  );

  const validated = ValidatedAppState.fromRaw(base);

  assert.equal(validated.counts().sets, 1);
  assert.equal(validated.partitionedSets.strength.length, 1);
  assert.equal(validated.partitionedSets.cardio.length, 0);
});

test('データ破壊駆動: RequestOriginPolicy は不正なオリジン設定・Funnel・他オリジン更新を拒否する', () => {
  assert.throws(() => new RequestOriginPolicy('https://example.com/path'));
  assert.throws(() => new RequestOriginPolicy('https://*.example.com'));

  const policy = new RequestOriginPolicy('https://workout.example.ts.net:8443');

  assert.doesNotThrow(() =>
    policy.assertAllowed({
      host: 'workout.example.ts.net:8443',
      method: 'POST',
      headers: {
        origin: 'https://workout.example.ts.net:8443',
        'sec-fetch-site': 'same-origin',
      },
    }),
  );

  assert.throws(
    () =>
      policy.assertAllowed({
        host: 'workout.example.ts.net:8443',
        method: 'GET',
        headers: { 'tailscale-funnel-request': '1' },
      }),
    { code: 'FORBIDDEN' },
  );

  assert.throws(
    () =>
      policy.assertAllowed({
        host: 'workout.example.ts.net:8443',
        method: 'POST',
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
      }),
    { code: 'FORBIDDEN' },
  );
});
