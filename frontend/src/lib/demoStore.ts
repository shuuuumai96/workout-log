import {
  DEFAULT_REST_SECONDS,
  localDate,
  shiftDate,
} from '../../../shared/domain';
import type {
  AppState,
  ExerciseRecord,
  SetData,
  WorkoutExerciseRecord,
  WorkoutRecord,
} from '../../../shared/schemas';
import { INCLINE_UNITS, SET_TYPES } from '../../../shared/setFields';
import { emptyState } from '../../../shared/state';
import { identity } from './identity';

const DEMO_STORAGE_KEY = 'workout-log-demo-state-v2';
const CACHE_KEY_PREFIX = 'workout-log-';
const PRESERVED_STORAGE_KEYS = new Set([
  DEMO_STORAGE_KEY,
  'workout-log-theme',
  'workout-log-rest-duration-seconds',
]);
const INITIAL_REVISION = 1;
const CARDIO_DURATION_LONG_SEC = 1200;
const CARDIO_DURATION_SHORT_SEC = 900;

export type DemoSnapshot = {
  revision: number;
  state: AppState;
};

type SeedDaySpec = {
  daysAgo: number;
  notes: string;
  entries: Array<{
    exerciseKey: 'bench' | 'lat' | 'squat' | 'bike';
    sets: Array<{
      weight_kg?: number;
      reps?: number;
      rir?: number;
      duration_seconds?: number;
      distance_km?: number;
      notes?: string;
    }>;
  }>;
};

const SEED_DAYS: readonly SeedDaySpec[] = [
  {
    daysAgo: 14,
    notes: '',
    entries: [
      {
        exerciseKey: 'bench',
        sets: [
          { weight_kg: 37.5, reps: 10 },
          { weight_kg: 37.5, reps: 10 },
          { weight_kg: 37.5, reps: 10 },
        ],
      },
      {
        exerciseKey: 'squat',
        sets: [
          { weight_kg: 55, reps: 10 },
          { weight_kg: 55, reps: 10 },
          { weight_kg: 55, reps: 10 },
        ],
      },
    ],
  },
  {
    daysAgo: 10,
    notes: '',
    entries: [
      {
        exerciseKey: 'squat',
        sets: [
          { weight_kg: 55, reps: 10 },
          { weight_kg: 55, reps: 10 },
          { weight_kg: 55, reps: 10 },
        ],
      },
      {
        exerciseKey: 'lat',
        sets: [
          { weight_kg: 37.5, reps: 10 },
          { weight_kg: 37.5, reps: 10 },
          { weight_kg: 37.5, reps: 10 },
        ],
      },
      {
        exerciseKey: 'bike',
        sets: [
          {
            duration_seconds: CARDIO_DURATION_SHORT_SEC,
            distance_km: 4.5,
          },
        ],
      },
    ],
  },
  {
    daysAgo: 7,
    notes: 'フォーム重視でゆっくり下ろす',
    entries: [
      {
        exerciseKey: 'squat',
        sets: [
          { weight_kg: 60, reps: 10, rir: 2 },
          { weight_kg: 60, reps: 10, rir: 2 },
          { weight_kg: 60, reps: 10, rir: 1 },
        ],
      },
      {
        exerciseKey: 'bench',
        sets: [
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10 },
        ],
      },
    ],
  },
  {
    daysAgo: 3,
    notes: '',
    entries: [
      {
        exerciseKey: 'bench',
        sets: [
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10, notes: '次回は42.5kgに挑戦' },
        ],
      },
      {
        exerciseKey: 'lat',
        sets: [
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10 },
          { weight_kg: 40, reps: 10 },
        ],
      },
      {
        exerciseKey: 'bike',
        sets: [
          {
            duration_seconds: CARDIO_DURATION_LONG_SEC,
            distance_km: 5.8,
          },
        ],
      },
    ],
  },
  {
    daysAgo: 0,
    notes: 'ベンチプレス重量更新',
    entries: [
      {
        exerciseKey: 'bench',
        sets: [
          { weight_kg: 42.5, reps: 10, rir: 2 },
          { weight_kg: 42.5, reps: 10, rir: 1 },
          { weight_kg: 42.5, reps: 10, rir: 1 },
        ],
      },
      {
        exerciseKey: 'lat',
        sets: [
          { weight_kg: 42.5, reps: 10 },
          { weight_kg: 42.5, reps: 10 },
          { weight_kg: 42.5, reps: 10 },
        ],
      },
      {
        exerciseKey: 'bike',
        sets: [
          {
            duration_seconds: CARDIO_DURATION_LONG_SEC,
            distance_km: 6,
          },
        ],
      },
    ],
  },
];

function createMeta(timestamp: string) {
  return {
    ...identity(),
    created_at: timestamp,
    updated_at: timestamp,
  };
}

export function createDemoSeedState(today = localDate()): AppState {
  const state = emptyState();
  const timestamp = new Date().toISOString();

  const exercisesByKey: Record<
    'bench' | 'lat' | 'squat' | 'bike',
    ExerciseRecord
  > = {
    bench: {
      ...createMeta(timestamp),
      name: 'ベンチプレス',
      muscle_group: '胸',
      equipment: 'barbell',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: true,
      is_archived: false,
    },
    lat: {
      ...createMeta(timestamp),
      name: 'ラットプルダウン',
      muscle_group: '背中',
      equipment: 'machine',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
    },
    squat: {
      ...createMeta(timestamp),
      name: 'スクワット',
      muscle_group: '脚',
      equipment: 'barbell',
      tracking_type: 'strength',
      uses_assistance: false,
      is_favorite: true,
      is_archived: false,
    },
    bike: {
      ...createMeta(timestamp),
      name: 'エアロバイク',
      muscle_group: '有酸素',
      equipment: 'cardio',
      tracking_type: 'cardio',
      uses_assistance: false,
      is_favorite: false,
      is_archived: false,
    },
  };

  state.exercises.push(...Object.values(exercisesByKey));

  for (const day of SEED_DAYS) {
    const workout: WorkoutRecord = {
      ...createMeta(timestamp),
      local_date: shiftDate(today, -day.daysAgo),
      notes: day.notes,
    };

    state.workouts.push(workout);

    day.entries.forEach((entry, orderIndex) => {
      const exercise = exercisesByKey[entry.exerciseKey];
      const link: WorkoutExerciseRecord = {
        ...createMeta(timestamp),
        session_id: workout.id,
        exercise_id: exercise.id,
        order_index: orderIndex,
        rest_seconds: DEFAULT_REST_SECONDS,
        notes: '',
      };

      state.workout_exercises.push(link);

      entry.sets.forEach((setSpec, setIndex) => {
        const setRecord: SetData = {
          ...createMeta(timestamp),
          workout_exercise_id: link.id,
          set_index: setIndex,
          weight_kg: setSpec.weight_kg ?? null,
          reps: setSpec.reps ?? null,
          assistance_kg: null,
          rir: setSpec.rir ?? null,
          set_type: SET_TYPES.NORMAL,
          is_completed: true,
          duration_seconds: setSpec.duration_seconds ?? null,
          distance_km: setSpec.distance_km ?? null,
          incline_value: null,
          incline_unit: INCLINE_UNITS.PERCENT,
          notes: setSpec.notes ?? '',
        };

        state.sets.push(setRecord);
      });
    });
  }

  return state;
}

function isValidSnapshot(value: unknown): value is DemoSnapshot {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<DemoSnapshot>;

  if (
    typeof candidate.revision !== 'number' ||
    typeof candidate.state !== 'object' ||
    candidate.state === null ||
    !Array.isArray(candidate.state.exercises) ||
    !Array.isArray(candidate.state.workouts) ||
    !Array.isArray(candidate.state.workout_exercises) ||
    !Array.isArray(candidate.state.sets)
  ) {
    return false;
  }

  const exerciseIds = new Set(candidate.state.exercises.map((item) => item.id));
  const workoutIds = new Set(candidate.state.workouts.map((item) => item.id));
  const linkIds = new Set(
    candidate.state.workout_exercises.map((item) => item.id),
  );

  return (
    candidate.state.workout_exercises.every(
      (link) =>
        exerciseIds.has(link.exercise_id) && workoutIds.has(link.session_id),
    ) &&
    candidate.state.sets.every((set) => linkIds.has(set.workout_exercise_id))
  );
}

let cachedSnapshot: DemoSnapshot | null = null;

function clearDemoRelatedCaches() {
  const storage = globalThis.localStorage;

  if (!storage) {
    return;
  }

  try {
    const keysToRemove: string[] = [];

    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);

      if (
        key &&
        key.startsWith(CACHE_KEY_PREFIX) &&
        !PRESERVED_STORAGE_KEYS.has(key)
      ) {
        keysToRemove.push(key);
      }
    }

    for (const key of keysToRemove) {
      storage.removeItem(key);
    }
  } catch {
    // ストレージ制限環境では何もしない。
  }
}

function persistSnapshot(snapshot: DemoSnapshot) {
  try {
    globalThis.localStorage?.setItem(
      DEMO_STORAGE_KEY,
      JSON.stringify(snapshot),
    );
  } catch {
    // ストレージ制限環境ではメモリ保持のみで継続する。
  }
}

export function loadDemoSnapshot(): DemoSnapshot {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }

  try {
    const raw = globalThis.localStorage?.getItem(DEMO_STORAGE_KEY);

    if (raw) {
      const parsed: unknown = JSON.parse(raw);

      if (isValidSnapshot(parsed)) {
        cachedSnapshot = parsed;

        return parsed;
      }
    }
  } catch {
    // 破損したキャッシュは初期デモデータで再生成する。
  }

  clearDemoRelatedCaches();
  const initial: DemoSnapshot = {
    revision: INITIAL_REVISION,
    state: createDemoSeedState(),
  };

  cachedSnapshot = initial;
  persistSnapshot(initial);

  return initial;
}

export function saveDemoSnapshot(snapshot: DemoSnapshot) {
  cachedSnapshot = snapshot;
  persistSnapshot(snapshot);
}

export function resetDemoSnapshot(): DemoSnapshot {
  clearDemoRelatedCaches();
  const initial: DemoSnapshot = {
    revision: INITIAL_REVISION,
    state: createDemoSeedState(),
  };

  cachedSnapshot = initial;
  persistSnapshot(initial);

  return initial;
}
