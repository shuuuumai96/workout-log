import { describe, expect, test } from 'bun:test';
import { API_PATHS } from '../shared/apiPaths';
import { createBackup } from '../shared/exportFiles';
import { HTTP_STATUS } from '../shared/httpStatus';
import type {
  AppState,
  BackupImportResult,
  BootstrapData,
} from '../shared/schemas';
import { INCLINE_UNITS } from '../shared/setFields';
import { emptyState } from '../shared/state';
import { ApiError } from '../frontend/src/lib/apiErrors';
import { resetDemoSnapshot } from '../frontend/src/lib/demoStore';
import {
  CACHE_STORAGE_KEYS,
  DRAFT_STORAGE_PREFIX,
} from '../frontend/src/lib/earlyFetch';
import {
  createLocalApiEngine,
  type LocalSnapshot,
} from '../frontend/src/lib/inMemoryApiEngine';
import {
  isValidLocalSnapshot,
  validateAppStateIntegrity,
} from '../frontend/src/lib/snapshotIntegrity';

const NOW = '2026-12-28T00:00:00.000Z';

function baseExercise(id = 'ex-1'): AppState['exercises'][number] {
  return {
    id,
    name: 'ベンチプレス',
    muscle_group: '胸',
    equipment: 'barbell',
    tracking_type: 'strength',
    uses_assistance: false,
    is_favorite: false,
    is_archived: false,
    setting_note: '',
    created_at: NOW,
    updated_at: NOW,
  };
}

function baseWorkout(
  id = 'w-1',
  localDate = '2026-12-28',
): AppState['workouts'][number] {
  return {
    id,
    local_date: localDate,
    notes: '',
    created_at: NOW,
    updated_at: NOW,
  };
}

function baseLink(
  id = 'l-1',
  sessionId = 'w-1',
  exerciseId = 'ex-1',
): AppState['workout_exercises'][number] {
  return {
    id,
    session_id: sessionId,
    exercise_id: exerciseId,
    order_index: 0,
    rest_seconds: 180,
    notes: '',
    created_at: NOW,
    updated_at: NOW,
  };
}

function baseSet(
  id = 's-1',
  linkId = 'l-1',
  overrides: Partial<AppState['sets'][number]> = {},
): AppState['sets'][number] {
  return {
    id,
    workout_exercise_id: linkId,
    set_index: 0,
    weight_kg: 60,
    reps: 10,
    assistance_kg: null,
    rir: null,
    set_type: 'normal',
    is_completed: true,
    duration_seconds: null,
    distance_km: null,
    incline_value: null,
    incline_unit: INCLINE_UNITS.PERCENT,
    notes: '',
    created_at: NOW,
    updated_at: NOW,
    ...overrides,
  };
}

function validState(): AppState {
  return {
    ...emptyState(),
    exercises: [baseExercise()],
    workouts: [baseWorkout()],
    workout_exercises: [baseLink()],
    sets: [baseSet()],
  };
}

function createFakeEngine(initial: LocalSnapshot, delayMs = 0) {
  let current = structuredClone(initial);
  const engine = createLocalApiEngine({
    async load() {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      return structuredClone(current);
    },
    async save(next) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      current = structuredClone(next);
    },
    unsupportedPushMessage: 'unsupported',
  });

  return {
    engine,
    readCurrent: () => current,
  };
}

describe('snapshotIntegrity（データ破壊駆動検証）', () => {
  test('孤児参照・重複ID・同日重複・不正日付・完了条件欠落・範囲外数値をすべて拒否する', () => {
    expect(validateAppStateIntegrity(validState()).ok).toBe(true);
    expect(isValidLocalSnapshot({ revision: 1, state: validState() })).toBe(
      true,
    );
    expect(isValidLocalSnapshot({ revision: -1, state: validState() })).toBe(
      false,
    );

    const invalidCases: Array<[string, AppState]> = [
      [
        '孤児 workout_exercise (存在しない session_id)',
        {
          ...validState(),
          workout_exercises: [baseLink('l-1', 'missing-session', 'ex-1')],
        },
      ],
      [
        '孤児 workout_exercise (存在しない exercise_id)',
        {
          ...validState(),
          workout_exercises: [baseLink('l-1', 'w-1', 'missing-ex')],
        },
      ],
      [
        '孤児 set (存在しない workout_exercise_id)',
        {
          ...validState(),
          sets: [baseSet('s-1', 'missing-link')],
        },
      ],
      [
        '孤児 template_exercise (存在しない template_id)',
        {
          ...validState(),
          template_exercises: [
            {
              id: 'te-1',
              template_id: 'missing-tpl',
              exercise_id: 'ex-1',
              order_index: 0,
              target_sets: 3,
              target_reps: 10,
              notes: '',
            },
          ],
        },
      ],
      [
        '重複 ID',
        {
          ...validState(),
          exercises: [baseExercise('ex-1'), baseExercise('ex-1')],
        },
      ],
      [
        '同日トレーニングの重複',
        {
          ...validState(),
          workouts: [
            baseWorkout('w-1', '2026-12-28'),
            baseWorkout('w-2', '2026-12-28'),
          ],
        },
      ],
      [
        '実在しないカレンダー日付 (2026-02-30)',
        {
          ...validState(),
          workouts: [baseWorkout('w-1', '2026-02-30')],
        },
      ],
      [
        '完了セットなのに必須重量が null',
        {
          ...validState(),
          sets: [
            baseSet('s-1', 'l-1', { weight_kg: null, is_completed: true }),
          ],
        },
      ],
      [
        '負の重量',
        {
          ...validState(),
          sets: [baseSet('s-1', 'l-1', { weight_kg: -5 })],
        },
      ],
      [
        '小数回のレップ数',
        {
          ...validState(),
          sets: [baseSet('s-1', 'l-1', { reps: 10.5 })],
        },
      ],
      [
        '範囲外の rest_seconds',
        {
          ...validState(),
          workout_exercises: [{ ...baseLink(), rest_seconds: 99_999 }],
        },
      ],
    ];

    for (const [label, brokenState] of invalidCases) {
      const result = validateAppStateIntegrity(brokenState);

      expect(result.ok, `${label} は拒否されるべき`).toBe(false);
    }

    const pollutedSettings = JSON.parse('{"__proto__":"polluted"}') as Record<
      string,
      string
    >;

    expect(
      validateAppStateIntegrity({
        ...validState(),
        settings: pollutedSettings,
      }).ok,
    ).toBe(false);
  });
});

describe('inMemoryApiEngine（完全性・直列化・ETag 304）', () => {
  test('FK破損バックアップの復元は400で拒否され、既存スナップショットを破壊しない', async () => {
    const initial: LocalSnapshot = { revision: 2, state: validState() };
    const { engine, readCurrent } = createFakeEngine(initial);
    const brokenBackup = createBackup(
      {
        ...validState(),
        sets: [baseSet('s-orphan', 'non-existent-link')],
      },
      '1.5.1',
    );

    await expect(
      engine.transport.request<BackupImportResult>(API_PATHS.importBackup, {
        backup: brokenBackup,
        confirm: true,
        revision: 2,
      }),
    ).rejects.toMatchObject({ status: HTTP_STATUS.BAD_REQUEST });

    expect(readCurrent()).toEqual(initial);
    expect(isValidLocalSnapshot(readCurrent())).toBe(true);
  });

  test('孤児参照を生む差分mutationも保存前に400で拒否する', async () => {
    const initial: LocalSnapshot = { revision: 1, state: emptyState() };
    const { engine, readCurrent } = createFakeEngine(initial);

    await expect(
      engine.transport.request(API_PATHS.mutations, {
        mutation_id: 'mut-orphan',
        before: emptyState(),
        after: {
          ...emptyState(),
          sets: [baseSet('s-orphan', 'non-existent-link')],
        },
      }),
    ).rejects.toBeInstanceOf(ApiError);

    expect(readCurrent().revision).toBe(1);
    expect(readCurrent().state.sets).toEqual([]);
  });

  test('非同期バックエンドへの並行mutationを直列化し、更新ロストを起こさない', async () => {
    const { engine, readCurrent } = createFakeEngine(
      { revision: 1, state: emptyState() },
      15,
    );
    const workoutA = baseWorkout('w-a', '2026-12-27');
    const workoutB = baseWorkout('w-b', '2026-12-28');

    const [resA, resB] = await Promise.all([
      engine.transport.request<{ revision: number }>(API_PATHS.mutations, {
        mutation_id: 'mut-a',
        before: emptyState(),
        after: { ...emptyState(), workouts: [workoutA] },
      }),
      engine.transport.request<{ revision: number }>(API_PATHS.mutations, {
        mutation_id: 'mut-b',
        before: emptyState(),
        after: { ...emptyState(), workouts: [workoutB] },
      }),
    ]);

    expect([resA.revision, resB.revision].sort((a, b) => a - b)).toEqual([
      2, 3,
    ]);
    expect(readCurrent().revision).toBe(3);
    expect(
      readCurrent()
        .state.workouts.map((item) => item.id)
        .sort(),
    ).toEqual(['w-a', 'w-b']);
  });

  test('getIfModified は一致する ETag で undefined を返し、不一致時に最新データを返す', async () => {
    const { engine } = createFakeEngine({ revision: 5, state: validState() });

    const notModified = await engine.transport.getIfModified<BootstrapData>(
      API_PATHS.bootstrap,
      '"5"',
    );
    const fresh = await engine.transport.getIfModified<BootstrapData>(
      API_PATHS.bootstrap,
      '"4"',
    );

    expect(notModified).toBeUndefined();
    expect(fresh?.revision).toBe(5);
  });
});

describe('demoStore キャッシュ掃除の境界保護', () => {
  test('resetDemoSnapshot はキャッシュと下書きだけを削除し、テーマやタイマー設定を保持する', () => {
    const backing = new Map<string, string>([
      ['workout-log.theme', 'dark'],
      ['workout-log-rest-seconds:v1', '120'],
      ['workout-log-connection-config:v1', '{"mode":"local","serverUrl":""}'],
      [CACHE_STORAGE_KEYS.bootstrap, '{"revision":9}'],
      [CACHE_STORAGE_KEYS.home, '{"today":"2026-12-28"}'],
      [`${DRAFT_STORAGE_PREFIX}abc`, '{"data":{}}'],
    ]);
    const originalStorage = globalThis.localStorage;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return backing.size;
        },
        key(index: number) {
          return [...backing.keys()][index] ?? null;
        },
        getItem(key: string) {
          return backing.get(key) ?? null;
        },
        setItem(key: string, value: string) {
          backing.set(key, value);
        },
        removeItem(key: string) {
          backing.delete(key);
        },
      },
    });

    try {
      resetDemoSnapshot();

      expect(backing.get('workout-log.theme')).toBe('dark');
      expect(backing.get('workout-log-rest-seconds:v1')).toBe('120');
      expect(backing.get('workout-log-connection-config:v1')).toBe(
        '{"mode":"local","serverUrl":""}',
      );
      expect(backing.has(CACHE_STORAGE_KEYS.bootstrap)).toBe(false);
      expect(backing.has(CACHE_STORAGE_KEYS.home)).toBe(false);
      expect(backing.has(`${DRAFT_STORAGE_PREFIX}abc`)).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalStorage,
      });
    }
  });
});
