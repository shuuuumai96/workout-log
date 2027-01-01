import { DEFAULT_REST_SECONDS } from '../../../../shared/domain';
import {
  writeExerciseRestSeconds,
  readExerciseRestSeconds,
} from '../../../../shared/exerciseRest';
import {
  exerciseKind,
  missingSetInput,
} from '../../../../shared/exerciseRules';
import type {
  AppState,
  ExerciseRecord,
  SetData,
} from '../../../../shared/schemas';
import {
  REST_SECONDS,
  SET_FIELDS,
  SET_TYPES,
  type SetField,
} from '../../../../shared/setFields';
import {
  roundToStorage,
  STORAGE_SCALES,
} from '../../../../shared/storagePrecision';
import {
  clearSessionSupersets,
  readSupersetPairs,
  removeLinkFromSupersets,
  writeSupersetPairs,
  type SupersetPair,
} from '../../../../shared/superset';
import type { WarmupStep } from '../../../../shared/warmup';
import { clonedSet, freshSet } from '../../journal';
import {
  TIME_UNITS,
  WEIGHT_UNITS,
  type TimeUnit,
  type WeightUnit,
} from './setPresentation';

const WEIGHT_STEP_KG = 2.5;
const WEIGHT_STEP_LBS = 5;
const REPS_STEP = 1;

type ScaledField = keyof typeof STORAGE_SCALES;

const isScaledField = (field: SetField): field is ScaledField =>
  Object.hasOwn(STORAGE_SCALES, field);

export type SetFieldDisplaySpec = {
  displayValue: number | null;
  integer: boolean;
  max: number;
  displayPrecision?: number;
  toStored: (displayValue: number) => number;
};

/** セットの1数値フィールドについて、保存値↔表示値の変換と上限・丸め規則を一箇所で算出する。 */
export function buildSetFieldSpec(
  set: SetData,
  field: SetField,
  unit: WeightUnit,
  timeUnit: TimeUnit,
): SetFieldDisplaySpec {
  const limits = SET_FIELDS[field];
  const duration =
    field === 'duration_seconds' ? TIME_UNITS[timeUnit] : undefined;
  const isWeight = field === 'weight_kg' || field === 'assistance_kg';
  const toDisplay = isWeight
    ? WEIGHT_UNITS[unit].factor
    : 1 / (duration?.secondsPerUnit ?? 1);
  const stored = set[field];
  const scale = isScaledField(field) ? STORAGE_SCALES[field] : undefined;

  return {
    displayValue: stored === null ? null : stored * toDisplay,
    integer: duration?.integer ?? limits.integer,
    max: limits.maximum * toDisplay,
    displayPrecision: duration?.displayPrecision,
    toStored: (value: number) => {
      const raw = value / toDisplay;

      return scale === undefined ? raw : roundToStorage(raw, scale);
    },
  };
}

export function weightStepForUnit(unit: WeightUnit): number {
  return unit === 'lbs' ? WEIGHT_STEP_LBS : WEIGHT_STEP_KG;
}

/** 重量・補助重量を単位に応じた刻み幅で増減し、0〜上限および保存精度へ安全に丸める。 */
export function stepSetWeight(
  set: SetData,
  field: 'weight_kg' | 'assistance_kg',
  direction: -1 | 1,
  unit: WeightUnit,
): number {
  const { factor } = WEIGHT_UNITS[unit];
  const step = weightStepForUnit(unit);
  const currentDisplay = (set[field] ?? 0) * factor;
  const nextDisplay = Math.max(0, currentDisplay + direction * step);

  return Math.min(
    SET_FIELDS[field].maximum,
    roundToStorage(nextDisplay / factor, STORAGE_SCALES[field]),
  );
}

/** レップ数を 1 回刻みで増減し、0〜上限へ収める。 */
export function stepSetReps(set: SetData, direction: -1 | 1): number {
  const current = set.reps ?? 0;

  return Math.max(
    0,
    Math.min(SET_FIELDS.reps.maximum, current + direction * REPS_STEP),
  );
}

/** セットを削除し、同一種目枠の残存セット番号を 0 始まりへ詰める。 */
export function deleteSetFromDraft(draft: AppState, setId: string) {
  const target = draft.sets.find((row) => row.id === setId);

  if (!target) {
    return;
  }

  draft.sets = draft.sets.filter((row) => row.id !== setId);
  const siblings = draft.sets
    .filter((row) => row.workout_exercise_id === target.workout_exercise_id)
    .sort((a, b) => a.set_index - b.set_index);

  siblings.forEach((row, index) => {
    row.set_index = index;
  });
}

/** 削除直後のセットを元の位置へ冪等に復元し、同一種目枠の `set_index` を再採番する。 */
export function restoreDeletedSet(draft: AppState, restored: SetData): boolean {
  if (draft.sets.some((row) => row.id === restored.id)) {
    return false;
  }

  if (
    !draft.workout_exercises.some(
      (link) => link.id === restored.workout_exercise_id,
    )
  ) {
    return false;
  }

  const copy = { ...restored };
  const siblings = draft.sets
    .filter((row) => row.workout_exercise_id === copy.workout_exercise_id)
    .sort((a, b) => a.set_index - b.set_index);
  const insertAt = Math.max(0, Math.min(copy.set_index, siblings.length));

  siblings.splice(insertAt, 0, copy);
  siblings.forEach((row, index) => {
    row.set_index = index;
  });
  draft.sets.push(copy);

  return true;
}

/** 指定種目枠のセットを 1 つ複製または新規追加する。 */
export function appendSetToLink(
  draft: AppState,
  linkId: string,
  nextSetIndex: number,
  source?: SetData,
) {
  draft.sets.push(
    source
      ? clonedSet(linkId, nextSetIndex, source)
      : freshSet(linkId, nextSetIndex),
  );
}

/** 前回セット一覧の計測値だけを指定種目枠へコピーする。 */
export function copyPreviousSetsToLink(
  draft: AppState,
  linkId: string,
  previousSets: readonly SetData[],
  startSetIndex: number,
) {
  draft.sets.push(
    ...previousSets.map((set, index) =>
      clonedSet(linkId, startSetIndex + index, set),
    ),
  );
}

/** 同一種目枠内のセット順序を境界検査付きで入れ替え、`set_index` を 0 始まりで再採番する。 */
export function reorderExerciseSets(
  draft: AppState,
  linkId: string,
  fromIndex: number,
  offset: -1 | 1,
): boolean {
  const sets = draft.sets
    .filter((row) => row.workout_exercise_id === linkId)
    .sort((a, b) => a.set_index - b.set_index);
  const neighbor = fromIndex + offset;

  if (
    fromIndex < 0 ||
    fromIndex >= sets.length ||
    neighbor < 0 ||
    neighbor >= sets.length
  ) {
    return false;
  }

  [sets[neighbor], sets[fromIndex]] = [sets[fromIndex], sets[neighbor]];
  sets.forEach((row, index) => {
    row.set_index = index;
  });

  return true;
}

/** 同一セッション内の実施種目順序を境界検査付きで入れ替え、`order_index` を再採番する。 */
export function reorderWorkoutExercises(
  draft: AppState,
  sessionId: string,
  fromIndex: number,
  offset: -1 | 1,
): boolean {
  const links = draft.workout_exercises
    .filter((row) => row.session_id === sessionId)
    .sort((a, b) => a.order_index - b.order_index);
  const neighbor = fromIndex + offset;

  if (
    fromIndex < 0 ||
    fromIndex >= links.length ||
    neighbor < 0 ||
    neighbor >= links.length
  ) {
    return false;
  }

  [links[neighbor], links[fromIndex]] = [links[fromIndex], links[neighbor]];
  links.forEach((row, index) => {
    row.order_index = index;
  });

  return true;
}

/** 実施種目メモを更新する。 */
export function saveExerciseNote(
  draft: AppState,
  linkId: string,
  notes: string,
) {
  const target = draft.workout_exercises.find((row) => row.id === linkId);

  if (target) {
    target.notes = notes;
  }
}

/** 種目マスタの固定セッティングメモを更新する。 */
export function saveExerciseSettingNote(
  draft: AppState,
  exerciseId: string,
  settingNote: string,
) {
  const target = draft.exercises.find((row) => row.id === exerciseId);

  if (target) {
    target.setting_note = settingNote.trim();
  }
}

export type DeletedWorkoutExerciseSnapshot = {
  link: AppState['workout_exercises'][number];
  sets: SetData[];
  supersetPair?: SupersetPair;
};

/** 実施種目枠と配下セット・スーパーセット紐付けの復元用スナップショットを採取する。 */
export function captureWorkoutExerciseSnapshot(
  state: AppState,
  linkId: string,
): DeletedWorkoutExerciseSnapshot | null {
  const link = state.workout_exercises.find((row) => row.id === linkId);

  if (!link) {
    return null;
  }

  const sets = state.sets
    .filter((row) => row.workout_exercise_id === linkId)
    .sort((a, b) => a.set_index - b.set_index)
    .map((row) => ({ ...row }));
  const pair = readSupersetPairs(state.settings, link.session_id).find(
    ([a, b]) => a === linkId || b === linkId,
  );

  return {
    link: { ...link },
    sets,
    supersetPair: pair ? [pair[0], pair[1]] : undefined,
  };
}

/** 実施種目枠とその配下セット・スーパーセット紐付けを削除し、残存種目の順序を詰める。 */
export function deleteWorkoutExercise(draft: AppState, linkId: string) {
  const target = draft.workout_exercises.find((row) => row.id === linkId);

  if (!target) {
    return;
  }

  draft.workout_exercises = draft.workout_exercises.filter(
    (row) => row.id !== linkId,
  );
  draft.sets = draft.sets.filter((row) => row.workout_exercise_id !== linkId);
  removeLinkFromSupersets(draft.settings, target.session_id, linkId);

  const remaining = draft.workout_exercises
    .filter((row) => row.session_id === target.session_id)
    .sort((a, b) => a.order_index - b.order_index);

  remaining.forEach((row, index) => {
    row.order_index = index;
  });
}

/** 削除直後の実施種目枠・配下セット・スーパーセット紐付けを元の順序へ冪等に復元する。 */
export function restoreDeletedWorkoutExercise(
  draft: AppState,
  snapshot: DeletedWorkoutExerciseSnapshot,
): boolean {
  if (draft.workout_exercises.some((row) => row.id === snapshot.link.id)) {
    return false;
  }

  if (!draft.workouts.some((row) => row.id === snapshot.link.session_id)) {
    return false;
  }

  if (!draft.exercises.some((row) => row.id === snapshot.link.exercise_id)) {
    return false;
  }

  const link = { ...snapshot.link };
  const siblings = draft.workout_exercises
    .filter((row) => row.session_id === link.session_id)
    .sort((a, b) => a.order_index - b.order_index);
  const insertAt = Math.max(0, Math.min(link.order_index, siblings.length));

  siblings.splice(insertAt, 0, link);
  siblings.forEach((row, index) => {
    row.order_index = index;
  });
  draft.workout_exercises.push(link);

  const existingSetIds = new Set(draft.sets.map((row) => row.id));
  const restoredSets = [...snapshot.sets]
    .filter((row) => !existingSetIds.has(row.id))
    .sort((a, b) => a.set_index - b.set_index)
    .map((row, index) => ({ ...row, set_index: index }));

  draft.sets.push(...restoredSets);

  if (snapshot.supersetPair) {
    const [first, second] = snapshot.supersetPair;
    const partnerId = first === link.id ? second : first;
    const partnerExists = draft.workout_exercises.some(
      (row) => row.id === partnerId && row.session_id === link.session_id,
    );
    const currentPairs = readSupersetPairs(draft.settings, link.session_id);
    const alreadyPaired = currentPairs.some(
      ([a, b]) =>
        a === link.id || b === link.id || a === partnerId || b === partnerId,
    );

    if (partnerExists && !alreadyPaired) {
      writeSupersetPairs(draft.settings, link.session_id, [
        ...currentPairs,
        [first, second],
      ]);
    }
  }

  return true;
}

export type DeletedWorkoutSessionSnapshot = {
  workout: AppState['workouts'][number];
  links: AppState['workout_exercises'];
  sets: SetData[];
  supersetPairs: SupersetPair[];
};

/** 1日分のトレーニング記録と配下データ・スーパーセット設定の復元用スナップショットを採取する。 */
export function captureWorkoutSessionSnapshot(
  state: AppState,
  workoutId: string,
): DeletedWorkoutSessionSnapshot | null {
  const workout = state.workouts.find((row) => row.id === workoutId);

  if (!workout) {
    return null;
  }

  const links = state.workout_exercises
    .filter((row) => row.session_id === workoutId)
    .sort((a, b) => a.order_index - b.order_index)
    .map((row) => ({ ...row }));
  const linkIds = new Set(links.map((row) => row.id));
  const sets = state.sets
    .filter((row) => linkIds.has(row.workout_exercise_id))
    .sort((a, b) => a.set_index - b.set_index)
    .map((row) => ({ ...row }));
  const supersetPairs = readSupersetPairs(state.settings, workoutId).map(
    ([a, b]): SupersetPair => [a, b],
  );

  return {
    workout: { ...workout },
    links,
    sets,
    supersetPairs,
  };
}

/** 1日分のトレーニング記録と配下の全実施種目・全セット・スーパーセット設定を孤児なく削除する。 */
export function deleteWorkoutSession(draft: AppState, workoutId: string) {
  const linkIds = new Set(
    draft.workout_exercises
      .filter((row) => row.session_id === workoutId)
      .map((row) => row.id),
  );

  draft.sets = draft.sets.filter(
    (row) => !linkIds.has(row.workout_exercise_id),
  );
  draft.workout_exercises = draft.workout_exercises.filter(
    (row) => row.session_id !== workoutId,
  );
  draft.workouts = draft.workouts.filter((row) => row.id !== workoutId);
  clearSessionSupersets(draft.settings, workoutId);
}

/** 削除直後の1日分のトレーニング記録を、同日重複と参照不整合を防ぎつつ冪等に復元する。 */
export function restoreDeletedWorkoutSession(
  draft: AppState,
  snapshot: DeletedWorkoutSessionSnapshot,
): boolean {
  if (
    draft.workouts.some(
      (row) =>
        row.id === snapshot.workout.id ||
        row.local_date === snapshot.workout.local_date,
    )
  ) {
    return false;
  }

  draft.workouts.push({ ...snapshot.workout });

  const exerciseIds = new Set(draft.exercises.map((row) => row.id));
  const existingLinkIds = new Set(draft.workout_exercises.map((row) => row.id));
  const restoredLinks = [...snapshot.links]
    .filter(
      (row) => exerciseIds.has(row.exercise_id) && !existingLinkIds.has(row.id),
    )
    .sort((a, b) => a.order_index - b.order_index)
    .map((row, index) => ({ ...row, order_index: index }));

  draft.workout_exercises.push(...restoredLinks);

  const restoredLinkIds = new Set(restoredLinks.map((row) => row.id));
  const existingSetIds = new Set(draft.sets.map((row) => row.id));
  const restoredSets = snapshot.sets
    .filter(
      (row) =>
        restoredLinkIds.has(row.workout_exercise_id) &&
        !existingSetIds.has(row.id),
    )
    .map((row) => ({ ...row }));

  draft.sets.push(...restoredSets);

  const validPairs = snapshot.supersetPairs.filter(
    ([a, b]) => restoredLinkIds.has(a) && restoredLinkIds.has(b),
  );

  if (validPairs.length > 0) {
    writeSupersetPairs(draft.settings, snapshot.workout.id, validPairs);
  }

  return true;
}

/** 種目別の休憩秒数を許容範囲へ正規化し、実施種目枠と設定マップ双方へ整合的に反映する。 */
export function updateExerciseRestSeconds(
  draft: AppState,
  linkId: string,
  exerciseId: string,
  seconds: number,
) {
  if (!Number.isFinite(seconds)) {
    return;
  }

  const clamped = Math.max(
    REST_SECONDS.minimum,
    Math.min(REST_SECONDS.maximum, Math.round(seconds)),
  );
  const link = draft.workout_exercises.find((row) => row.id === linkId);

  if (link) {
    link.rest_seconds = clamped;
  }

  writeExerciseRestSeconds(draft.settings, exerciseId, clamped);
}

/**
 * 実施種目枠を別種目へ差し替える。並び順とスーパーセット枠を維持する。
 * 種目区分（通常重量 / 自重 / アシスト / 有酸素）が同じ場合は既存セットを保持し、
 * 異なる場合はデータ不整合を防ぐため空の 1 セットへリセットする。
 */
export function replaceWorkoutExercise(
  draft: AppState,
  linkId: string,
  nextExercise: ExerciseRecord,
): boolean {
  const link = draft.workout_exercises.find((row) => row.id === linkId);

  if (!link || link.exercise_id === nextExercise.id) {
    return false;
  }

  const currentExercise = draft.exercises.find(
    (row) => row.id === link.exercise_id,
  );
  const sameKind =
    currentExercise !== undefined &&
    exerciseKind(currentExercise) === exerciseKind(nextExercise);

  link.exercise_id = nextExercise.id;
  link.rest_seconds =
    readExerciseRestSeconds(draft.settings, nextExercise.id) ??
    DEFAULT_REST_SECONDS;

  if (!sameKind) {
    draft.sets = draft.sets.filter((row) => row.workout_exercise_id !== linkId);
    draft.sets.push(freshSet(linkId, 0));
  } else {
    for (const set of draft.sets) {
      if (set.workout_exercise_id === linkId) {
        set.is_completed = missingSetInput(set, nextExercise) === undefined;
      }
    }
  }

  return true;
}

/** 指定種目枠の先頭にウォームアップセットを一括挿入し、既存セットの連番を後ろへずらす。 */
export function prependWarmupSets(
  draft: AppState,
  linkId: string,
  exercise: ExerciseRecord,
  steps: readonly WarmupStep[],
): number {
  if (steps.length === 0) {
    return 0;
  }

  if (!draft.workout_exercises.some((row) => row.id === linkId)) {
    return 0;
  }

  const existing = draft.sets
    .filter((row) => row.workout_exercise_id === linkId)
    .sort((a, b) => a.set_index - b.set_index);

  existing.forEach((row, index) => {
    row.set_index = index + steps.length;
  });

  steps.forEach((step, index) => {
    const row = freshSet(linkId, index);

    row.set_type = SET_TYPES.WARMUP;
    row.weight_kg = step.weight_kg;
    row.reps = step.reps;
    row.is_completed = missingSetInput(row, exercise) === undefined;
    draft.sets.push(row);
  });

  return steps.length;
}
