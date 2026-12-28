import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeConflictDiff } from '../frontend/src/app/conflictDiff';
import {
  readBarWeight,
  readTimeUnit,
  readWeightUnit,
  writeBarWeight,
  writeTimeUnit,
  writeWeightUnit,
} from '../frontend/src/lib/inputPreferences';
import { fixture } from './helpers/fixture';

test('競合差分を種目名・セット番号・日本語の値で読みやすく要約する', () => {
  const latest = fixture();

  latest.exercises[0].name = 'ベンチプレス';
  latest.sets[0].rir = null;
  latest.sets[0].notes = '';
  const proposed = structuredClone(latest);

  latest.sets[0].weight_kg = 47.5;
  proposed.sets[0].weight_kg = 50;
  proposed.sets[0].notes = 'フォーム安定';
  proposed.workout_exercises[0].notes = 'トップセット意識';

  const items = summarizeConflictDiff(latest, proposed);
  const setItem = items.find((item) => item.id.startsWith('set:'));
  const linkItem = items.find((item) => item.id.startsWith('link:'));

  assert.ok(setItem);
  assert.equal(setItem.title, '2026-11-01 ベンチプレス セット1');
  assert.equal(setItem.server, '47.5kg / 10回');
  assert.equal(setItem.mine, '50kg / 10回 / メモ「フォーム安定」');

  assert.ok(linkItem);
  assert.equal(linkItem.title, '2026-11-01 ベンチプレス');
  assert.match(linkItem.mine, /メモ「トップセット意識」/);
});

test('重量単位・時間単位・バー重量の設定を端末ストレージへ記憶し不正値は既定へ戻す', () => {
  const backing = new Map<string, string>();
  const original = globalThis.localStorage;

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value);
      },
    },
  });

  try {
    assert.equal(readWeightUnit(), 'kg');
    assert.equal(readTimeUnit(), 'minutes');
    assert.equal(readBarWeight('kg'), 20);

    writeWeightUnit('lbs');
    writeTimeUnit('seconds');
    writeBarWeight('kg', 15);
    writeBarWeight('lbs', 35);

    assert.equal(readWeightUnit(), 'lbs');
    assert.equal(readTimeUnit(), 'seconds');
    assert.equal(readBarWeight('kg'), 15);
    assert.equal(readBarWeight('lbs'), 35);

    // プリセットにないバー重量は保存されず既存値を保つ。
    writeBarWeight('kg', 999);
    assert.equal(readBarWeight('kg'), 15);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: original,
    });
  }
});
