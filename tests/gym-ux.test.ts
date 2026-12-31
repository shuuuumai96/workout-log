import { describe, expect, it } from 'bun:test';
import {
  readExerciseRestSeconds,
  writeExerciseRestSeconds,
} from '../shared/exerciseRest';
import {
  calculatePlates,
  MAX_PLATES_PER_SIDE,
  PLATE_PRESETS,
  totalPlatesPerSide,
  totalWeightFromPlates,
} from '../shared/plateCalculator';
import { readProgramNote, writeProgramNote } from '../shared/programNote';
import { emptyState } from '../shared/state';
import {
  clearSessionSupersets,
  findSupersetPartner,
  readSupersetPairs,
  removeLinkFromSupersets,
  toggleSupersetPair,
} from '../shared/superset';
import {
  addToDate,
  applyTemplateToDate,
  deleteTemplate,
  saveSessionAsTemplate,
  saveTemplate,
} from '../frontend/src/journal/recordState';

function sampleExercise(name: string) {
  const now = new Date().toISOString();

  return {
    id: crypto.randomUUID(),
    name,
    muscle_group: '胸',
    equipment: 'barbell' as const,
    tracking_type: 'strength' as const,
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
    created_at: now,
    updated_at: now,
  };
}

describe('プレート計算', () => {
  it('kgとlbsで片側の標準プレート枚数と端数を正確に算出する', () => {
    const kg = calculatePlates(62.5, 20, PLATE_PRESETS.kg.plates);

    expect(kg.underBar).toBe(false);
    expect(kg.achievableTotal).toBe(62.5);
    expect(kg.remainderPerSide).toBe(0);
    expect(kg.perSide).toEqual([
      { weight: 20, count: 1 },
      { weight: 1.25, count: 1 },
    ]);
    expect(totalWeightFromPlates(20, kg.perSide)).toBe(62.5);

    const lbs = calculatePlates(225, 45, PLATE_PRESETS.lbs.plates);

    expect(lbs.achievableTotal).toBe(225);
    expect(lbs.perSide).toEqual([{ weight: 45, count: 2 }]);
    expect(totalWeightFromPlates(45, lbs.perSide)).toBe(225);

    const under = calculatePlates(15, 20, PLATE_PRESETS.kg.plates);

    expect(under.underBar).toBe(true);
    expect(under.perSide).toEqual([]);
    expect(under.achievableTotal).toBe(20);
    expect(under.capped).toBe(false);

    const capped = calculatePlates(1000, 20, PLATE_PRESETS.kg.plates);

    expect(capped.capped).toBe(true);
    expect(totalPlatesPerSide(capped.perSide)).toBe(MAX_PLATES_PER_SIDE);
    expect(capped.achievableTotal).toBe(20 + MAX_PLATES_PER_SIDE * 25 * 2);
  });
});

describe('種目別の休憩時間記憶とテンプレート', () => {
  it('種目ごとの休憩秒数を記憶し、新規追加とテンプレート適用で引き継ぐ', () => {
    const state = emptyState();
    const bench = sampleExercise('ベンチプレス');
    const row = sampleExercise('ベントオーバーロウ');

    state.exercises.push(bench, row);
    writeExerciseRestSeconds(state.settings, bench.id, 90);
    writeExerciseRestSeconds(state.settings, row.id, 0);

    expect(readExerciseRestSeconds(state.settings, bench.id)).toBe(90);
    expect(readExerciseRestSeconds(state.settings, row.id)).toBeUndefined();

    const addedLinkId = addToDate(state, bench, '2026-12-20');
    const addedLink = state.workout_exercises.find(
      (item) => item.id === addedLinkId,
    );

    expect(addedLink?.rest_seconds).toBe(90);

    const templateId = saveTemplate(state, {
      name: '上半身A',
      description: 'ベンチとロウ',
      exercises: [
        { exercise_id: bench.id, target_sets: 3, target_reps: 8, notes: '' },
        {
          exercise_id: row.id,
          target_sets: 2,
          target_reps: 10,
          notes: '背中意識',
        },
      ],
    });
    const firstLinkId = applyTemplateToDate(state, templateId, '2026-12-21');
    const appliedSession = state.workouts.find(
      (item) => item.local_date === '2026-12-21',
    );
    const appliedLinks = state.workout_exercises
      .filter((item) => item.session_id === appliedSession?.id)
      .sort((a, b) => a.order_index - b.order_index);

    expect(firstLinkId).toBe(appliedLinks[0]?.id);
    expect(appliedLinks).toHaveLength(2);
    expect(appliedLinks[0]?.rest_seconds).toBe(90);
    expect(appliedLinks[1]?.rest_seconds).toBe(180);
    expect(
      state.sets.filter(
        (set) => set.workout_exercise_id === appliedLinks[0]?.id,
      ),
    ).toHaveLength(3);
    expect(
      state.sets.filter(
        (set) => set.workout_exercise_id === appliedLinks[1]?.id,
      ),
    ).toHaveLength(2);

    const savedId = saveSessionAsTemplate(
      state,
      appliedSession!.id,
      '複製メニュー',
    );

    expect(savedId).toBeDefined();
    expect(state.workout_templates).toHaveLength(2);

    deleteTemplate(state, templateId);
    expect(state.workout_templates).toHaveLength(1);
    expect(
      state.template_exercises.filter(
        (item) => item.template_id === templateId,
      ),
    ).toHaveLength(0);
  });
});

describe('スーパーセットのペア管理', () => {
  it('ペアの作成・解除・種目削除・セッション削除で整合を保つ', () => {
    const settings: Record<string, string> = {};
    const sessionId = 'session-1';

    toggleSupersetPair(settings, sessionId, 'a', 'b');
    expect(readSupersetPairs(settings, sessionId)).toEqual([['a', 'b']]);
    expect(
      findSupersetPartner(readSupersetPairs(settings, sessionId), 'a'),
    ).toBe('b');

    toggleSupersetPair(settings, sessionId, 'a', 'b');
    expect(readSupersetPairs(settings, sessionId)).toEqual([]);

    toggleSupersetPair(settings, sessionId, 'a', 'b');
    removeLinkFromSupersets(settings, sessionId, 'b');
    expect(readSupersetPairs(settings, sessionId)).toEqual([]);

    toggleSupersetPair(settings, sessionId, 'a', 'b');
    clearSessionSupersets(settings, sessionId);
    expect(readSupersetPairs(settings, sessionId)).toEqual([]);

    settings[`superset:${sessionId}`] = '{broken-json';
    expect(readSupersetPairs(settings, sessionId)).toEqual([]);
  });
});

describe('スケジュール・方針メモ', () => {
  it('見出しと本文を設定マップへ保存・クリアできる', () => {
    const settings: Record<string, string> = {};

    expect(readProgramNote(settings)).toEqual({ title: '', body: '' });

    writeProgramNote(settings, {
      title: '今月のスケジュールと回し方',
      body: '週3回でローテーション',
    });
    expect(readProgramNote(settings)).toEqual({
      title: '今月のスケジュールと回し方',
      body: '週3回でローテーション',
    });

    writeProgramNote(settings, { title: '   ', body: '  ' });
    expect(readProgramNote(settings)).toEqual({ title: '', body: '' });
    expect(Object.keys(settings)).toHaveLength(0);
  });
});
